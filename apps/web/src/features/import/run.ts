import type { TiptapNode } from "@octavo/core/markdown";
import { fillPlaceholders, linkedPaths, type StoredImage } from "./doc.ts";
import type { ImportImage, ParsedDoc } from "./types.ts";

/** A page to create. Items come in tree order, so a parent is always created before its children. */
export type RunItem = {
  id: string;
  path: string;
  parentId: string | null;
  title: string;
  doc: ParsedDoc | null;
  original: File | null;
};

/** What happened to an item so far; kept between runs so that a retry continues where the last one ended. */
export type Outcome = {
  page?: { id: string; version: number };
  /** Set when the page could not be created. */
  error?: unknown;
  /** The page above it is missing, so it was not tried. */
  orphan?: boolean;
  images: Map<number, StoredImage>;
  attachment?: TiptapNode;
  originalFailed?: boolean;
  /** Paths whose links are already in the saved page. */
  linked: Set<string>;
};

export type ImportApi = {
  create: (page: {
    parentId: string | null;
    title: string;
    content: TiptapNode;
  }) => Promise<{ id: string; version: number }>;
  update: (page: { id: string; version: number; content: TiptapNode }) => Promise<{ version: number }>;
  upload: (file: File, pageId: string) => Promise<StoredImage & { name: string; size: number }>;
  /** The server turned the request away because there were too many; it is safe to send it again. */
  isRateLimit: (error: unknown) => boolean;
};

/** The server counts requests per minute; together these waits outlast one window. */
const WAITS = [2_000, 5_000, 10_000, 20_000, 30_000];

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done);
  });

const emptyDoc: TiptapNode = { type: "doc", content: [{ type: "paragraph" }] };

const toFile = (image: ImportImage) => new File([image.bytes], image.name, { type: image.type });

/**
 * Creates the pages one after the other, each with its pictures and original file. Links to pages that did
 * not exist yet are added in a second pass, which also runs after a stop so that finished pages are complete.
 */
export async function runImport(
  items: RunItem[],
  outcomes: Map<string, Outcome>,
  options: {
    api: ImportApi;
    signal: AbortSignal;
    aliases?: ReadonlyMap<string, string>;
    onProgress?: (done: number, item: RunItem) => void;
    onWait?: (waiting: boolean) => void;
    sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  },
): Promise<void> {
  const { api, signal, aliases, onProgress, onWait, sleep = pause } = options;

  const patiently = async <T>(call: () => Promise<T>): Promise<T> => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await call();
      } catch (error) {
        const wait = WAITS[attempt];
        if (wait === undefined || signal.aborted || !api.isRateLimit(error)) throw error;
        onWait?.(true);
        await sleep(wait, signal);
        onWait?.(false);
        if (signal.aborted) throw error;
      }
    }
  };

  const byPath = new Map(items.map((item) => [item.path, item.id]));
  const pageId = (path: string) => outcomes.get(byPath.get(aliases?.get(path) ?? path) ?? "")?.page?.id;
  const contentOf = (item: RunItem, outcome: Outcome): TiptapNode => {
    const doc = fillPlaceholders(item.doc?.content ?? emptyDoc, pageId, (index) => outcome.images.get(index));
    return outcome.attachment ? { ...doc, content: [...(doc.content ?? []), outcome.attachment] } : doc;
  };
  const reachable = (item: RunItem) =>
    item.doc ? linkedPaths(item.doc.content).filter((path) => pageId(path)) : [];

  const save = async (item: RunItem, outcome: Outcome) => {
    if (!outcome.page) return;
    const linked = reachable(item);
    const { id, version } = outcome.page;
    const saved = await patiently(() => api.update({ id, version, content: contentOf(item, outcome) }));
    outcome.page.version = saved.version;
    outcome.linked = new Set(linked);
  };

  const addFiles = async (item: RunItem, outcome: Outcome, id: string) => {
    for (const [index, image] of (item.doc?.images ?? []).entries()) {
      try {
        outcome.images.set(index, await patiently(() => api.upload(toFile(image), id)));
      } catch {
        // Counted in the result: a missing picture never costs the page.
      }
    }
    if (item.original) {
      const { original } = item;
      try {
        const file = await patiently(() => api.upload(original, id));
        outcome.attachment = {
          type: "attachment",
          attrs: { fileId: file.id, name: file.name, size: file.size },
        };
      } catch {
        outcome.originalFailed = true;
      }
    }
    if (!outcome.images.size && !outcome.attachment) return;
    try {
      await save(item, outcome);
    } catch {
      outcome.images.clear();
      if (outcome.attachment) outcome.originalFailed = true;
      delete outcome.attachment;
    }
  };

  for (const [index, item] of items.entries()) {
    if (signal.aborted) break;
    if (outcomes.get(item.id)?.page) continue;
    onProgress?.(index, item);
    const outcome: Outcome = { images: new Map(), linked: new Set() };
    const parent = item.parentId ? outcomes.get(item.parentId)?.page?.id : null;
    if (parent === undefined) {
      outcomes.set(item.id, { ...outcome, orphan: true });
      continue;
    }
    try {
      const linked = reachable(item);
      outcome.page = await patiently(() =>
        api.create({ parentId: parent, title: item.title, content: contentOf(item, outcome) }),
      );
      outcome.linked = new Set(linked);
    } catch (error) {
      // Stopped while waiting for the server: the page was simply not reached.
      if (!(signal.aborted && api.isRateLimit(error))) outcomes.set(item.id, { ...outcome, error });
      continue;
    }
    outcomes.set(item.id, outcome);
    await addFiles(item, outcome, outcome.page.id);
  }

  for (const item of items) {
    const outcome = outcomes.get(item.id);
    if (!outcome?.page || reachable(item).every((path) => outcome.linked.has(path))) continue;
    try {
      await save(item, outcome);
    } catch {
      // Someone may already be editing the page; its text is complete, only these links are missing.
    }
  }
}
