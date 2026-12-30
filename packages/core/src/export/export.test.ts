/* Exports: a page as Word, checked in the XML Word reads, and a space as a ZIP of Markdown files. */
import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import {
  auditLog,
  file,
  member,
  organization,
  type TiptapNode,
  user,
  workspaceSettings,
} from "@octavo/db/schema";
import { and, eq } from "drizzle-orm";
import { strFromU8, unzipSync } from "fflate";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import type { StorageDriver } from "../files/storage.ts";
import { markdownToTiptap } from "../markdown.ts";
import { createPage, trashPage } from "../pages.ts";
import { ALL_SCOPES, type Principal, type WorkspaceRole } from "../principal.ts";
import { setPageRestrictions } from "../restrictions.ts";
import { createSpace, ensurePersonalSpace } from "../spaces.ts";
import { type DocxLabels, writeDocx } from "./docx.ts";
import { safeFileName, uniqueNames } from "./names.ts";
import { exportPageDocx } from "./page-docx.ts";
import { exportSpace } from "./space-zip.ts";

const ORG = "org_export";
let handle: DatabaseHandle;
const db = () => handle.db;
const who = (userId: string, role: WorkspaceRole, extra: Partial<Principal> = {}): Principal => ({
  userId,
  organizationId: ORG,
  role,
  via: "session",
  scopes: ALL_SCOPES,
  actorLabel: userId,
  ...extra,
});
const mara = who("u_mara", "owner");
const jonas = who("u_jonas", "admin");
const ines = who("u_ines", "editor");

const stored = new Map<string, Uint8Array<ArrayBuffer>>();
const storage: StorageDriver = {
  kind: "fs",
  put: async () => undefined,
  get: async (key) => {
    const bytes = stored.get(key);
    return bytes ? new Blob([bytes]).stream() : null;
  },
  delete: async () => undefined,
};
const labels: DocxLabels = {
  untitled: "Untitled",
  file: "File",
  callout: { info: "Info", tip: "Tip", warning: "Warning", danger: "Danger" },
};
const words = { untitled: "Untitled" };

let png: Uint8Array<ArrayBuffer>;
const addFile = async (id: string, pageId: string, name: string, mimeType: string, bytes = png) => {
  stored.set(`2026/01/${id}`, bytes);
  await db()
    .insert(file)
    .values({
      id,
      organizationId: ORG,
      uploaderId: "u_mara",
      pageId,
      name,
      mimeType,
      size: bytes.byteLength,
      storageKey: `2026/01/${id}`,
      sha256: id,
    });
};

beforeAll(async () => {
  png = new Uint8Array(
    await sharp({ create: { width: 2400, height: 1200, channels: 4, background: "#2368b0" } })
      .png()
      .toBuffer(),
  );
  handle = createDatabase("pglite://memory");
  await runMigrations(handle);
  const now = new Date();
  await db().insert(organization).values({ id: ORG, name: "Fernhill", slug: "fernhill", createdAt: now });
  for (const u of [mara, jonas, ines]) {
    await db()
      .insert(user)
      .values({ id: u.userId, name: u.userId, email: `${u.userId}@example.test` });
    await db()
      .insert(member)
      .values({ id: `m_${u.userId}`, organizationId: ORG, userId: u.userId, role: u.role, createdAt: now });
  }
  await db().insert(workspaceSettings).values({ organizationId: ORG });
}, 60_000);

afterAll(async () => {
  await handle?.close();
});

const partsOf = (bytes: Uint8Array) => {
  const parts = unzipSync(bytes);
  const read = (name: string) => strFromU8(parts[name] ?? new Uint8Array());
  return {
    names: Object.keys(parts),
    document: read("word/document.xml"),
    numbering: read("word/numbering.xml"),
    links: read("word/_rels/document.xml.rels"),
  };
};
const docx = async (doc: TiptapNode, title = "Guide") =>
  partsOf(await writeDocx({ title, subtitle: "Updated today", doc, images: new Map(), labels }));

describe("Word documents", () => {
  it("use Word's own headings, lists, checkboxes and tables", async () => {
    const { document, numbering } = await docx(
      markdownToTiptap(
        [
          "# One",
          "## Two",
          "Some **bold**, *italic* and `code`.",
          "- a\n  - b\n- c",
          "3. three\n4. four",
          "- [x] done\n- [ ] open",
          "| Name | Size |\n| --- | --- |\n| Rover | 12 |",
          "---",
          "```ts\nconst a = 1;\nconst b = 2;\n```",
          "> Quoted",
        ].join("\n\n"),
      ),
    );
    for (const style of ["Title", "Heading1", "Heading2", "Code"])
      expect(document).toContain(`<w:pStyle w:val="${style}"/>`);
    expect(document).toMatch(/<w:b\/>.*?bold/s);
    expect(document).toMatch(/<w:i\/>.*?italic/s);
    // Two levels of bullets and a numbered list that starts at 3.
    expect(document).toContain('<w:ilvl w:val="1"/>');
    expect(numbering).toContain('<w:start w:val="3"/>');
    expect(document.match(/<w14:checkbox>/g)).toHaveLength(2);
    expect(document).toContain('<w14:checked w14:val="1"/>');
    // The header row repeats on every page the table spans.
    expect(document).toContain("<w:tblHeader/>");
    expect(document).toMatch(/Rover.*12/s);
    expect(document).toMatch(/const a = 1;.*<w:br\/>.*const b = 2;/s);
    // The quote is a one-cell table, so two tables in all.
    expect(document.match(/<w:tbl>/g)).toHaveLength(2);
  });

  it("carry callouts, sections, links and attachments", async () => {
    const { document, links } = await docx({
      type: "doc",
      content: [
        {
          type: "callout",
          attrs: { kind: "warning" },
          content: markdownToTiptap("Mind the arm.").content ?? [],
        },
        {
          type: "details",
          content: [
            { type: "detailsSummary", content: [{ type: "text", text: "More" }] },
            { type: "detailsContent", content: markdownToTiptap("Hidden part.").content ?? [] },
          ],
        },
        { type: "attachment", attrs: { fileId: "f1", name: "Plan.pdf", size: 2048 } },
        ...(markdownToTiptap(
          "[Web](https://example.com/a?b=1&c=2), [Page](/pages/p1) and [Ines](/people/u_ines)",
        ).content ?? []),
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Bad", marks: [{ type: "link", attrs: { href: "javascript:x()" } }] },
          ],
        },
      ],
    });
    for (const text of ["Warning", "Mind the arm.", "More", "Hidden part.", "Plan.pdf", "Ines", "Bad"])
      expect(document).toContain(text);
    expect(links).toContain('Target="https://example.com/a?b=1&amp;c=2"');
    expect(links).toMatch(/Target="https?:\/\/[^"]+\/pages\/p1"/);
    expect(links).toMatch(/Target="https?:\/\/[^"]+\/api\/files\/f1\?download"/);
    expect(links).not.toContain("u_ines");
    expect(links).not.toContain("javascript");
  });

  it("stay valid with characters XML forbids and with nothing on the page", async () => {
    const { document } = await docx(
      {
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: "a\u0000\u000bb <&> \ud800" }] }],
      },
      "Bell \u0007",
    );
    expect(document).toContain("ab &lt;&amp;&gt;");
    // oxlint-disable-next-line no-control-regex
    expect(document).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/);
    expect((await docx({ type: "doc" }, "")).document).toContain("Untitled");
  });

  it("contain the page's pictures in a size to mail, for people who can read the page", async () => {
    const space = await createSpace(db(), mara, { name: "Word" });
    const secret = await createPage(db(), mara, { spaceId: space.id, title: "Secret", markdown: "x" });
    await addFile("hidden", secret.id, "hidden.png", "image/png");
    await setPageRestrictions(db(), mara, secret.id, { view: [{ type: "user", id: "u_mara" }], edit: [] });
    const page = await createPage(db(), mara, { spaceId: space.id, title: 'Arm: "setup"', markdown: "x" });
    await addFile("arm", page.id, "arm.png", "image/png");
    const pictures = await createPage(db(), mara, {
      spaceId: space.id,
      title: 'Arm: "setup"?',
      content: {
        type: "doc",
        content: [
          { type: "image", attrs: { fileId: "arm", alt: "The arm", title: "Figure 1" } },
          { type: "image", attrs: { fileId: "hidden", alt: "Not for you" } },
        ],
      },
    });
    const text = { labels, subtitle: () => "Updated today" };
    const { name, bytes } = await exportPageDocx(db(), storage, ines, pictures.id, text);
    expect(name).toBe("Arm setup.docx");
    const { names, document } = partsOf(bytes);
    const media = names.filter((n) => n.startsWith("word/media/"));
    expect(media).toHaveLength(1);
    expect((await sharp(unzipSync(bytes)[media[0] ?? ""]).metadata()).width).toBe(1600);
    expect(document).toContain("Figure 1");
    expect(document).toContain("[Not for you]");

    await expect(exportPageDocx(db(), storage, ines, secret.id, text)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(
      exportPageDocx(db(), storage, who("u_ines", "editor", { via: "oauth" }), pictures.id, text),
    ).rejects.toMatchObject({ reason: "api.browser_only" });
  });
});

describe("spaces as ZIP", () => {
  const unzip = async (spaceId: string, by: Principal) => {
    const { name, stream } = await exportSpace(db(), storage, by, spaceId, words);
    const parts = unzipSync(new Uint8Array(await new Response(stream).arrayBuffer()));
    return { name, parts, read: (path: string) => strFromU8(parts[path] ?? new Uint8Array()) };
  };

  it("mirror the page tree, with files and links that work inside the archive", async () => {
    const space = await createSpace(db(), mara, { name: "Robots / Arms" });
    const add = async (title: string, parentId?: string, markdown = "Text.") =>
      createPage(db(), mara, { spaceId: space.id, title, markdown, ...(parentId ? { parentId } : {}) });
    const top = await add("Handbook");
    const child = await add("Setup (v2)", top.id);
    await add("handbook");
    await add("CON");
    const trashed = await add("Old");
    await trashPage(db(), mara, trashed.id);
    await addFile("photo", child.id, "Arm photo.png", "image/png");
    await addFile("sheet", child.id, "Sheet.pdf", "application/pdf", new Uint8Array([1, 2, 3]));
    await createPage(db(), mara, {
      spaceId: space.id,
      parentId: child.id,
      title: "Links",
      content: {
        type: "doc",
        content: [
          { type: "image", attrs: { fileId: "photo", alt: "Arm" } },
          { type: "attachment", attrs: { fileId: "sheet", name: "Sheet.pdf", size: 3 } },
          ...(markdownToTiptap(`[Up](/pages/${top.id}), [Side](/pages/${child.id}), [Ines](/people/u_ines)`)
            .content ?? []),
        ],
      },
    });
    const { name, parts, read } = await unzip(space.id, mara);
    expect(name).toBe("Robots Arms.zip");
    expect(Object.keys(parts).sort()).toEqual(
      [
        "CON_.md",
        "Handbook.md",
        "Handbook/Setup (v2).md",
        "Handbook/Setup (v2)/Links.md",
        "files/Sheet.pdf",
        "handbook (2).md",
        "images/Arm photo.png",
      ].sort(),
    );
    expect(read("Handbook.md")).toMatch(/^# Handbook\n\nText\./);
    const links = read("Handbook/Setup (v2)/Links.md");
    expect(links).toContain("![Arm](../../images/Arm%20photo.png)");
    expect(links).toContain("[Sheet.pdf](../../files/Sheet.pdf)");
    expect(links).toContain("[Up](../../Handbook.md)");
    expect(links).toContain("[Side](../Setup%20%28v2%29.md)");
    expect(links).not.toContain("u_ines");
    expect(parts["images/Arm photo.png"]).toEqual(png);
    expect([...(parts["files/Sheet.pdf"] ?? [])]).toEqual([1, 2, 3]);
    const [entry] = await db()
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, "space.export"), eq(auditLog.targetId, space.id)));
    expect(entry).toMatchObject({ actorId: "u_mara", targetLabel: "Robots / Arms", metadata: { pages: 5 } });
  });

  it("are for people who manage the space, in the browser, and never of private notes", async () => {
    const space = await createSpace(db(), mara, { name: "Managed" });
    await expect(exportSpace(db(), storage, ines, space.id, words)).rejects.toMatchObject({
      reason: "space.manager_only",
    });
    await expect(
      exportSpace(db(), storage, who("u_mara", "owner", { via: "api_key" }), space.id, words),
    ).rejects.toMatchObject({ reason: "api.browser_only" });
    const own = await ensurePersonalSpace(db(), mara);
    await expect(exportSpace(db(), storage, mara, own.id, words)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    const closed = await createSpace(db(), ines, { name: "Closed", defaultAccess: "none" }).catch(() => null);
    if (closed)
      await expect(exportSpace(db(), storage, who("u_x", "editor"), closed.id, words)).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
  });

  it("leave out pages the exporter cannot read, also when they are closed meanwhile", async () => {
    const space = await createSpace(db(), jonas, { name: "Mixed" });
    const add = async (title: string, parentId?: string) =>
      (
        await createPage(db(), mara, {
          spaceId: space.id,
          title,
          markdown: `Body of ${title}`,
          ...(parentId ? { parentId } : {}),
        })
      ).id;
    const hidden = await add("Hidden");
    const later = await add("Closed later");
    await add("Open");
    const only = { view: [{ type: "user" as const, id: "u_mara" }], edit: [] };
    await setPageRestrictions(db(), mara, hidden, only);
    const { stream } = await exportSpace(db(), storage, jonas, space.id, words);
    await setPageRestrictions(db(), mara, later, only);
    const parts = unzipSync(new Uint8Array(await new Response(stream).arrayBuffer()));
    expect(Object.keys(parts)).toEqual(["Open.md"]);
  });
});

describe("file names", () => {
  it("work on every system", () => {
    expect(safeFileName("a/b\\c:d*e", "x")).toBe("a b c d e");
    expect(safeFileName("  ..hidden. ", "x")).toBe("hidden");
    expect(safeFileName("???", "x")).toBe("x");
    expect(safeFileName("nul", "x")).toBe("nul_");
    expect(safeFileName("Überblick 🚀", "x")).toBe("Überblick 🚀");
    const unique = uniqueNames();
    expect([unique("", "A", ".md"), unique("", "a", ".md"), unique("b/", "A", ".md")]).toEqual([
      "A.md",
      "a (2).md",
      "A.md",
    ]);
  });
});
