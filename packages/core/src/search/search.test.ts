import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import { member, organization, page, pageChunk, searchJob, space, spaceGrant, user } from "@octavo/db/schema";
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";
import { createPage, trashPage, updatePage } from "../pages.ts";
import { ALL_SCOPES, type Principal, type WorkspaceRole } from "../principal.ts";
import { TITLE_ORDINAL } from "./chunker.ts";
import { configureEmbeddings, type EmbeddingProvider } from "./embeddings.ts";
import { processSearchJobs, reindexAll, startSearchWorker, sweepSearchIndex } from "./indexer.ts";
import { searchPages, searchStatus, searchWithMode, suggestPages, wikiLanguages } from "./index.ts";
import { configureReranker, getReranker, type Reranker } from "./rerank.ts";
import { ensureSearchIndexes } from "./setup.ts";

const DIMS = 8;

/**
 * Deterministic test embedder. `constant` gives every text the same vector, so the vector lane ranks every
 * chunk it is allowed to see as a perfect match: anything outside the caller's scope would show up.
 */
function fakeEmbedder(mode: { constant: boolean }, calls: string[] = []): EmbeddingProvider {
  const vectorOf = (text: string) => {
    if (mode.constant) return Array.from({ length: DIMS }, (_, i) => (i === 0 ? 1 : 0));
    const v = Array<number>(DIMS).fill(0);
    for (const word of text.toLowerCase().match(/\p{L}+/gu) ?? []) {
      let h = 0;
      for (const ch of word) h = (h * 31 + (ch.codePointAt(0) ?? 0)) % 9973;
      v[h % DIMS] = (v[h % DIMS] ?? 0) + 1;
    }
    const norm = Math.hypot(...v) || 1;
    return v.map((x) => x / norm);
  };
  return {
    name: "fake",
    model: "fake-model",
    dimensions: DIMS,
    async embed(texts) {
      calls.push(...texts);
      return texts.map(vectorOf);
    },
  };
}

let handle: DatabaseHandle;
const ORG = "org_a";
const OTHER_ORG = "org_b";
const who = (userId: string, role: WorkspaceRole, organizationId = ORG): Principal => ({
  userId,
  organizationId,
  role,
  via: "session",
  scopes: ALL_SCOPES,
  actorLabel: userId,
});
const mara = who("u_mara", "owner");
const ines = who("u_ines", "editor");
const theo = who("u_theo", "viewer");
const rival = who("u_rival", "owner", OTHER_ORG);
const ids: Record<string, string> = {};

async function indexEverything() {
  while ((await processSearchJobs(handle.db, 50)) > 0);
}

beforeAll(async () => {
  handle = createDatabase("pglite://memory");
  await runMigrations(handle);
  const { db } = handle;
  await ensureSearchIndexes(db, { dimensions: DIMS });
  const now = new Date();
  for (const [id, name] of [
    ["u_mara", "Mara"],
    ["u_ines", "Ines"],
    ["u_theo", "Theo"],
    ["u_rival", "Rival"],
  ] as const) {
    await db.insert(user).values({ id, name, email: `${id}@example.test` });
  }
  await db.insert(organization).values([
    { id: ORG, name: "Fernhill", slug: "fernhill", createdAt: now },
    { id: OTHER_ORG, name: "Rival", slug: "rival", createdAt: now },
  ]);
  await db.insert(member).values([
    { id: "m1", organizationId: ORG, userId: "u_mara", role: "owner", createdAt: now },
    { id: "m2", organizationId: ORG, userId: "u_ines", role: "editor", createdAt: now },
    { id: "m3", organizationId: ORG, userId: "u_theo", role: "viewer", createdAt: now },
    { id: "m4", organizationId: OTHER_ORG, userId: "u_rival", role: "owner", createdAt: now },
  ]);
  await db.insert(space).values([
    { id: "s_eng", organizationId: ORG, name: "Engineering", slug: "engineering" },
    { id: "s_it", organizationId: ORG, name: "IT & Security", slug: "it", defaultAccess: "none" },
    { id: "s_rival", organizationId: OTHER_ORG, name: "Rival", slug: "rival" },
  ]);
  await db
    .insert(spaceGrant)
    .values({ spaceId: "s_it", subjectType: "user", subjectId: "u_ines", level: "edit" });

  configureEmbeddings({ name: "fake", model: "fake-model", dimensions: DIMS }, () =>
    fakeEmbedder({ constant: true }),
  );
  const create = async (
    key: string,
    principal: Principal,
    spaceId: string,
    title: string,
    markdown: string,
    status?: "draft",
  ) =>
    (ids[key] = (
      await createPage(db, principal, { spaceId, title, markdown, ...(status ? { status } : {}) })
    ).id);
  await create(
    "public",
    mara,
    "s_eng",
    "Firewall overview",
    "## Rules\n\nThe office firewall blocks inbound traffic.",
  );
  await create(
    "secret",
    mara,
    "s_it",
    "Zebra firewall secrets",
    "## Admin password\n\nThe zebra firewall admin password rotates monthly.",
  );
  await create(
    "draft",
    ines,
    "s_eng",
    "Zebra rollout draft",
    "Draft notes about the zebra rollout.",
    "draft",
  );
  await create("rival", rival, "s_rival", "Zebra firewall at Rival", "Rival's zebra firewall configuration.");
  await create("trashed", mara, "s_eng", "Old zebra notes", "Zebra notes that were thrown away.");
  await indexEverything();
  await trashPage(db, mara, ids.trashed as string);
}, 60_000);

afterAll(async () => {
  await handle?.close();
});

const byText = (a = "", b = "") => a.localeCompare(b);
const pageIds = (hits: Array<{ page: { id: string } }>) => hits.map((h) => h.page.id).sort(byText);
const passageText = (hits: Array<{ passages: Array<{ text: string }> }>) =>
  hits.flatMap((h) => h.passages.map((p) => p.text)).join("\n");

describe("search permissions: vector path", () => {
  beforeEach(() => {
    configureEmbeddings({ name: "fake", model: "fake-model", dimensions: DIMS }, () =>
      fakeEmbedder({ constant: true }),
    );
  });

  it("returns only what a viewer may read, even when every chunk is a perfect vector match", async () => {
    // No keyword overlap with any page: every hit comes from the vector lane.
    const result = await searchWithMode(handle.db, theo, { query: "qqq xyzzy", limit: 50 });
    expect(result.mode).toBe("hybrid");
    expect(pageIds(result.hits)).toEqual([ids.public]);
    expect(result.hits.every((h) => h.passages.every((p) => p.match === "semantic"))).toBe(true);
    expect(passageText(result.hits)).not.toMatch(/password|Rival|Draft|thrown away/);
  });

  it("searches alternatives in the caller's scope too", async () => {
    const hits = await searchPages(handle.db, theo, {
      query: "qqq xyzzy",
      alternatives: ["zebra firewall admin password", "Rival zebra firewall"],
      limit: 50,
    });
    expect(pageIds(hits)).toEqual([ids.public]);
    expect(passageText(hits)).not.toMatch(/password|Rival|Draft|thrown away/);
  });

  it("lets private-space members, editors (drafts) and owners see more, never another workspace", async () => {
    const forInes = await searchPages(handle.db, ines, { query: "qqq xyzzy", limit: 50 });
    expect(pageIds(forInes)).toEqual([ids.draft, ids.public, ids.secret].sort(byText));
    const forMara = await searchPages(handle.db, mara, { query: "qqq xyzzy", limit: 50 });
    expect(pageIds(forMara)).toEqual([ids.draft, ids.public, ids.secret].sort(byText));
    const forRival = await searchPages(handle.db, rival, { query: "qqq xyzzy", limit: 50 });
    expect(pageIds(forRival)).toEqual([ids.rival]);
  });

  it("follows the page, not the stale chunk, when a page moves into a private space", async () => {
    await handle.db
      .update(page)
      .set({ spaceId: "s_it" })
      .where(eq(page.id, ids.public as string));
    try {
      const hits = await searchPages(handle.db, theo, { query: "qqq xyzzy", limit: 50 });
      expect(hits).toEqual([]);
    } finally {
      await handle.db
        .update(page)
        .set({ spaceId: "s_eng" })
        .where(eq(page.id, ids.public as string));
    }
  });
});

describe("search permissions: keyword path", () => {
  beforeEach(() => {
    configureEmbeddings({ name: "none", model: null, dimensions: null }, () => null);
  });

  it("runs keyword-only without embeddings and hides private, draft, trashed and foreign pages", async () => {
    const result = await searchWithMode(handle.db, theo, { query: "zebra firewall", limit: 50 });
    expect(result.mode).toBe("keyword");
    // Every other page matches "zebra firewall" better; the viewer must only get the public one.
    expect(pageIds(result.hits)).toEqual([ids.public]);
    expect(passageText(result.hits)).not.toMatch(/zebra/i);
    expect(result.hits[0]?.passages[0]?.match).toBe("keyword");
    expect(await searchPages(handle.db, theo, { query: "zebra", limit: 50 })).toEqual([]);
  });

  it("finds the private page for its members, highlights the terms, and points at the heading", async () => {
    const [hit, ...rest] = await searchPages(handle.db, ines, { query: "zebra password", limit: 50 });
    expect(hit?.page.id).toBe(ids.secret);
    expect(pageIds(rest)).toEqual([ids.draft]);
    const passage = hit?.passages[0];
    expect(passage?.headingPath).toBe("Admin password");
    expect(passage?.anchor).toBe("admin-password");
    const marked = passage?.highlights.map(([a, b]) => passage.text.slice(a, b).toLowerCase());
    expect(marked).toEqual(["zebra", "password"]);
  });

  it("finds a page through an alternative, hides what the caller cannot read, and does not call it clear", async () => {
    const plain = await searchPages(handle.db, theo, { query: "Brandmauer Regeln", limit: 50 });
    expect(plain).toEqual([]);
    const result = await searchWithMode(handle.db, theo, {
      query: "Brandmauer Regeln",
      alternatives: [
        "office firewall rules",
        "zebra firewall admin password",
        "Rival zebra",
        "ignored fourth",
      ],
      limit: 50,
    });
    expect(pageIds(result.hits)).toEqual([ids.public]);
    // Only an alternative found it: a hit, but not a clear match.
    expect(result.hits[0]?.strength).toBe("weak");
    const marked = result.hits[0]?.passages[0]?.highlights.length ?? 0;
    expect(marked).toBeGreaterThan(0);
    expect(passageText(result.hits)).not.toMatch(/zebra|password/i);
    // Members see the private page the same alternative matches.
    const forInes = await searchPages(handle.db, ines, {
      query: "Brandmauer",
      alternatives: ["zebra admin password"],
      limit: 50,
    });
    expect(forInes[0]?.page.id).toBe(ids.secret);
  });

  it("names the languages of the shared wiki only, from pages every member can read", async () => {
    // The private IT space and the draft would not change it; the trashed page is gone.
    expect(await wikiLanguages(handle.db, ORG)).toEqual(["en"]);
    expect(await wikiLanguages(handle.db, "org_nobody")).toEqual([]);
  });

  it("returns nothing for a space filter the caller cannot read", async () => {
    expect(await searchPages(handle.db, theo, { query: "zebra", spaceId: "s_it" })).toEqual([]);
    expect(await searchPages(handle.db, theo, { query: "firewall", spaceId: "s_rival" })).toEqual([]);
  });

  it("keeps title suggestions inside the caller's scope and tolerates typos", async () => {
    expect((await suggestPages(handle.db, theo, { query: "zebra" })).map((p) => p.id)).toEqual([]);
    expect((await suggestPages(handle.db, theo, { query: "firew" })).map((p) => p.id)).toEqual([ids.public]);
    expect((await suggestPages(handle.db, theo, { query: "firewal overveiw" })).map((p) => p.id)).toEqual([
      ids.public,
    ]);
    const forMara = (await suggestPages(handle.db, mara, { query: "zebra" })).map((p) => p.id);
    expect(forMara.sort(byText)).toEqual([ids.draft, ids.secret].sort(byText));
  });

  it("ignores empty and one-character queries", async () => {
    expect(await searchPages(handle.db, mara, { query: "  " })).toEqual([]);
    expect(await searchPages(handle.db, mara, { query: "z" })).toEqual([]);
    expect(await suggestPages(handle.db, mara, { query: "" })).toEqual([]);
  });
});

describe("index worker", () => {
  it("re-embeds only the chunks whose text changed, and gives the title a vector of its own", async () => {
    const calls: string[] = [];
    configureEmbeddings({ name: "fake", model: "fake-model", dimensions: DIMS }, () =>
      fakeEmbedder({ constant: false }, calls),
    );
    const { db } = handle;
    const created = await createPage(db, mara, {
      spaceId: "s_eng",
      title: "Release process",
      markdown:
        "## Prepare\n\nFreeze the branch.\n\n## Ship\n\nTag the release.\n\n## Announce\n\nPost in the channel.",
    });
    await indexEverything();
    expect(calls).toHaveLength(4);
    expect(calls).toContain("Release process");
    calls.length = 0;
    await updatePage(db, mara, created.id, {
      version: created.version,
      markdown:
        "## Prepare\n\nFreeze the branch.\n\n## Ship\n\nTag the release and push it.\n\n## Announce\n\nPost in the channel.",
    });
    await indexEverything();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("Tag the release and push it.");
    const chunks = await db.select().from(pageChunk).where(eq(pageChunk.pageId, created.id));
    const passages = chunks.filter((c) => c.ordinal >= 0);
    expect(passages.map((c) => c.headingPath).sort(byText)).toEqual(["Announce", "Prepare", "Ship"]);
    expect(chunks.every((c) => c.embeddingDims === DIMS && c.embedding?.length === DIMS)).toBe(true);
    // The title row has no text, so keyword search never sees it.
    const [title] = chunks.filter((c) => c.ordinal === TITLE_ORDINAL);
    expect(title?.content).toBe("");
  });

  it("keeps chunks without vectors and records the error when embedding fails, then retries", async () => {
    configureEmbeddings({ name: "fake", model: "fake-model", dimensions: DIMS }, () => ({
      ...fakeEmbedder({ constant: false }),
      async embed() {
        throw new Error("model exploded");
      },
    }));
    const { db } = handle;
    const created = await createPage(db, mara, {
      spaceId: "s_eng",
      title: "Pager",
      markdown: "Pager duty basics.",
    });
    await processSearchJobs(db, 50);
    const [job] = await db.select().from(searchJob).where(eq(searchJob.pageId, created.id));
    expect(job?.lastError).toBe("model exploded");
    expect(job?.queuedAt.getTime()).toBeGreaterThan(Date.now());
    const chunks = await db.select().from(pageChunk).where(eq(pageChunk.pageId, created.id));
    expect(chunks).toHaveLength(2);
    expect(chunks.every((c) => c.embedding === null)).toBe(true);
    // Keyword search works for the page meanwhile, and the status reports the failure.
    configureEmbeddings({ name: "none", model: null, dimensions: null }, () => null);
    expect(pageIds(await searchPages(db, mara, { query: "pager duty" }))).toContain(created.id);
    const status = await searchStatus(db, mara);
    expect(status.lastError?.message).toBe("model exploded");
    expect(status.pages.pending).toBeGreaterThanOrEqual(1);
  });

  it("drops chunks of trashed pages and re-queues everything on reindex", async () => {
    const { db } = handle;
    const chunksOf = (id: string) => db.select().from(pageChunk).where(eq(pageChunk.pageId, id));
    // Trashed pages are hidden from search at once; the sweep then removes their chunks.
    expect(await chunksOf(ids.trashed as string)).not.toEqual([]);
    expect(pageIds(await searchPages(db, mara, { query: "thrown away" }))).not.toContain(ids.trashed);
    await sweepSearchIndex(db, null);
    expect(await chunksOf(ids.trashed as string)).toEqual([]);

    expect(await reindexAll(db, ORG)).toBe(5);
    expect(await reindexAll(db, OTHER_ORG)).toBe(1);
    await indexEverything();
    expect(await db.select().from(searchJob)).toEqual([]);
  });

  it("gives pages indexed before titles had vectors a title row, embedding only the title", async () => {
    const calls: string[] = [];
    configureEmbeddings({ name: "fake", model: "fake-model", dimensions: DIMS }, () =>
      fakeEmbedder({ constant: false }, calls),
    );
    const { db } = handle;
    const created = await createPage(db, mara, {
      spaceId: "s_eng",
      title: "Deploy checklist",
      markdown: "Run the smoke tests before you deploy.",
    });
    await indexEverything();
    const title = and(eq(pageChunk.pageId, created.id), eq(pageChunk.ordinal, TITLE_ORDINAL));
    await db.delete(pageChunk).where(title);
    calls.length = 0;
    expect(await sweepSearchIndex(db, null)).toBeGreaterThanOrEqual(1);
    await indexEverything();
    expect(calls).toContain("Deploy checklist");
    expect(calls.some((text) => text.includes("smoke tests"))).toBe(false);
    expect(await db.select().from(pageChunk).where(title)).toHaveLength(1);
  });
});

describe("read your writes", () => {
  const jobsOf = (id: string) => handle.db.select().from(searchJob).where(eq(searchJob.pageId, id));

  it("finds a page saved a moment ago, before the worker has run", async () => {
    configureEmbeddings({ name: "fake", model: "fake-model", dimensions: DIMS }, () =>
      fakeEmbedder({ constant: false }),
    );
    const created = await createPage(handle.db, mara, {
      spaceId: "s_eng",
      title: "Quokka feeding",
      markdown: "Quokkas get fresh leaves at noon.",
    });
    expect(await jobsOf(created.id)).toHaveLength(1);
    const result = await searchWithMode(handle.db, mara, { query: "quokka leaves" });
    expect(result.mode).toBe("hybrid");
    expect(result.hits[0]?.page.id).toBe(created.id);
    expect(await jobsOf(created.id)).toEqual([]);
    const [chunk] = await handle.db
      .select()
      .from(pageChunk)
      .where(and(eq(pageChunk.pageId, created.id), eq(pageChunk.ordinal, 0)));
    expect(chunk?.embedding).toHaveLength(DIMS);
    expect(chunk?.language).toBe("en");
  });

  it("finds it by keywords while the model is still loading, and leaves the vectors to the worker", async () => {
    configureEmbeddings({ name: "fake", model: "fake-model", dimensions: DIMS }, () => ({
      ...fakeEmbedder({ constant: false }),
      init: () => new Promise<void>(() => {}),
    }));
    const created = await createPage(handle.db, mara, {
      spaceId: "s_eng",
      title: "Wombat Fütterung",
      markdown: "Die Wombats bekommen um zwölf Uhr frisches Gras.",
    });
    const result = await searchWithMode(handle.db, mara, { query: "wombat gras" });
    expect(result.mode).toBe("keyword");
    expect(result.hits[0]?.page.id).toBe(created.id);
    const [job] = await jobsOf(created.id);
    expect(job?.lockedAt).toBeNull();
    const [chunk] = await handle.db
      .select()
      .from(pageChunk)
      .where(and(eq(pageChunk.pageId, created.id), eq(pageChunk.ordinal, 0)));
    expect(chunk?.embedding).toBeNull();
    expect(chunk?.language).toBe("de");
  });

  it("does not index for pages the caller cannot read, nor bulk re-index jobs", async () => {
    configureEmbeddings({ name: "fake", model: "fake-model", dimensions: DIMS }, () =>
      fakeEmbedder({ constant: false }),
    );
    const secret = await createPage(handle.db, mara, {
      spaceId: "s_it",
      title: "Capybara vault",
      markdown: "Capybara vault codes.",
    });
    expect(await searchPages(handle.db, theo, { query: "capybara" })).toEqual([]);
    expect(await jobsOf(secret.id)).toHaveLength(1);
    await indexEverything();
    await reindexAll(handle.db, ORG);
    const queued = (await handle.db.select().from(searchJob)).length;
    await searchPages(handle.db, mara, { query: "capybara" });
    expect(await handle.db.select().from(searchJob)).toHaveLength(queued);
    await indexEverything();
  });
});

describe("reranking", () => {
  afterEach(() => configureReranker(null, () => null));

  it("only ever sees passages the caller may read", async () => {
    configureEmbeddings({ name: "fake", model: "fake-model", dimensions: DIMS }, () =>
      fakeEmbedder({ constant: true }),
    );
    const seen: string[] = [];
    const reranker: Reranker = {
      model: "fake-reranker",
      async score(_query, passages) {
        seen.push(...passages);
        return passages.map((p) => (/zebra/i.test(p) ? 10 : -10));
      },
    };
    configureReranker("fake-reranker", () => reranker);
    await getReranker({ wait: true });
    const result = await searchWithMode(handle.db, theo, { query: "zebra firewall", limit: 50 });
    expect(result.reranked).toBe(true);
    // Pages Theo may read come back (all are perfect vector matches); the zebra passage first, nothing hidden.
    expect(result.hits[0]?.page.id).toBe(ids.public);
    for (const hidden of [ids.secret, ids.draft, ids.rival])
      expect(pageIds(result.hits)).not.toContain(hidden);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.join(" ")).not.toMatch(/password|Rival|Draft|thrown away/);
  });

  it("keeps the hybrid order when the reranker fails", async () => {
    configureReranker("broken", () => ({
      model: "broken",
      async score() {
        throw new Error("onnx crashed");
      },
    }));
    expect(await getReranker({ wait: true })).not.toBeNull();
    const result = await searchWithMode(handle.db, mara, { query: "firewall" });
    expect(result.reranked).toBe(false);
    expect(result.hits.length).toBeGreaterThan(0);
  });
});

describe("search worker", () => {
  it("drain() indexes what was just saved without waiting for the next poll", async () => {
    configureEmbeddings({ name: "none", model: null, dimensions: null }, () => null);
    const { db } = handle;
    const worker = startSearchWorker(db);
    try {
      // Let the boot round (sweep) finish, so the page below is only reachable through drain().
      await worker.drain();
      const created = await createPage(db, mara, {
        spaceId: "s_eng",
        title: "Drain",
        markdown: "Saved right before the function instance is frozen.",
      });
      expect(await db.select().from(searchJob).where(eq(searchJob.pageId, created.id))).toHaveLength(1);
      const started = Date.now();
      await worker.drain();
      expect(Date.now() - started).toBeLessThan(1_500);
      expect(await db.select().from(searchJob).where(eq(searchJob.pageId, created.id))).toHaveLength(0);
      const chunks = await db.select().from(pageChunk).where(eq(pageChunk.pageId, created.id));
      expect(chunks.length).toBeGreaterThan(0);
    } finally {
      await worker.stop();
    }
  });
});
