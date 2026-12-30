import type { TiptapNode } from "@octavo/core/markdown";
import { generateJSON } from "@tiptap/core";
import { pageExtensions } from "#/features/editor/extensions.ts";
import { cleanPastedHtml } from "#/features/editor/paste.ts";
import { ImageBag, importHref, sanitizeDoc, takeTitle } from "./doc.ts";
import type { ParsedDoc } from "./types.ts";

const REMOVE =
  "script, style, noscript, template, iframe, object, embed, svg, canvas, nav, footer, button, select, textarea, audio, video, dialog, [hidden]";
/** Private-use characters that carry a checkbox through the clean-up, which removes attributes. */
const OPEN = "\uE000";
const DONE = "\uE001";

const collapse = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();

/** The content of a page without the frame an export tool or a website puts around it. */
function contentRoot(doc: Document): { root: Element; title: string | null } {
  const confluence = doc.querySelector("#main-content");
  if (confluence) {
    const heading = collapse(doc.querySelector("#title-text, #title-heading")?.textContent);
    // Confluence writes "Space name : Page title".
    return { root: confluence, title: heading.replace(/^.*? : /, "") || null };
  }
  const notion = doc.querySelector(".page-body");
  if (notion) {
    const properties = doc.querySelector("table.properties");
    if (properties && !notion.contains(properties)) notion.prepend(properties);
    return { root: notion, title: collapse(doc.querySelector(".page-title")?.textContent) || null };
  }
  const main = doc.querySelectorAll("main, article");
  return { root: main.length === 1 && main[0] ? main[0] : doc.body, title: null };
}

function markTasks(root: Element) {
  const start = (item: Element, done: boolean) =>
    item.prepend(item.ownerDocument.createTextNode(done ? DONE : OPEN));
  for (const box of root.querySelectorAll("input[type=checkbox], li > .checkbox")) {
    const item = box.closest("li");
    const done = box.hasAttribute("checked") || box.classList.contains("checkbox-on");
    box.remove();
    if (item) start(item, done);
  }
  for (const item of root.querySelectorAll("ul.inline-task-list > li"))
    start(item, item.classList.contains("checked"));
  for (const input of root.querySelectorAll("input")) input.remove();
}

/** Lists whose items all begin with a checkbox mark become task lists. */
function taskLists(node: TiptapNode): TiptapNode {
  if (!node.content) return node.text ? { ...node, text: node.text.replace(/[\uE000\uE001]/g, "") } : node;
  const mark = (item: TiptapNode) => item.content?.[0]?.content?.[0]?.text?.[0];
  const isTasks =
    node.type === "bulletList" && node.content.every((item) => mark(item) === OPEN || mark(item) === DONE);
  const content = node.content
    .map((child) => {
      const next = taskLists(child);
      return isTasks ? { ...next, type: "taskItem", attrs: { checked: mark(child) === DONE } } : next;
    })
    .filter((child) => child.type !== "text" || child.text);
  return { ...node, content, ...(isTasks ? { type: "taskList", attrs: {} } : {}) };
}

/**
 * Converts an HTML document with the editor's own clean-up and schema. It is only ever parsed into an inert
 * document, never inserted into the page. `ownImages`: image sources are already our placeholders (Word).
 */
export function parseHtml(
  html: string,
  path: string,
  bag = new ImageBag(),
  { ownImages = false }: { ownImages?: boolean } = {},
): ParsedDoc {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const { root, title } = contentRoot(parsed);
  for (const el of [...root.querySelectorAll(REMOVE)]) el.remove();
  markTasks(root);
  for (const img of [...root.querySelectorAll("img")]) {
    if (img.matches(".emoticon, .icon, .bookmark-icon")) {
      img.replaceWith(img.getAttribute("data-emoji-fallback") ?? "");
      continue;
    }
    const src = img.getAttribute("src") ?? "";
    const placeholder = ownImages ? src : bag.source(src, path);
    if (placeholder) img.setAttribute("src", placeholder);
    else {
      bag.dropped++;
      img.remove();
    }
  }
  for (const link of [...root.querySelectorAll("a")]) {
    const raw = link.getAttribute("href") ?? "";
    const href = importHref(raw, path);
    // The arrow that leads from a Word footnote back to the text has no target here.
    if (/^#(foot|end)note-ref/.test(raw)) link.remove();
    // Linked pictures: the image block cannot carry a link.
    else if (href && !link.querySelector("img")) link.setAttribute("href", href);
    else link.replaceWith(...link.childNodes);
  }
  // This attribute makes the clean-up trust its input (content copied inside the editor).
  const cleaned = cleanPastedHtml(root.innerHTML.replaceAll("data-pm-slice", "data-foreign"));
  const doc = sanitizeDoc(taskLists(generateJSON(cleaned, pageExtensions("")) as TiptapNode));
  const taken = takeTitle(doc);
  // Exports may repeat the title as the first heading; any other heading belongs to the text.
  const useTaken = !title || taken.title === title;
  return {
    title: title?.slice(0, 200) ?? taken.title,
    content: useTaken ? taken.content : doc,
    images: bag.images,
    droppedImages: bag.dropped,
  };
}

/** Where a page of a Confluence export sits: its last breadcrumb; undefined for any other HTML. */
export function confluenceParent(html: string, path: string): string | null | undefined {
  if (!html.includes('id="breadcrumbs"')) return undefined;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const last = [...doc.querySelectorAll("#breadcrumbs a[href]")].at(-1)?.getAttribute("href");
  // The first breadcrumb is the space itself (index.html).
  if (!last || /(^|\/)index\.html$/i.test(last)) return null;
  const dir = path.split("/").slice(0, -1).join("/");
  return `${dir}/${last}`;
}
