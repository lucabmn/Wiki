import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { type BlobClient, fsStorage, s3Storage, storageFromEnv, vercelBlobStorage } from "./storage.ts";

const config = {
  endpoint: "https://s3.example.test",
  region: "eu-central-1",
  bucket: "octavo-files",
  accessKeyId: "AKIDEXAMPLE",
  secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
  forcePathStyle: true,
};

function fakeFetch(respond: (req: Request) => Response) {
  const calls: Request[] = [];
  const impl = (async (input: Request | string | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : new Request(input, init);
    calls.push(req);
    return respond(req);
  }) as typeof fetch;
  return { calls, impl };
}

describe("s3Storage", () => {
  it("signs uploads with SigV4 for the configured bucket and region", async () => {
    const { calls, impl } = fakeFetch(() => new Response(null, { status: 200 }));
    await s3Storage(config, impl).put("2026/12/abc.png", new Uint8Array([1, 2, 3]), "image/png");
    const [req] = calls;
    expect(req?.method).toBe("PUT");
    expect(req?.url).toBe("https://s3.example.test/octavo-files/2026/12/abc.png");
    const auth = req?.headers.get("authorization") ?? "";
    expect(auth).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/eu-central-1\/s3\/aws4_request, SignedHeaders=[a-z0-9;-]+, Signature=[0-9a-f]{64}$/,
    );
    expect(auth).toContain("x-amz-content-sha256");
    expect(req?.headers.get("x-amz-content-sha256")).toBe(
      createHash("sha256")
        .update(new Uint8Array([1, 2, 3]))
        .digest("hex"),
    );
    expect(req?.headers.get("x-amz-date")).toMatch(/^\d{8}T\d{6}Z$/);
  });

  it("uses virtual-hosted URLs unless path style is forced", async () => {
    const { calls, impl } = fakeFetch(() => new Response("bytes"));
    await s3Storage({ ...config, forcePathStyle: false }, impl).get("k/file.pdf");
    expect(calls[0]?.url).toBe("https://octavo-files.s3.example.test/k/file.pdf");
  });

  it("maps 404 to null and surfaces other errors", async () => {
    const missing = fakeFetch(() => new Response("NoSuchKey", { status: 404 }));
    expect(await s3Storage(config, missing.impl).get("gone.png")).toBeNull();
    const broken = fakeFetch(() => new Response("AccessDenied", { status: 403 }));
    await expect(
      s3Storage(config, broken.impl).put("a.png", new Uint8Array([1]), "image/png"),
    ).rejects.toThrow(/403/);
  });

  it("refuses keys that could escape the bucket prefix", async () => {
    const { impl } = fakeFetch(() => new Response(null));
    await expect(s3Storage(config, impl).get("../secret")).rejects.toThrow(/Invalid storage key/);
  });
});

describe("fsStorage", () => {
  it("round-trips bytes and never overwrites a key", async () => {
    const dir = await mkdtemp(join(tmpdir(), "octavo-files-"));
    try {
      const storage = fsStorage(dir);
      await storage.put("2026/01/a.txt", new TextEncoder().encode("hello"), "text/plain");
      const body = await storage.get("2026/01/a.txt");
      expect(await new Response(body).text()).toBe("hello");
      await expect(storage.put("2026/01/a.txt", new Uint8Array([1]), "text/plain")).rejects.toThrow();
      expect(await storage.get("2026/01/missing.txt")).toBeNull();
      await expect(storage.get("../outside.txt")).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("vercelBlobStorage", () => {
  function fakeBlob() {
    const stored = new Map<string, Buffer>();
    const calls: Array<{ op: string; pathname: string; options: Record<string, unknown> }> = [];
    const client: BlobClient = {
      async put(pathname, body, options) {
        calls.push({ op: "put", pathname, options });
        stored.set(pathname, body);
      },
      async get(pathname, options) {
        calls.push({ op: "get", pathname, options });
        const bytes = stored.get(pathname);
        return bytes ? { statusCode: 200, stream: new Response(new Uint8Array(bytes)).body } : null;
      },
      async del(pathname, options) {
        calls.push({ op: "del", pathname, options });
        stored.delete(pathname);
      },
    };
    return { calls, load: async () => client };
  }

  it("stores privately under the exact key and reads it back", async () => {
    const { calls, load } = fakeBlob();
    const storage = vercelBlobStorage("token-1", load);
    await storage.put("2026/12/abc.png", new Uint8Array([1, 2, 3]), "image/png");
    expect(calls[0]).toEqual({
      op: "put",
      pathname: "2026/12/abc.png",
      options: { access: "private", contentType: "image/png", addRandomSuffix: false, token: "token-1" },
    });
    const stream = await storage.get("2026/12/abc.png");
    expect(new Uint8Array(await new Response(stream).arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    await storage.delete("2026/12/abc.png");
    expect(await storage.get("2026/12/abc.png")).toBeNull();
  });

  it("refuses unsafe keys before calling the store", async () => {
    const { calls, load } = fakeBlob();
    await expect(vercelBlobStorage("t", load).get("../secret")).rejects.toThrow(/Invalid storage key/);
    expect(calls).toHaveLength(0);
  });
});

describe("storageFromEnv", () => {
  const base = { STORAGE_FS_PATH: "./files", S3_REGION: "auto", S3_FORCE_PATH_STYLE: false };

  it("picks the driver named by STORAGE_DRIVER", () => {
    expect(storageFromEnv({ ...base, STORAGE_DRIVER: "fs" }).kind).toBe("fs");
    expect(storageFromEnv({ ...base, STORAGE_DRIVER: "vercel-blob", BLOB_READ_WRITE_TOKEN: "t" }).kind).toBe(
      "vercel-blob",
    );
  });

  it("explains itself instead of writing to a function's read-only disk", async () => {
    const storage = storageFromEnv({ ...base, STORAGE_DRIVER: "fs", isServerless: true });
    await expect(storage.put("a.png", new Uint8Array([1]), "image/png")).rejects.toMatchObject({
      status: 503,
      message: expect.stringContaining("Blob store"),
    });
    expect(await storage.get("a.png")).toBeNull();
  });
});
