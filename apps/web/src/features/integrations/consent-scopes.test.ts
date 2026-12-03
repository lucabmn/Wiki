import { describe, expect, it } from "vite-plus/test";
import { grantedScope } from "./consent-scopes.ts";

const requested = ["wiki:read", "wiki:write", "notes", "offline_access"];

describe("grantedScope", () => {
  it("sends nothing when everything requested is allowed", () => {
    expect(grantedScope(requested, { write: true, notes: true })).toBeUndefined();
  });

  it("leaves out private notes when declined", () => {
    expect(grantedScope(requested, { write: true, notes: false })).toBe(
      "wiki:read wiki:write offline_access",
    );
  });

  it("leaves out both when both are declined", () => {
    expect(grantedScope(requested, { write: false, notes: false })).toBe("wiki:read offline_access");
  });

  it("ignores choices for scopes that were never requested", () => {
    expect(grantedScope(["wiki:read"], { write: false, notes: false })).toBeUndefined();
  });
});
