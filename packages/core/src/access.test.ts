import { describe, expect, it } from "vite-plus/test";
import {
  aiAccessAllowed,
  aiWriteDenial,
  canCreateSpace,
  canEditPages,
  canManageSpace,
  canManageWorkspace,
  canReadSpace,
  effectiveSpaceRole,
  type SpaceRole,
} from "./access.ts";
import { ALL_SCOPES, type Principal, type WorkspaceRole } from "./principal.ts";

const ORG = "org_fernhill";
const shared = (visibility: "workspace" | "private", organizationId = ORG) => ({
  organizationId,
  visibility,
  kind: "standard" as const,
  ownerId: null,
});
const personalOf = (ownerId: string) => ({
  organizationId: ORG,
  visibility: "private" as const,
  kind: "personal" as const,
  ownerId,
});
const principal = (role: WorkspaceRole, over: Partial<Principal> = {}): Principal => ({
  userId: `user_${role}`,
  organizationId: ORG,
  role,
  via: "session",
  scopes: ALL_SCOPES,
  actorLabel: role,
  ...over,
});

describe("effectiveSpaceRole", () => {
  const cases: [WorkspaceRole, "workspace" | "private", SpaceRole | null, SpaceRole | null][] = [
    // role, visibility, explicit membership, expected
    ["owner", "workspace", null, "manager"],
    ["admin", "workspace", null, "manager"],
    ["editor", "workspace", null, "editor"],
    ["viewer", "workspace", null, "viewer"],
    ["viewer", "workspace", "editor", "editor"],
    ["editor", "workspace", "viewer", "editor"],
    ["owner", "private", null, "manager"],
    ["admin", "private", null, null],
    ["editor", "private", null, null],
    ["viewer", "private", null, null],
    ["admin", "private", "viewer", "viewer"],
    ["viewer", "private", "editor", "editor"],
    ["editor", "private", "manager", "manager"],
  ];
  it.each(cases)("%s in a %s space with membership %s → %s", (role, visibility, membership, expected) => {
    expect(effectiveSpaceRole(principal(role), shared(visibility), membership)).toBe(expected);
  });

  it("never grants access across tenants, even to owners or explicit members", () => {
    for (const role of ["owner", "admin", "editor", "viewer"] as const) {
      expect(effectiveSpaceRole(principal(role), shared("workspace", "org_other"), null)).toBeNull();
      expect(effectiveSpaceRole(principal(role), shared("private", "org_other"), "manager")).toBeNull();
    }
  });
});

describe("personal spaces", () => {
  it("belong to their owner only: never to workspace owners, admins or explicit members", () => {
    for (const role of ["owner", "admin", "editor", "viewer"] as const) {
      expect(effectiveSpaceRole(principal(role), personalOf("someone_else"), null)).toBeNull();
      expect(effectiveSpaceRole(principal(role), personalOf("someone_else"), "manager")).toBeNull();
      expect(effectiveSpaceRole(principal(role), personalOf(`user_${role}`), null)).toBe("editor");
    }
  });

  it("exist only for credentials with the notes scope", () => {
    const wikiOnly = principal("editor", { via: "api_key", scopes: ["wiki:read", "wiki:write"] });
    expect(effectiveSpaceRole(wikiOnly, personalOf("user_editor"), null)).toBeNull();
    const notes = principal("viewer", { via: "oauth", scopes: ["wiki:read", "notes"] });
    expect(effectiveSpaceRole(notes, personalOf("user_viewer"), null)).toBe("editor");
  });

  it("can be edited by their owner, also by a viewer or a client without wiki:write, but never managed", () => {
    const viewer = principal("viewer", { via: "oauth", scopes: ["wiki:read", "notes"] });
    const role = effectiveSpaceRole(viewer, personalOf("user_viewer"), null);
    expect(canReadSpace(role, viewer, "personal")).toBe(true);
    expect(canEditPages(role, viewer, "personal")).toBe(true);
    expect(canEditPages(role, viewer, "standard")).toBe(false);
    expect(canManageSpace(role, principal("owner"))).toBe(false);
  });
});

describe("aiWriteDenial", () => {
  const policy = {
    workspaceName: "W",
    personName: "P",
    aiAccessEnabled: true,
    aiWriteEnabled: false,
    aiMemoryEnabled: true,
    personalMemoryEnabled: true,
  };
  const ai = principal("editor", { via: "oauth", scopes: ["wiki:read", "wiki:write", "notes"] });

  it("gates the shared wiki with the write scope and Allow AI to write", () => {
    expect(aiWriteDenial(ai, policy, "standard")).toBe("aiWriteOff");
    expect(aiWriteDenial(ai, { ...policy, aiWriteEnabled: true }, "standard")).toBeNull();
    const readOnly = principal("editor", { via: "api_key", scopes: ["wiki:read", "notes"] });
    expect(aiWriteDenial(readOnly, { ...policy, aiWriteEnabled: true }, "standard")).toBe("readOnly");
  });

  it("gates private notes with the workspace and the personal memory switch only", () => {
    expect(aiWriteDenial(ai, policy, "personal")).toBeNull();
    expect(aiWriteDenial(ai, { ...policy, aiMemoryEnabled: false }, "personal")).toBe("memoryOffWorkspace");
    expect(aiWriteDenial(ai, { ...policy, personalMemoryEnabled: false }, "personal")).toBe(
      "memoryOffPerson",
    );
    expect(aiWriteDenial(principal("editor"), { ...policy, aiMemoryEnabled: false }, "personal")).toBeNull();
  });
});

describe("capabilities", () => {
  it("maps space roles to read / edit / manage", () => {
    const p = principal("editor");
    expect([canReadSpace(null, p), canEditPages(null, p), canManageSpace(null, p)]).toEqual([
      false,
      false,
      false,
    ]);
    expect([canReadSpace("viewer", p), canEditPages("viewer", p), canManageSpace("viewer", p)]).toEqual([
      true,
      false,
      false,
    ]);
    expect([canReadSpace("editor", p), canEditPages("editor", p), canManageSpace("editor", p)]).toEqual([
      true,
      true,
      false,
    ]);
    expect([canReadSpace("manager", p), canEditPages("manager", p), canManageSpace("manager", p)]).toEqual([
      true,
      true,
      true,
    ]);
  });

  it("caps read-only credentials at reading", () => {
    const readOnly = principal("owner", { via: "api_key", scopes: ["wiki:read"] });
    expect(canReadSpace("manager", readOnly)).toBe(true);
    expect(canEditPages("manager", readOnly)).toBe(false);
    expect(canCreateSpace(readOnly)).toBe(false);
    const noScopes = principal("owner", { via: "oauth", scopes: [] });
    expect(canReadSpace("manager", noScopes)).toBe(false);
  });

  it("lets only owners and admins in a browser session manage the workspace", () => {
    expect(canManageWorkspace(principal("owner"))).toBe(true);
    expect(canManageWorkspace(principal("admin"))).toBe(true);
    expect(canManageWorkspace(principal("editor"))).toBe(false);
    expect(canManageWorkspace(principal("admin", { via: "api_key" }))).toBe(false);
    expect(canCreateSpace(principal("viewer"))).toBe(false);
    expect(canCreateSpace(principal("editor"))).toBe(true);
  });
});

describe("aiAccessAllowed", () => {
  const on = { aiAccessEnabled: true, aiWriteEnabled: true };
  it("never restricts browser sessions", () => {
    expect(
      aiAccessAllowed(principal("viewer"), { aiAccessEnabled: false, aiWriteEnabled: false }, true),
    ).toBe(true);
  });
  it("needs AI access on, and for writes also AI writes on plus the write scope", () => {
    const ai = principal("editor", { via: "oauth" });
    expect(aiAccessAllowed(ai, { aiAccessEnabled: false, aiWriteEnabled: true }, false)).toBe(false);
    expect(aiAccessAllowed(ai, { aiAccessEnabled: true, aiWriteEnabled: false }, false)).toBe(true);
    expect(aiAccessAllowed(ai, { aiAccessEnabled: true, aiWriteEnabled: false }, true)).toBe(false);
    expect(aiAccessAllowed(ai, on, true)).toBe(true);
    expect(aiAccessAllowed({ ...ai, scopes: ["wiki:read"] }, on, true)).toBe(false);
  });
});
