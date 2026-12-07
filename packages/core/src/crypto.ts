import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { env } from "@octavo/env";

/**
 * Secrets at rest (connector credentials): AES-256-GCM, stored as `v1.<base64url(iv | tag | ciphertext)>`.
 * The key is `ENCRYPTION_KEY` (32 bytes, base64), else derived from `BETTER_AUTH_SECRET` with HKDF. Values
 * sealed with the derived key still open after an `ENCRYPTION_KEY` is added later.
 */

const PREFIX = "v1.";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HKDF_INFO = "octavo:secrets-at-rest:v1";
const HKDF_SALT = "octavo";

export type Sealer = {
  seal: (value: unknown) => string;
  open: <T = unknown>(sealed: string) => T;
};

function keyFromBase64(value: string): Buffer {
  const key = Buffer.from(value, "base64");
  if (key.length !== 32) throw new Error("ENCRYPTION_KEY must be 32 random bytes in base64.");
  return key;
}

const derivedKey = (secret: string) => Buffer.from(hkdfSync("sha256", secret, HKDF_SALT, HKDF_INFO, 32));

/** A sealer over explicit secrets; `seal`/`open` below use the environment. */
export function createSealer(secrets: { encryptionKey?: string | undefined; authSecret: string }): Sealer {
  const keys = [
    ...(secrets.encryptionKey ? [keyFromBase64(secrets.encryptionKey)] : []),
    derivedKey(secrets.authSecret),
  ];
  const primary = keys[0] as Buffer;

  return {
    seal(value) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv("aes-256-gcm", primary, iv);
      const plain = Buffer.from(JSON.stringify(value ?? null), "utf8");
      const body = Buffer.concat([cipher.update(plain), cipher.final()]);
      return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
    },
    open<T>(sealed: string): T {
      if (!sealed.startsWith(PREFIX)) throw new Error("Unknown secret format.");
      const raw = Buffer.from(sealed.slice(PREFIX.length), "base64url");
      if (raw.length < IV_BYTES + TAG_BYTES) throw new Error("Secret is truncated.");
      const iv = raw.subarray(0, IV_BYTES);
      const tag = raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
      const body = raw.subarray(IV_BYTES + TAG_BYTES);
      for (const key of keys) {
        try {
          const decipher = createDecipheriv("aes-256-gcm", key, iv);
          decipher.setAuthTag(tag);
          const plain = Buffer.concat([decipher.update(body), decipher.final()]);
          return JSON.parse(plain.toString("utf8")) as T;
        } catch {
          // Wrong key or tampered: try the next key.
        }
      }
      throw new Error("Could not decrypt a stored secret. Was ENCRYPTION_KEY or BETTER_AUTH_SECRET changed?");
    },
  };
}

let fromEnv: Sealer | undefined;
const envSealer = () =>
  (fromEnv ??= createSealer({ encryptionKey: env.ENCRYPTION_KEY, authSecret: env.BETTER_AUTH_SECRET }));

/** Encrypts a string or any JSON value. */
export const seal = (value: unknown): string => envSealer().seal(value);

/** Decrypts what `seal` produced. Throws when the key does not match or the value was tampered with. */
export const open = <T = unknown>(sealed: string): T => envSealer().open<T>(sealed);

export const isSealed = (value: string) => value.startsWith(PREFIX);
