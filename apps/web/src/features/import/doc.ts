import { outlineOf, plainText, type TiptapNode } from "@octavo/core/markdown";
import { safeHref } from "#/features/editor/links.ts";
import type { ImportImage } from "./types.ts";

/**
 * Converted documents carry placeholders the editor's schema accepts, because pages and files have no ids
 * before the import runs: links to other imported files and pictures still to be uploaded.
 */
const LINK = "/pages/import#";
const IMAGE = "/api/files/import-";

export const linkPlaceholder = (path: string) => LINK + encodeURIComponent(path);
const linkedPath = (href: unknown) =>
  typeof href === "string" && href.startsWith(LINK) ? decode(href.slice(LINK.length)) : null;
const imageIndex = (src: unknown) =>
  typeof src === "string" && src.startsWith(IMAGE) ? Number(src.slice(IMAGE.length)) : null;

const IMAGE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  svg: "image/svg+xml",
};
export const extensionOf = (path: string) => /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";
export const isImagePath = (path: string) => extensionOf(path) in IMAGE_TYPES;

const decode = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

/** The path a relative link points to, or null when it leaves the import. */
export function resolvePath(from: string, href: string): string | null {
  const target = decode(href.replace(/[?#].*$/s, ""))
    .replace(/\\/g, "/")
    .normalize("NFC");
  if (!target || target.startsWith("/")) return null;
  const parts = from.split("/").slice(0, -1);
  // The first part names the archive (or the loose files); links must not climb out of it.
  const root = from.includes("/") ? 1 : 0;
  for (const part of target.split("/")) {
    if (part === "..") {
      if (parts.length <= root) return null;
      parts.pop();
    } else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}

/** A link of an imported file: safe absolute links stay, relative ones become placeholders, the rest goes. */
export function importHref(raw: string, path: string): string | null {
  const href = raw.trim();
  if (!href || href.startsWith("/") || href.startsWith("\\")) return null;
  if (href.startsWith("#")) return href;
  if (/^[a-z][a-z\d+.-]*:/i.test(href)) return safeHref(href);
  const target = resolvePath(path, href);
  return target ? linkPlaceholder(target) : null;
}

/** Collects the pictures of one document; each gets a placeholder source. */
export class ImageBag {
  readonly images: ImportImage[] = [];
  dropped = 0;
  readonly #byPath = new Map<string, string>();
  readonly #read: (path: string) => Uint8Array<ArrayBuffer> | undefined;

  constructor(read: (path: string) => Uint8Array<ArrayBuffer> | undefined = () => undefined) {
    this.#read = read;
  }

  add(bytes: Uint8Array<ArrayBuffer>, type: string, name?: string): string | null {
    const ext = Object.keys(IMAGE_TYPES).find((key) => IMAGE_TYPES[key] === type);
    if (!ext || !bytes.length) return null;
    this.images.push({ bytes, type, name: name ?? `image-${this.images.length + 1}.${ext}` });
    return `${IMAGE}${this.images.length - 1}`;
  }

  /** The placeholder for an image source as written in the file (relative path or data: URL), or null. */
  source(src: string, path: string): string | null {
    const data = /^data:(image\/[a-z+.-]+);base64,([\sa-z\d+/=]+)$/i.exec(src.trim());
    if (data) {
      try {
        const bytes = Uint8Array.from(atob((data[2] ?? "").replace(/\s/g, "")), (c) => c.charCodeAt(0));
        return this.add(bytes, (data[1] ?? "").toLowerCase());
      } catch {
        return null;
      }
    }
    if (/^([a-z][a-z\d+.-]*:|\/|\\)/i.test(src.trim())) return null;
    const target = resolvePath(path, src.trim());
    if (!target) return null;
    const known = this.#byPath.get(target);
    if (known) return known;
    const bytes = this.#read(target);
    const type = IMAGE_TYPES[extensionOf(target)];
    const placeholder = bytes && type ? this.add(bytes, type, target.split("/").pop()) : null;
    if (placeholder) this.#byPath.set(target, placeholder);
    return placeholder;
  }
}

const TEXT_BLOCKS = new Set(["paragraph", "heading", "codeBlock", "detailsSummary"]);
const paragraph = (text?: string): TiptapNode =>
  text ? { type: "paragraph", content: [{ type: "text", text }] } : { type: "paragraph" };

type Visitors = {
  href: (href: string) => string | null;
  image: (node: TiptapNode) => TiptapNode | null;
};

/** Rebuilds a document with other links and images; containers that end up empty keep an empty paragraph. */
function mapDoc(node: TiptapNode, visit: Visitors): TiptapNode[] {
  if (node.type === "image") {
    const image = visit.image(node);
    return image ? [image] : [];
  }
  // A link to a stored file would point at someone else's upload; keep its name only.
  if (node.type === "attachment") {
    const name = plainText(node);
    return name ? [paragraph(name)] : [];
  }
  if (node.type === "text") {
    if (!node.text) return [];
    if (!node.marks?.some((mark) => mark.type === "link")) return [node];
    const marks = node.marks.flatMap((mark) => {
      if (mark.type !== "link") return [mark];
      const href = typeof mark.attrs?.href === "string" ? visit.href(mark.attrs.href) : null;
      return href ? [{ type: "link", attrs: { href } }] : [];
    });
    const { marks: _old, ...rest } = node;
    return [marks.length ? { ...rest, marks } : rest];
  }
  if (!node.content) return [node];
  const children = node.content.flatMap((child) => mapDoc(child, visit));
  if (TEXT_BLOCKS.has(node.type)) {
    // Images are blocks: one inside a heading moves behind it.
    const inline = children.filter((child) => child.type !== "image");
    const { content: _old, ...rest } = node;
    return [
      inline.length ? { ...rest, content: inline } : rest,
      ...children.filter((child) => child.type === "image"),
    ];
  }
  return [{ ...node, content: children.length ? children : [paragraph()] }];
}

const mapWhole = (doc: TiptapNode, visit: Visitors): TiptapNode =>
  mapDoc(doc, visit)[0] ?? { type: "doc", content: [paragraph()] };

/** Raw Markdown links and image sources become placeholders. */
export const withPlaceholders = (doc: TiptapNode, path: string, bag: ImageBag) =>
  mapWhole(doc, {
    href: (href) => importHref(href, path),
    image: (node) => {
      const src = bag.source(typeof node.attrs?.src === "string" ? node.attrs.src : "", path);
      if (!src) bag.dropped++;
      return src ? { ...node, attrs: { ...node.attrs, src, fileId: null } } : null;
    },
  });

/** Last line of defence for every format: only safe links, placeholders and existing anchors survive. */
export function sanitizeDoc(doc: TiptapNode): TiptapNode {
  const anchors = new Set(outlineOf(doc).map((heading) => `#${heading.id}`));
  return mapWhole(doc, {
    href: (href) => {
      if (href.startsWith("#")) return anchors.has(decode(href)) ? decode(href) : null;
      if (href.startsWith("/")) return linkedPath(href) === null ? null : href;
      return safeHref(href);
    },
    image: (node) => (imageIndex(node.attrs?.src) === null ? null : node),
  });
}

/** Splits off the first-level heading that opens a document; it becomes the page title. */
export function takeTitle(doc: TiptapNode): { title: string | null; content: TiptapNode } {
  const blocks = doc.content ?? [];
  const at = blocks.findIndex((node) => node.type !== "paragraph" || plainText(node).trim());
  const first = blocks[at];
  const title = first ? plainText(first).replace(/\s+/g, " ").trim() : "";
  if (first?.type !== "heading" || first.attrs?.level !== 1 || !title || title.length > 200)
    return { title: null, content: doc };
  const rest = blocks.slice(at + 1);
  return { title, content: { ...doc, content: rest.length ? rest : [paragraph()] } };
}

export const isBlank = (doc: TiptapNode): boolean =>
  !plainText(doc).trim() && !JSON.stringify(doc).includes('"type":"image"');

/** The paths of other imported files this document links to. */
export function linkedPaths(doc: TiptapNode): string[] {
  const paths = new Set<string>();
  mapDoc(doc, {
    href: (href) => {
      const path = linkedPath(href);
      if (path !== null) paths.add(path);
      return href;
    },
    image: (node) => node,
  });
  return [...paths];
}

export type StoredImage = { id: string; url: string; width: number | null; height: number | null };

/** Fills the placeholders in; links and images without a target disappear, link texts stay. */
export function fillPlaceholders(
  doc: TiptapNode,
  pageId: (path: string) => string | undefined,
  image: (index: number) => StoredImage | undefined,
): TiptapNode {
  return mapWhole(doc, {
    href: (href) => {
      const path = linkedPath(href);
      if (path === null) return href;
      const id = pageId(path);
      return id ? `/pages/${id}` : null;
    },
    image: (node) => {
      const index = imageIndex(node.attrs?.src);
      const file = index === null ? undefined : image(index);
      if (!file) return null;
      return {
        ...node,
        attrs: {
          ...node.attrs,
          src: file.url,
          fileId: file.id,
          width: file.width ?? node.attrs?.width ?? null,
          height: file.height ?? node.attrs?.height ?? null,
        },
      };
    },
  });
}
