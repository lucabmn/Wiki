// @vitest-environment happy-dom
import type { TiptapNode } from "@octavo/core/markdown";
import { beforeAll, describe, expect, it, vi } from "vite-plus/test";
import { readFiles } from "./read.ts";
import { type ImportApi, type Outcome, runImport, type RunItem } from "./run.ts";
import { PNG, zipOf } from "./test-files.ts";

// The editor's extensions import icons for their menus; loading the whole icon set takes Node most of a minute.
vi.mock("@phosphor-icons/react", () => {
  const known = (key: string | symbol) => key !== "then";
  return new Proxy(
    {},
    { has: (_, key) => known(key), get: (_, key) => (known(key) ? () => null : undefined) },
  );
});

// Loaded on demand by the reader; the first load is slow and would count towards a test's timeout.
beforeAll(() => import("./parse-html.ts"), 60_000);

const LIMIT = new Error("429");
const never = new AbortController().signal;

function fakeApi(fail: (call: string) => unknown = () => undefined) {
  const pages = new Map<
    string,
    { title: string; parentId: string | null; content: TiptapNode; version: number }
  >();
  const calls: string[] = [];
  const step = (call: string) => {
    calls.push(call);
    const error = fail(call);
    if (error) throw error;
  };
  const api: ImportApi = {
    create: async (page) => {
      step(`create ${page.title}`);
      const id = `p${pages.size + 1}`;
      pages.set(id, { ...page, version: 1 });
      return { id, version: 1 };
    },
    update: async ({ id, version, content }) => {
      const page = pages.get(id);
      if (!page || page.version !== version) throw new Error("conflict");
      step(`update ${page.title}`);
      Object.assign(page, { content, version: version + 1 });
      return { version: version + 1 };
    },
    upload: async (file, pageId) => {
      step(`upload ${file.name}`);
      return {
        id: `${pageId}-${file.name}`,
        url: `/api/files/x`,
        width: 1,
        height: 1,
        name: file.name,
        size: 1,
      };
    },
    isRateLimit: (error) => error === LIMIT,
  };
  return { api, pages, calls };
}

const zipFile = (files: Record<string, string | Uint8Array>) => new File([zipOf(files)], "Export.zip");

async function itemsFrom(files: File[]): Promise<RunItem[]> {
  const { items } = await readFiles(files, { signal: never, onProgress: () => undefined });
  return items.filter((item) => !item.problem);
}

const NOTION = {
  "Start.md": "# Start\n\n[Kind](Start/Kind.md)\n\n![](Start/bild.png)\n",
  "Start/Kind.md": "# Kind\n\n[zurück](../Start.md)\n",
  "Start/bild.png": PNG,
};

describe("runImport", () => {
  it("creates parents first, uploads pictures and links in both directions", async () => {
    const { api, pages, calls } = fakeApi();
    await runImport(await itemsFrom([zipFile(NOTION)]), new Map(), { api, signal: never });
    expect(calls).toEqual(["create Start", "upload bild.png", "update Start", "create Kind", "update Start"]);
    expect(pages.get("p2")?.parentId).toBe("p1");
    expect(JSON.stringify(pages.get("p1")?.content)).toContain('"href":"/pages/p2"');
    expect(JSON.stringify(pages.get("p1")?.content)).toContain('"fileId":"p1-bild.png"');
    expect(JSON.stringify(pages.get("p2")?.content)).toContain('"href":"/pages/p1"');
  });

  it("waits when the server is busy", async () => {
    let refusals = 2;
    const waits: number[] = [];
    const { api, pages } = fakeApi((call) => (call === "create Kind" && refusals-- > 0 ? LIMIT : undefined));
    await runImport(await itemsFrom([zipFile(NOTION)]), new Map(), {
      api,
      signal: never,
      sleep: async (ms) => void waits.push(ms),
    });
    expect(waits).toEqual([2000, 5000]);
    expect(pages.size).toBe(2);
  });

  it("keeps the page when a picture fails", async () => {
    const { api, pages } = fakeApi((call) => (call.startsWith("upload") ? new Error("nope") : undefined));
    const outcomes = new Map<string, Outcome>();
    await runImport(await itemsFrom([zipFile(NOTION)]), outcomes, { api, signal: never });
    expect(pages.size).toBe(2);
    expect(JSON.stringify([...pages.values()])).not.toContain("import-");
  });

  it("skips pages below a failed one and picks both up on retry", async () => {
    let broken = true;
    const { api, pages } = fakeApi((call) =>
      call === "create Start" && broken ? new Error("500") : undefined,
    );
    const items = await itemsFrom([zipFile(NOTION)]);
    const outcomes = new Map<string, Outcome>();
    await runImport(items, outcomes, { api, signal: never });
    expect([...outcomes.values()].map((o) => [Boolean(o.error), Boolean(o.orphan)])).toEqual([
      [true, false],
      [false, true],
    ]);
    broken = false;
    await runImport(items, outcomes, { api, signal: never });
    expect([...pages.values()].map((page) => page.title)).toEqual(["Start", "Kind"]);
  });

  it("stops between pages and continues later without duplicates", async () => {
    const stop = new AbortController();
    const { api, pages } = fakeApi((call) => {
      if (call === "create Start") stop.abort();
      return undefined;
    });
    const items = await itemsFrom([zipFile(NOTION)]);
    const outcomes = new Map<string, Outcome>();
    await runImport(items, outcomes, { api, signal: stop.signal });
    expect(pages.size).toBe(1);
    expect(outcomes.size).toBe(1);
    await runImport(items, outcomes, { api, signal: never });
    expect(pages.size).toBe(2);
    expect(JSON.stringify(pages.get("p1")?.content)).toContain('"href":"/pages/p2"');
  });
});

describe("readFiles", () => {
  it("reads archives in archives and names what cannot be read", async () => {
    const { items, ignored } = await readFiles(
      [
        new File(
          [zipOf({ "Part-1.zip": zipOf({ "A.md": "# A", "x.mp4": "x" }), "A/B.csv": "a;b\n1;2" })],
          "n.zip",
        ),
        new File(["x"], "alt.doc"),
        new File([], "leer.txt"),
        new File([zipOf({ "x.mp4": "x" })], "video.zip"),
      ],
      { signal: never, onProgress: () => undefined },
    );
    expect(items.map((item) => [item.title, item.depth, item.problem])).toEqual([
      ["A", 0, null],
      ["B", 1, null],
      ["alt.doc", 0, "legacy_word"],
      ["leer", 0, "empty"],
      ["video.zip", 0, "nothing_found"],
    ]);
    expect(ignored).toBe(2);
  });

  it("skips the frame files of a Confluence export", async () => {
    const page = (title: string, parent: string) =>
      `<body><ol id="breadcrumbs"><li><a href="index.html">T</a></li>${parent}</ol><h1><span id="title-text">T : ${title}</span></h1><div id="main-content"><p>x</p></div></body>`;
    const { items } = await readFiles(
      [
        zipFile({
          "T/index.html": "<body><h1>Space</h1></body>",
          "T/Start_1.html": page("Start", ""),
          "T/Kind_2.html": page("Kind", '<li><a href="Start_1.html">Start</a></li>'),
          "T/attachments/1/anhang.txt": "x",
        }),
      ],
      { signal: never, onProgress: () => undefined },
    );
    expect(items.map((item) => [item.title, item.depth])).toEqual([
      ["Start", 0],
      ["Kind", 1],
    ]);
  });
});
