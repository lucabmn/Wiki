import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { AwsClient } from "aws4fetch";
import { UploadRejected } from "./validate.ts";

/** Where uploaded bytes live. Keys are random and opaque; metadata lives in the `file` table. */
export interface StorageDriver {
  readonly kind: "fs" | "s3" | "vercel-blob";
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
  /** The stored bytes, or null when the key does not exist. */
  get(key: string): Promise<ReadableStream<Uint8Array> | null>;
  delete(key: string): Promise<void>;
}

const SAFE_KEY = /^[A-Za-z0-9][A-Za-z0-9/_-]*(\.[a-z0-9]+)?$/;

function checkKey(key: string): string {
  if (!SAFE_KEY.test(key) || key.includes("..")) throw new Error(`Invalid storage key "${key}"`);
  return key;
}

/** Local folder; fine for a single node. Keys map to nested paths below `root`. */
export function fsStorage(root: string): StorageDriver {
  const base = resolve(root);
  const pathOf = (key: string) => {
    const full = resolve(join(base, checkKey(key)));
    if (!full.startsWith(base + sep)) throw new Error("Storage key escapes the storage folder");
    return full;
  };
  return {
    kind: "fs",
    async put(key, body) {
      const path = pathOf(key);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, body, { flag: "wx" });
    },
    async get(key) {
      const path = pathOf(key);
      try {
        await stat(path);
      } catch {
        return null;
      }
      return Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>;
    },
    async delete(key) {
      await rm(pathOf(key), { force: true });
    },
  };
}

export type S3Config = {
  endpoint?: string | undefined;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
};

/** Any S3-compatible service (AWS, R2, MinIO, …), signed with SigV4. `fetchImpl` exists for tests. */
export function s3Storage(config: S3Config, fetchImpl: typeof fetch = fetch): StorageDriver {
  const client = new AwsClient({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    region: config.region,
    service: "s3",
  });
  const endpoint = new URL(config.endpoint ?? `https://s3.${config.region}.amazonaws.com`);
  const urlOf = (key: string) => {
    const path = checkKey(key).split("/").map(encodeURIComponent).join("/");
    if (config.forcePathStyle) return `${endpoint.origin}/${encodeURIComponent(config.bucket)}/${path}`;
    return `${endpoint.protocol}//${config.bucket}.${endpoint.host}/${path}`;
  };
  const send = async (key: string, init: RequestInit) => {
    const signed = await client.sign(urlOf(key), init);
    return fetchImpl(signed);
  };
  const fail = async (what: string, res: Response) => {
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    return new Error(`S3 ${what} failed with ${res.status}: ${detail}`);
  };
  return {
    kind: "s3",
    async put(key, body, contentType) {
      const res = await send(key, {
        method: "PUT",
        body: body.slice().buffer,
        headers: {
          "content-type": contentType,
          // Signed payload hash: S3 rejects the upload if the bytes change in transit.
          "x-amz-content-sha256": createHash("sha256").update(body).digest("hex"),
        },
      });
      if (!res.ok) throw await fail("upload", res);
    },
    async get(key) {
      const res = await send(key, { method: "GET" });
      if (res.status === 404) return null;
      if (!res.ok || !res.body) throw await fail("download", res);
      return res.body;
    },
    async delete(key) {
      const res = await send(key, { method: "DELETE" });
      if (!res.ok && res.status !== 404) throw await fail("delete", res);
    },
  };
}

/** The three calls of `@vercel/blob` the driver needs; tests pass a fake. */
export type BlobClient = {
  put(
    pathname: string,
    body: Buffer,
    options: { access: "private"; contentType: string; addRandomSuffix: false; token: string },
  ): Promise<unknown>;
  get(
    pathname: string,
    options: { access: "private"; token: string },
  ): Promise<{ statusCode: number; stream: ReadableStream<Uint8Array> | null } | null>;
  del(pathname: string, options: { token: string }): Promise<void>;
};

/** A private Vercel Blob store. Files stay behind Octavo's own access checks; no blob URL is handed out. */
export function vercelBlobStorage(
  token: string,
  load: () => Promise<BlobClient> = () => import("@vercel/blob"),
): StorageDriver {
  return {
    kind: "vercel-blob",
    async put(key, body, contentType) {
      const blob = await load();
      await blob.put(checkKey(key), Buffer.from(body), {
        access: "private",
        contentType,
        addRandomSuffix: false,
        token,
      });
    },
    async get(key) {
      const blob = await load();
      const found = await blob.get(checkKey(key), { access: "private", token });
      return found?.stream ?? null;
    },
    async delete(key) {
      const blob = await load();
      await blob.del(checkKey(key), { token });
    },
  };
}

/** Stands in where nothing can be stored (a function's read-only disk): reads find nothing, uploads say why. */
export function unavailableStorage(reason: string): StorageDriver {
  return {
    kind: "fs",
    async put() {
      throw new UploadRejected(503, reason, { reason: "upload.storage_unavailable" });
    },
    async get() {
      return null;
    },
    async delete() {},
  };
}

type StorageEnv = {
  STORAGE_DRIVER: "fs" | "s3" | "vercel-blob";
  STORAGE_FS_PATH: string;
  S3_ENDPOINT?: string | undefined;
  S3_REGION: string;
  S3_BUCKET?: string | undefined;
  S3_ACCESS_KEY_ID?: string | undefined;
  S3_SECRET_ACCESS_KEY?: string | undefined;
  S3_FORCE_PATH_STYLE: boolean;
  BLOB_READ_WRITE_TOKEN?: string | undefined;
  isServerless?: boolean;
};

/** The driver configured by `STORAGE_DRIVER`; env validation already guarantees its values exist. */
export function storageFromEnv(env: StorageEnv): StorageDriver {
  if (env.STORAGE_DRIVER === "vercel-blob") return vercelBlobStorage(env.BLOB_READ_WRITE_TOKEN ?? "");
  if (env.STORAGE_DRIVER === "fs") {
    return env.isServerless
      ? unavailableStorage(
          "File uploads are not set up yet: connect a Blob store or S3 bucket to this deployment.",
        )
      : fsStorage(env.STORAGE_FS_PATH);
  }
  return s3Storage({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    bucket: env.S3_BUCKET ?? "",
    accessKeyId: env.S3_ACCESS_KEY_ID ?? "",
    secretAccessKey: env.S3_SECRET_ACCESS_KEY ?? "",
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
  });
}
