import { describe, expect, it } from "vite-plus/test";
import {
  type AccessLevel,
  aiAccessAllowed,
  aiWriteDenial,
  aiWriteMode,
  aiWriteNeedsReview,
  canComment,
  canCreateSpace,
  canEditPages,
  canManageSpace,
  canManageWorkspace,
  canReadSpace,
  type DefaultAccess,
  effectiveSpaceAccess,
  levelOf,
  type SpaceAiAccess,
} from "./access.ts";
import { ALL_SCOPES, type Principal, type WorkspaceRole } from "./principal.ts";

const ORG = "org_fernhill";
const shared = (
  defaultAccess: DefaultAccess,
  over: { organizationId?: string; aiAccess?: SpaceAiAccess; id?: string } = {},
) => ({
  id: over.id ?? "s_1",
  organizationId: over.organizationId ?? ORG,
  defaultAccess,
  aiAccess: over.aiAccess ?? ("inherit" as const),
  kind: "standard" as const,
  ownerId: null,
});
const personalOf = (ownerId: string) => ({
  id: "s_notes",
  organizationId: ORG,
  defaultAccess: "none" as const,
  aiAccess: "inherit" as const,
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

describe("effectiveSpaceAccess", () => {
  const cases: [WorkspaceRole, DefaultAccess, AccessLevel | null, AccessLevel | null][] = [
    // role, default access, best grant, expected
    ["owner", "edit", null, "manage"],
    ["owner", "none", null, "manage"],
    ["admin", "edit", null, "edit"],
    ["admin", "none", null, null],
    ["admin", "none", "read", "read"],
    ["editor", "edit", null, "edit"],
    ["editor", "read", null, "read"],
    ["editor", "read", "manage", "manage"],
    ["editor", "edit", "read", "edit"],
    ["editor", "none", null, null],
    ["editor", "comment", null, "comment"],
    ["viewer", "edit", null, "comment"],
    ["viewer", "read", null, "read"],
    ["viewer", "none", "manage", "comment"],
    ["viewer", "none", null, null],
  ];
  it.each(cases)("%s with default %s and grant %s → %s", (role, defaultAccess, grant, expected) => {
    expect(effectiveSpaceAccess(principal(role), shared(defaultAccess), grant)).toBe(expected);
  });

  it("never grants access across tenants, even to owners or with grants", () => {
    for (const role of ["owner", "admin", "editor", "viewer"] as const) {
      expect(
        effectiveSpaceAccess(principal(role), shared("edit", { organizationId: "org_x" }), null),
      ).toBeNull();
      expect(
        effectiveSpaceAccess(principal(role), shared("none", { organizationId: "org_x" }), "manage"),
      ).toBeNull();
    }
  });

  it("accepts the role names of the first API version", () => {
    expect([levelOf("viewer"), levelOf("editor"), levelOf("manager"), levelOf("comment")]).toEqual([
      "read",
      "edit",
      "manage",
      "comment",
    ]);
  });
});

describe("AI per space and per credential", () => {
  const ai = (over: Partial<Principal> = {}) =>
    principal("editor", { via: "oauth", scopes: ["wiki:read", "wiki:write"], ...over });

  it("hides spaces with AI access off from AI callers, never from the person in the app", () => {
    expect(effectiveSpaceAccess(ai(), shared("edit", { aiAccess: "off" }), null)).toBeNull();
    expect(
      effectiveSpaceAccess(principal("owner", { via: "api_key" }), shared("edit", { aiAccess: "off" }), null),
    ).toBeNull();
    expect(effectiveSpaceAccess(principal("editor"), shared("edit", { aiAccess: "off" }), null)).toBe("edit");
    expect(effectiveSpaceAccess(ai(), shared("edit", { aiAccess: "read" }), null)).toBe("edit");
  });

  it("limits a credential to its space list", () => {
    const limited = ai({ spaceIds: ["s_1"] });
    expect(effectiveSpaceAccess(limited, shared("edit", { id: "s_1" }), null)).toBe("edit");
    expect(effectiveSpaceAccess(limited, shared("edit", { id: "s_2" }), null)).toBeNull();
    expect(effectiveSpaceAccess(ai({ spaceIds: [] }), shared("edit"), null)).toBeNull();
    // Sessions never carry a list; if one did, it would not apply.
    expect(effectiveSpaceAccess(principal("editor", { spaceIds: [] }), shared("edit"), null)).toBe("edit");
  });

  it("narrows the workspace switches per space, never widens them", () => {
    const policy = {
      workspaceName: "W",
      personName: "P",
      aiAccessEnabled: true,
      aiWriteEnabled: true,
      aiWriteReview: false,
      aiMemoryEnabled: true,
      personalMemoryEnabled: true,
      personalMemoryChoice: "on" as const,
      aiMemoryDefault: "ask" as const,
      memoryRetentionMonths: null,
      memoryRetentionMaxMonths: null,
      memoryNotices: true,
    };
    const caller = ai();
    const space = (aiAccess: SpaceAiAccess) => ({ kind: "standard" as const, aiAccess });
    expect(aiWriteMode(caller, policy, space("inherit"))).toBe("direct");
    expect(aiWriteMode(caller, policy, space("propose"))).toBe("proposal");
    expect(aiWriteMode(caller, policy, space("read"))).toBe("none");
    expect(aiWriteDenial(caller, policy, space("read"))).toBe("spaceReadOnly");
    expect(aiWriteMode(caller, { ...policy, aiWriteReview: true }, space("inherit"))).toBe("proposal");
    // `propose` cannot turn on writing the workspace switched off.
    expect(aiWriteDenial(caller, { ...policy, aiWriteEnabled: false }, space("propose"))).toBe("aiWriteOff");
    // The person in the app is not an AI caller.
    expect(aiWriteNeedsReview(principal("editor"), policy, space("propose"))).toBe(false);
    expect(aiWriteDenial(principal("editor"), policy, space("read"))).toBeNull();
  });
});

describe("personal spaces", () => {
  it("belong to their owner only: never to workspace owners, admins or grants", () => {
    for (const role of ["owner", "admin", "editor", "viewer"] as const) {
      expect(effectiveSpaceAccess(principal(role), personalOf("someone_else"), null)).toBeNull();
      expect(effectiveSpaceAccess(principal(role), personalOf("someone_else"), "manage")).toBeNull();
      expect(effectiveSpaceAccess(principal(role), personalOf(`user_${role}`), null)).toBe("edit");
    }
  });

  it("exist only for credentials with the notes scope, whatever their space list", () => {
    const wikiOnly = principal("editor", { via: "api_key", scopes: ["wiki:read", "wiki:write"] });
    expect(effectiveSpaceAccess(wikiOnly, personalOf("user_editor"), null)).toBeNull();
    const notes = principal("viewer", { via: "oauth", scopes: ["wiki:read", "notes"], spaceIds: [] });
    expect(effectiveSpaceAccess(notes, personalOf("user_viewer"), null)).toBe("edit");
  });

  it("can be edited by their owner, also by a viewer or a client without wiki:write, but never managed", () => {
    const viewer = principal("viewer", { via: "oauth", scopes: ["wiki:read", "notes"] });
    const level = effectiveSpaceAccess(viewer, personalOf("user_viewer"), null);
    expect(canReadSpace(level)).toBe(true);
    expect(canEditPages(level, viewer, "personal")).toBe(true);
    expect(canEditPages(level, viewer, "standard")).toBe(false);
    expect(canManageSpace(level, principal("owner"))).toBe(false);
  });
});

describe("aiWriteDenial", () => {
  const policy = {
    workspaceName: "W",
    personName: "P",
    aiAccessEnabled: true,
    aiWriteEnabled: false,
    aiWriteReview: false,
    aiMemoryEnabled: true,
    personalMemoryEnabled: true,
    personalMemoryChoice: "on" as const,
    aiMemoryDefault: "ask" as const,
    memoryRetentionMonths: null,
    memoryRetentionMaxMonths: null,
    memoryNotices: true,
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
    // Undecided: off until the person opts in, unless the workspace default is on.
    const undecided = { ...policy, personalMemoryChoice: "undecided" as const, personalMemoryEnabled: false };
    expect(aiWriteDenial(ai, undecided, "personal")).toBe("memoryUndecided");
    expect(aiWriteDenial(ai, { ...undecided, aiMemoryEnabled: false }, "personal")).toBe(
      "memoryOffWorkspace",
    );
    expect(aiWriteDenial(principal("editor"), undecided, "personal")).toBeNull();
    // A space setting never touches the private notes.
    expect(aiWriteDenial(ai, policy, { kind: "personal", aiAccess: "off" })).toBeNull();
  });
});

describe("capabilities", () => {
  it("maps levels to read / comment / edit / manage", () => {
    const p = principal("editor");
    const caps = (level: AccessLevel | null) => [
      canReadSpace(level),
      canComment(level, p),
      canEditPages(level, p),
      canManageSpace(level, p),
    ];
    expect(caps(null)).toEqual([false, false, false, false]);
    expect(caps("read")).toEqual([true, false, false, false]);
    expect(caps("comment")).toEqual([true, true, false, false]);
    expect(caps("edit")).toEqual([true, true, true, false]);
    expect(caps("manage")).toEqual([true, true, true, true]);
  });

  it("caps read-only credentials at reading", () => {
    const readOnly = principal("owner", { via: "api_key", scopes: ["wiki:read"] });
    expect(canReadSpace("manage")).toBe(true);
    expect(canComment("manage", readOnly)).toBe(false);
    expect(canEditPages("manage", readOnly)).toBe(false);
    expect(canManageSpace("manage", readOnly)).toBe(false);
    expect(canCreateSpace(readOnly)).toBe(false);
    const noScopes = principal("owner", { via: "oauth", scopes: [] });
    expect(effectiveSpaceAccess(noScopes, shared("edit"), "manage")).toBeNull();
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
