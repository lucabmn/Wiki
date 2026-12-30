/**
 * Clean-up for HTML pasted from Word, Google Docs, Excel and web pages. Structure (headings, lists,
 * tables, links, bold, italic, underline, strikethrough) stays; fonts, colours, sizes, classes and
 * Office markup go. Content copied inside Octavo passes through untouched.
 */

import { dateHref, dayOfHref, personHref, personOfHref } from "@octavo/core/chips";

/** Elements removed with their content; Office namespaced tags (o:p, w:sdt) are matched by their colon. */
const DROP = new Set(["style", "script", "meta", "link", "title", "xml", "template", "colgroup", "col"]);
const isDropped = (el: Element) => {
  const tag = el.tagName.toLowerCase();
  return DROP.has(tag) || tag.includes(":");
};
/** Attributes worth keeping, per tag; everything else (style, class, ids, fonts) is removed. */
const KEEP: Record<string, string[]> = {
  a: ["href"],
  img: ["src", "alt", "width", "height"],
  td: ["colspan", "rowspan"],
  th: ["colspan", "rowspan"],
  ol: ["start"],
};

const isBold = (style: CSSStyleDeclaration) => {
  const weight = style.fontWeight;
  return weight === "bold" || weight === "bolder" || Number(weight) >= 600;
};

/** Wraps an element's children in a new tag (used to turn inline styles into semantic tags). */
function wrapChildren(el: Element, tag: string) {
  const wrapper = el.ownerDocument.createElement(tag);
  while (el.firstChild) wrapper.appendChild(el.firstChild);
  el.appendChild(wrapper);
}

function unwrap(el: Element) {
  el.replaceWith(...Array.from(el.childNodes));
}

function rename(el: Element, tag: string): Element {
  const next = el.ownerDocument.createElement(tag);
  for (const attr of Array.from(el.attributes)) next.setAttribute(attr.name, attr.value);
  while (el.firstChild) next.appendChild(el.firstChild);
  el.replaceWith(next);
  return next;
}

/** Inline formatting that Google Docs and Word express only as CSS becomes real tags. */
function semanticFromStyles(root: Element) {
  for (const el of Array.from(root.querySelectorAll<HTMLElement>("span, font, p, td, th, li, a"))) {
    const style = el.style;
    if (!style) continue;
    const decoration = `${style.textDecoration} ${style.textDecorationLine}`;
    if (el.tagName !== "TD" && el.tagName !== "TH" && isBold(style)) wrapChildren(el, "strong");
    if (style.fontStyle === "italic") wrapChildren(el, "em");
    if (decoration.includes("underline") && el.tagName !== "A") wrapChildren(el, "u");
    if (decoration.includes("line-through")) wrapChildren(el, "s");
  }
  // Google Docs wraps the whole selection in <b style="font-weight:normal">.
  for (const el of Array.from(root.querySelectorAll<HTMLElement>("b"))) {
    if (el.style.fontWeight === "normal" || el.id.startsWith("docs-internal-guid")) unwrap(el);
  }
}

type WordItem = { el: Element; level: number; ordered: boolean };

/** Word marks list paragraphs with `mso-list: l0 level2`; the bullet itself is a text run to drop. */
function wordListItem(el: Element): WordItem | null {
  const style = el.getAttribute("style") ?? "";
  const cls = el.getAttribute("class") ?? "";
  const mso = /mso-list:\s*l\d+\s+level(\d+)/i.exec(style);
  if (!mso && !/MsoListParagraph/i.test(cls)) return null;
  const level = Number(mso?.[1] ?? 1);
  let marker = "";
  const ignoredRuns = Array.from(el.querySelectorAll("span")).filter((span) =>
    /mso-list:\s*ignore/i.test(span.getAttribute("style") ?? ""),
  );
  for (const ignored of ignoredRuns) {
    if (!ignored.isConnected) continue;
    marker += ignored.textContent ?? "";
    ignored.remove();
  }
  if (!marker) {
    // Without the Ignore span the marker is the first word of the text.
    const first = el.firstChild;
    const match = first?.nodeType === 3 ? /^\s*(\S{1,4})\s+/.exec(first.textContent ?? "") : null;
    if (match && /^([·•▪o§\-–]|\d+[.)]|[a-z][.)]|[ivx]+[.)])$/i.test(match[1] ?? "")) {
      marker = match[1] ?? "";
      first!.textContent = (first!.textContent ?? "").slice(match[0].length);
    }
  }
  const ordered = /^\s*(\d+|[a-z]|[ivx]+)[.)]/i.test(marker.replace(/ /g, " "));
  return { el, level: Math.max(1, level), ordered };
}

/** Rebuilds Word's flat list paragraphs as nested <ul>/<ol>. */
function wordLists(root: Element) {
  const doc = root.ownerDocument;
  const paragraphs = Array.from(root.querySelectorAll("p"));
  let i = 0;
  while (i < paragraphs.length) {
    const first = paragraphs[i] as Element;
    const item = wordListItem(first);
    if (!item) {
      i++;
      continue;
    }
    const run: WordItem[] = [item];
    let next = first.nextElementSibling;
    i++;
    while (next && next === paragraphs[i]) {
      const more = wordListItem(next);
      if (!more) break;
      run.push(more);
      next = next.nextElementSibling;
      i++;
    }
    const top = doc.createElement(item.ordered ? "ol" : "ul");
    first.before(top);
    const stack: { list: Element; level: number }[] = [{ list: top, level: run[0]?.level ?? 1 }];
    for (const entry of run) {
      let current = stack.at(-1)!;
      while (entry.level > current.level) {
        const parentItem = current.list.lastElementChild ?? current.list.appendChild(doc.createElement("li"));
        const nested = doc.createElement(entry.ordered ? "ol" : "ul");
        parentItem.appendChild(nested);
        current = { list: nested, level: current.level + 1 };
        stack.push(current);
      }
      while (entry.level < current.level && stack.length > 1) {
        stack.pop();
        current = stack.at(-1)!;
      }
      const li = doc.createElement("li");
      const p = doc.createElement("p");
      while (entry.el.firstChild) p.appendChild(entry.el.firstChild);
      li.appendChild(p);
      current.list.appendChild(li);
      entry.el.remove();
    }
  }
}

function removeComments(root: Node) {
  const walker = root.ownerDocument!.createTreeWalker(root, 128 /* NodeFilter.SHOW_COMMENT */);
  const comments: Node[] = [];
  while (walker.nextNode()) comments.push(walker.currentNode);
  for (const c of comments) c.parentNode?.removeChild(c);
}

function stripAttributes(root: Element) {
  for (const el of Array.from(root.querySelectorAll("*"))) {
    const keep = KEEP[el.tagName.toLowerCase()] ?? [];
    for (const attr of Array.from(el.attributes)) {
      if (!keep.includes(attr.name)) el.removeAttribute(attr.name);
    }
  }
}

/** Excel and Sheets put header-like first rows in <td>; a table without a header gets one from its first row. */
function tableHeaders(root: Element) {
  for (const table of Array.from(root.querySelectorAll("table"))) {
    if (table.querySelector("th")) continue;
    const firstRow = table.querySelector("tr");
    if (!firstRow) continue;
    for (const cell of Array.from(firstRow.children)) if (cell.tagName === "TD") rename(cell, "th");
  }
}

/** True when the HTML carries readable text (not only a picture). */
export function htmlHasText(html: string): boolean {
  const doc = new DOMParser().parseFromString(html, "text/html");
  return (doc.body.textContent ?? "").trim().length > 0;
}

/** People and dates copied from the read view: back to the links they are stored as. */
function chipsAsLinks(root: Element) {
  for (const el of Array.from(root.querySelectorAll("span[data-chip]"))) {
    // Rebuilt from the id or the day: pasted HTML may carry any address.
    const raw = el.getAttribute("data-href");
    const [person, day] = [personOfHref(raw), dayOfHref(raw)];
    const href = person ? personHref(person) : day ? dateHref(day) : null;
    if (!href) continue;
    const link = root.ownerDocument.createElement("a");
    link.setAttribute("href", href);
    link.textContent = el.getAttribute("data-label") ?? el.textContent;
    el.replaceWith(link);
  }
}

export function cleanPastedHtml(html: string): string {
  // ProseMirror's own clipboard format: already clean, and its data attributes matter.
  if (html.includes("data-pm-slice")) return html;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const body = doc.body;
  removeComments(body);
  for (const el of Array.from(body.querySelectorAll("*"))) if (el.isConnected && isDropped(el)) el.remove();
  chipsAsLinks(body);
  wordLists(body);
  semanticFromStyles(body);
  tableHeaders(body);
  for (const el of Array.from(body.querySelectorAll("h4, h5, h6"))) rename(el, "h3");
  for (const el of Array.from(body.querySelectorAll("font, span"))) unwrap(el);
  stripAttributes(body);
  // Word leaves empty paragraphs (&nbsp;) between blocks.
  for (const p of Array.from(body.querySelectorAll("p"))) {
    if (!(p.textContent ?? "").replace(/ /g, " ").trim() && !p.querySelector("img, br")) p.remove();
  }
  return body.innerHTML;
}
