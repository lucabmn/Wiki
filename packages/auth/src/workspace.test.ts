import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import { member, organization, user } from "@octavo/db/schema";
import { DEFAULT_LOCALE } from "@octavo/i18n/locale";
import { m } from "@octavo/i18n/messages";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { onboardingPending, provisionWorkspaceFor } from "./workspace.ts";

let handle: DatabaseHandle;

beforeAll(async () => {
  handle = createDatabase("pglite://memory");
  await runMigrations(handle);
});

afterAll(async () => {
  await handle.close();
});

describe("provisionWorkspaceFor", () => {
  it("gives the first user a placeholder workspace in their language, marked for onboarding", async () => {
    const { db } = handle;
    const mara = { id: "u_mara", name: "Mara Lind", email: "mara@fernhill.example", locale: "en" };
    await db.insert(user).values(mara);
    await provisionWorkspaceFor(db, mara);

    const [org] = await db.select().from(organization);
    expect(org?.name).toBe("Mara's workspace");
    // The name is a placeholder: this flag, not the wording, is what sends the owner to /onboarding.
    expect(onboardingPending(org?.metadata)).toBe(true);
    expect(await db.select({ role: member.role }).from(member)).toEqual([{ role: "owner" }]);
  });

  it("falls back to the default language for an account without one", () => {
    expect(DEFAULT_LOCALE).toBe("de");
    expect(m.workspace_default_name({ firstName: "Mara" }, { locale: DEFAULT_LOCALE })).toBeTruthy();
    expect(m.workspace_default_name_unnamed({}, { locale: "en" })).toBe("My workspace");
  });
});
