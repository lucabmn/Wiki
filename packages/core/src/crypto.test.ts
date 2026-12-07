import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vite-plus/test";
import { createSealer, isSealed, open, seal } from "./crypto.ts";

const authSecret = "a".repeat(40);
const encryptionKey = randomBytes(32).toString("base64");

describe("seal / open", () => {
  it("round-trips strings and objects with a versioned prefix", () => {
    const sealer = createSealer({ encryptionKey, authSecret });
    const token = { accessToken: "abc", refreshToken: "def", expiresAt: 123 };
    const sealed = sealer.seal(token);
    expect(sealed.startsWith("v1.")).toBe(true);
    expect(isSealed(sealed)).toBe(true);
    expect(sealed).not.toContain("abc");
    expect(sealer.open(sealed)).toEqual(token);
    expect(sealer.open(sealer.seal("plain secret"))).toBe("plain secret");
  });

  it("uses a fresh IV every time", () => {
    const sealer = createSealer({ encryptionKey, authSecret });
    expect(sealer.seal("x")).not.toBe(sealer.seal("x"));
  });

  it("rejects tampered values and wrong keys", () => {
    const sealer = createSealer({ encryptionKey, authSecret });
    const sealed = sealer.seal({ a: 1 });
    const raw = Buffer.from(sealed.slice(3), "base64url");
    raw[raw.length - 1] = (raw[raw.length - 1] ?? 0) ^ 1;
    expect(() => sealer.open(`v1.${raw.toString("base64url")}`)).toThrow(/decrypt/);
    const other = createSealer({
      encryptionKey: randomBytes(32).toString("base64"),
      authSecret: "b".repeat(40),
    });
    expect(() => other.open(sealed)).toThrow(/decrypt/);
    expect(() => sealer.open("nope")).toThrow(/format/);
  });

  it("derives a key from the auth secret, and still opens those values after ENCRYPTION_KEY is set", () => {
    const derived = createSealer({ authSecret });
    const sealed = derived.seal("legacy");
    const withKey = createSealer({ encryptionKey, authSecret });
    expect(withKey.open(sealed)).toBe("legacy");
    // New values use ENCRYPTION_KEY, which the derived-only sealer cannot open.
    expect(() => derived.open(withKey.seal("new"))).toThrow();
  });

  it("refuses a key that is not 32 bytes", () => {
    expect(() => createSealer({ encryptionKey: "c2hvcnQ=", authSecret })).toThrow(/32/);
  });

  it("works with the environment's key", () => {
    expect(open(seal({ ok: true }))).toEqual({ ok: true });
  });
});
