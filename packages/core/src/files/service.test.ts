import { describe, expect, it } from "vite-plus/test";
import { ALL_SCOPES, type Principal } from "../principal.ts";
import { canReadFile, canUploadFile } from "./service.ts";

const who = (role: Principal["role"], scopes: Principal["scopes"] = ALL_SCOPES): Principal => ({
  userId: "u",
  organizationId: "org_a",
  role,
  via: "session",
  scopes,
  actorLabel: "Test",
});

describe("canReadFile", () => {
  const onPage = { organizationId: "org_a", pageId: "p1" };
  const loose = { organizationId: "org_a", pageId: null };

  it("never crosses workspaces", () => {
    expect(canReadFile(who("owner"), { organizationId: "org_b", pageId: null }, "manage")).toBe(false);
  });

  it("follows the page's space access", () => {
    expect(canReadFile(who("viewer"), onPage, "read")).toBe(true);
    // A space without access for the caller, or a page restricted to others: the level resolves to null.
    expect(canReadFile(who("admin"), onPage, null)).toBe(false);
  });

  it("lets any member read loose files, but only with the read scope", () => {
    expect(canReadFile(who("viewer"), loose, null)).toBe(true);
    expect(canReadFile(who("editor", ["wiki:write"]), loose, null)).toBe(false);
  });
});

describe("canUploadFile", () => {
  it("needs edit rights on the page", () => {
    expect(canUploadFile(who("editor"), "edit", true)).toBe(true);
    expect(canUploadFile(who("editor"), "edit", true, true)).toBe(false);
    expect(canUploadFile(who("viewer"), "comment", true)).toBe(false);
    expect(canUploadFile(who("editor"), null, true)).toBe(false);
  });

  it("needs a non-viewer role and the write scope otherwise", () => {
    expect(canUploadFile(who("editor"), null, false)).toBe(true);
    expect(canUploadFile(who("viewer"), null, false)).toBe(false);
    expect(canUploadFile(who("admin", ["wiki:read"]), "manage", true)).toBe(false);
  });
});
