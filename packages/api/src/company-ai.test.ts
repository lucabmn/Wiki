import type { Auth } from "@octavo/auth";
import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import { member, organization, space, user } from "@octavo/db/schema";
import { createRouterClient } from "@orpc/server";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import type { ApiContext } from "./context.ts";
import { router } from "./router.ts";

const ORG = "org_ai";
let handle: DatabaseHandle;

const auth = {
  api: {
    getSession: async ({ headers }: { headers: Headers }) => {
      const userId = headers.get("x-test-user");
      return userId ? { session: { userId, activeOrganizationId: ORG } } : null;
    },
    verifyApiKey: async () => ({
      valid: true,
      key: {
        referenceId: "u_mara",
        name: "Key",
        metadata: { organizationId: ORG, scopes: ["wiki:read", "wiki:write"] },
      },
    }),
  },
} as unknown as Auth;

const client = (headers: Record<string, string>) =>
  createRouterClient(router, {
    context: (): ApiContext => ({ db: handle.db, auth, headers: new Headers(headers), meta: {} }),
  });
const as = (userId: string) => client({ "x-test-user": userId });

beforeAll(async () => {
  handle = createDatabase("pglite://memory");
  await runMigrations(handle);
  const { db } = handle;
  const createdAt = new Date();
  await db.insert(organization).values({ id: ORG, name: "Fernhill", slug: "fernhill", createdAt });
  for (const [id, role] of [
    ["u_mara", "owner"],
    ["u_ines", "editor"],
  ] as const) {
    await db.insert(user).values({ id, name: id, email: `${id}@example.test` });
    await db.insert(member).values({ id: `m_${id}`, organizationId: ORG, userId: id, role, createdAt });
  }
  await db.insert(space).values({ id: "s_wiki", organizationId: ORG, name: "Handbook", slug: "handbook" });
}, 60_000);

afterAll(async () => {
  await handle?.close();
});

describe("company AI API", () => {
  it("lets admins write the profile and everyone read it, API keys included", async () => {
    await as("u_mara").companyAi.updateProfile({ about: "Ferns.", rules: "Say du." });
    const key = client({ authorization: "Bearer oct_x" });
    expect(await key.companyAi.profile()).toMatchObject({ about: "Ferns.", rules: "Say du." });
    await expect(as("u_ines").companyAi.updateProfile({ about: "x" })).rejects.toThrow();
    await expect(key.companyAi.updateProfile({ about: "x" })).rejects.toThrow();
  });

  it("sets, lists and exports a skill", async () => {
    const mara = as("u_mara");
    const page = await mara.page.create({
      spaceId: "s_wiki",
      title: "Reply to complaints",
      markdown: "Be kind.",
    });
    await mara.companyAi.setSkill({ pageId: page.id, description: "When a customer complains" });
    const key = client({ authorization: "Bearer oct_x" });
    expect(await key.companyAi.skills()).toMatchObject([{ name: "reply-to-complaints", uses: 0 }]);
    expect((await key.companyAi.skill({ name: "reply-to-complaints" })).file).toMatch(
      /^---\nname: "reply-to/,
    );
    await expect(key.companyAi.removeSkill({ pageId: page.id })).rejects.toThrow();
    expect(await as("u_ines").companyAi.page({ pageId: page.id })).toMatchObject({
      skill: { name: "reply-to-complaints" },
      canManageSkill: false,
      canReview: true,
    });
    await mara.companyAi.removeSkill({ pageId: page.id });
    await expect(key.companyAi.skill({ name: "reply-to-complaints" })).rejects.toThrow(/not found/i);
  });

  it("checks pages and lists gaps for admins", async () => {
    const ines = as("u_ines");
    const page = await ines.page.create({ spaceId: "s_wiki", title: "Opening hours", markdown: "8 to 5." });
    const review = await ines.companyAi.verify({ pageId: page.id, version: page.version, intervalMonths: 3 });
    expect(review).toMatchObject({ state: "verified", ownerId: "u_ines" });
    expect(await ines.companyAi.reviews({ mine: true })).toMatchObject([{ id: page.id }]);
    await ines.companyAi.reportGap({ question: "Where is the spare key?" });
    await expect(ines.companyAi.gaps()).rejects.toThrow();
    const [gap] = await as("u_mara").companyAi.gaps();
    expect(gap?.question).toBe("Where is the spare key?");
    await as("u_mara").companyAi.decideGap({ id: gap?.id ?? "", status: "dismissed" });
    expect(await as("u_mara").companyAi.overview()).toMatchObject({ openGaps: 0, hasProfile: true });
  });
});
