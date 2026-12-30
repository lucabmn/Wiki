import { type DocTask, tasksOf } from "@octavo/core/chips";
import { m } from "@octavo/i18n/messages";
import {
  highlightColor,
  imageAlign,
  imageSize,
  type OutlineItem,
  outlineOf,
  textAlign,
  textColor,
  type TiptapNode,
} from "@octavo/core/markdown";
import { Link } from "@tanstack/react-router";
import { type CSSProperties, createElement, Fragment, type ReactNode, useMemo, useState } from "react";
import { AttachmentCard } from "#/features/editor/attachment-card.tsx";
import { CALLOUT_KINDS, calloutKind } from "#/features/editor/callout-kinds.ts";
import { pageLinkId, safeHref } from "#/features/editor/links.ts";
import { languageId, lowlight } from "#/features/editor/lowlight.ts";
import type { PageTicks } from "#/features/tasks/use-page-ticks.ts";
import { chipFor } from "./chip.tsx";
import { CopyCodeButton } from "./copy-code-button.tsx";
import { Lightbox, type LightboxImage } from "./lightbox.tsx";
import "./content.css";

type Mark = NonNullable<TiptapNode["marks"]>[number];
type Hast = {
  type: string;
  value?: string;
  tagName?: string;
  properties?: { className?: string[] };
  children?: Hast[];
};

const str = (value: unknown) => (typeof value === "string" ? value : "");
/** Inline style for a paragraph or heading with a non-default alignment. */
const alignStyle = (node: TiptapNode): CSSProperties | undefined => {
  const align = textAlign(node.attrs?.textAlign);
  return align ? { textAlign: align } : undefined;
};

/** Column widths stored by the editor (in px), first row decides; null where a column has none. */
function columnWidths(table: TiptapNode): (number | null)[] {
  const first = table.content?.[0]?.content ?? [];
  return first.flatMap((cell) => {
    const span = Number(cell.attrs?.colspan ?? 1) || 1;
    const widths = Array.isArray(cell.attrs?.colwidth) ? (cell.attrs.colwidth as unknown[]) : [];
    return Array.from({ length: span }, (_, i) => {
      const w = widths[i];
      return typeof w === "number" && w > 0 ? w : null;
    });
  });
}
const num = (value: unknown) => (typeof value === "number" && value > 0 ? value : undefined);

function wrapMark(mark: Mark, child: ReactNode, key: number): ReactNode {
  switch (mark.type) {
    case "bold":
      return <strong key={key}>{child}</strong>;
    case "italic":
      return <em key={key}>{child}</em>;
    case "strike":
      return <s key={key}>{child}</s>;
    case "underline":
      return <u key={key}>{child}</u>;
    case "textColor": {
      const color = textColor(mark.attrs?.color);
      return color ? (
        <span key={key} data-color={color}>
          {child}
        </span>
      ) : (
        child
      );
    }
    case "code":
      return <code key={key}>{child}</code>;
    case "highlight":
      return (
        <mark key={key} data-color={highlightColor(mark.attrs?.color) ?? undefined}>
          {child}
        </mark>
      );
    case "link": {
      const href = safeHref(str(mark.attrs?.href));
      if (!href) return child;
      const pageId = pageLinkId(href);
      if (pageId) {
        return (
          <Link key={key} to="/pages/$pageId" params={{ pageId }}>
            {child}
          </Link>
        );
      }
      const external = /^https?:/.test(href);
      return (
        <a
          key={key}
          href={href}
          {...(external ? { target: "_blank", rel: "noopener noreferrer nofollow" } : {})}
        >
          {child}
        </a>
      );
    }
    default:
      return child;
  }
}

function hastToReact(nodes: Hast[] = []): ReactNode[] {
  return nodes.map((n, i) =>
    n.type === "text" ? (
      n.value
    ) : n.type === "element" ? (
      <span key={i} className={n.properties?.className?.join(" ")}>
        {hastToReact(n.children)}
      </span>
    ) : null,
  );
}

function CodeBlock({ node }: { node: TiptapNode }) {
  const code = (node.content ?? []).map((t) => t.text ?? "").join("");
  const language = languageId(str(node.attrs?.language));
  const tree = language && lowlight.registered(language) ? lowlight.highlight(language, code) : null;
  return (
    <div className="code-block">
      <pre data-language={language || undefined}>
        <code className={language ? `hljs language-${language}` : undefined}>
          {tree ? hastToReact(tree.children as Hast[]) : code}
        </code>
      </pre>
      <CopyCodeButton code={code} />
    </div>
  );
}

type Options = {
  anchors: boolean;
  share?: string;
  openImage: (img: { src: string; alt: string; caption: string }) => void;
  /** Given where checklist items can be ticked. */
  ticks?: PageTicks;
};

/** colSpan / rowSpan for merged cells (pasted tables can have them). */
function cellSpan(node: TiptapNode): { colSpan?: number; rowSpan?: number } {
  const col = Number(node.attrs?.colspan ?? 1);
  const row = Number(node.attrs?.rowspan ?? 1);
  return { ...(col > 1 ? { colSpan: col } : {}), ...(row > 1 ? { rowSpan: row } : {}) };
}

class Renderer {
  private headingIndex = 0;
  private taskIndex = 0;
  private inFirstRow = true;
  private readonly outline: OutlineItem[];
  private readonly tasks: DocTask[];
  private readonly options: Options;
  constructor(outline: OutlineItem[], tasks: DocTask[], options: Options) {
    this.outline = outline;
    this.tasks = tasks;
    this.options = options;
  }

  children(node: TiptapNode): ReactNode {
    return (node.content ?? []).map((child, i) => <Fragment key={i}>{this.node(child)}</Fragment>);
  }

  node(node: TiptapNode): ReactNode {
    switch (node.type) {
      case "text": {
        const text = node.text ?? "";
        const chip = chipFor(str(node.marks?.find((mark) => mark.type === "link")?.attrs?.href), text);
        const marks = (node.marks ?? []).filter((mark) => !chip || mark.type !== "link");
        return marks.reduceRight<ReactNode>((acc, mark, i) => wrapMark(mark, acc, i), chip ?? text);
      }
      case "hardBreak":
        return <br />;
      case "paragraph":
        return <p style={alignStyle(node)}>{this.children(node)}</p>;
      case "heading": {
        const item = this.outline[this.headingIndex++];
        const level = Math.min(3, Math.max(1, Number(node.attrs?.level ?? 1)));
        const anchor =
          this.options.anchors && item ? (
            <a
              href={`#${item.id}`}
              className="heading-anchor"
              aria-label={m.page_content_heading_link_aria({ heading: item.text })}
            >
              #
            </a>
          ) : null;
        return createElement(
          `h${level}`,
          { id: this.options.anchors ? item?.id : undefined, style: alignStyle(node) },
          this.children(node),
          anchor,
        );
      }
      case "bulletList":
        return <ul>{this.children(node)}</ul>;
      case "orderedList": {
        const start = Number(node.attrs?.start ?? 1);
        return <ol start={start === 1 ? undefined : start}>{this.children(node)}</ol>;
      }
      case "listItem":
        return <li>{this.children(node)}</li>;
      case "taskList":
        return <ul data-type="taskList">{this.children(node)}</ul>;
      case "taskItem": {
        const checked = node.attrs?.checked === true;
        // Counted before the children, in the order of `tasksOf`.
        const task = this.tasks[this.taskIndex++];
        const { ticks } = this.options;
        if (ticks && task && ticks.mayTick(task)) {
          return (
            <li data-checked={checked}>
              <label className="task-tick">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => ticks.onTick(task, !checked)}
                  aria-label={m.tasks_tick({ task: task.text || m.tasks_untitled() })}
                />
              </label>
              <div>{this.children(node)}</div>
            </li>
          );
        }
        return (
          <li data-checked={checked}>
            <label>
              <input
                type="checkbox"
                checked={checked}
                readOnly
                disabled
                aria-label={checked ? m.page_content_task_done() : m.page_content_task_not_done()}
              />
            </label>
            <div>{this.children(node)}</div>
          </li>
        );
      }
      case "blockquote":
        return <blockquote>{this.children(node)}</blockquote>;
      case "callout": {
        const kind = calloutKind(node.attrs?.kind);
        return (
          <aside data-callout={kind} aria-label={CALLOUT_KINDS[kind].label()}>
            <span data-callout-icon>
              {createElement(CALLOUT_KINDS[kind].icon, { size: 18, weight: "fill" })}
            </span>
            <div data-callout-body>{this.children(node)}</div>
          </aside>
        );
      }
      case "codeBlock":
        return <CodeBlock node={node} />;
      case "horizontalRule":
        return <hr />;
      case "image": {
        const a = node.attrs ?? {};
        const query = this.options.share ? `?share=${this.options.share}` : "";
        const src = a.fileId ? `/api/files/${str(a.fileId)}${query}` : safeHref(str(a.src));
        if (!src) return null;
        const size = imageSize(a.size);
        const align = size ? imageAlign(a.align) : null;
        const alt = str(a.alt);
        const caption = str(a.title);
        return (
          <figure
            data-image=""
            data-align={align ?? undefined}
            style={size ? { width: `${size}%` } : undefined}
          >
            <button
              type="button"
              className="image-zoom"
              aria-label={alt ? m.page_content_image_enlarge_named({ alt }) : m.page_content_image_enlarge()}
              onClick={() => this.options.openImage({ src, alt, caption })}
            >
              <img
                src={src}
                alt={alt}
                width={num(a.width)}
                height={num(a.height)}
                loading="lazy"
                decoding="async"
              />
            </button>
            {caption ? <figcaption>{caption}</figcaption> : null}
          </figure>
        );
      }
      case "attachment": {
        const a = node.attrs ?? {};
        const fileId = str(a.fileId);
        if (!fileId) return null;
        return (
          <AttachmentCard
            name={str(a.name) || m.page_content_file_fallback()}
            size={typeof a.size === "number" ? a.size : null}
            fileId={fileId}
            share={this.options.share}
          />
        );
      }
      case "details": {
        const summary = node.content?.find((c) => c.type === "detailsSummary");
        const body = node.content?.find((c) => c.type === "detailsContent");
        return (
          <details className="section-block">
            <summary>{summary ? this.children(summary) : null}</summary>
            <div className="section-body">{body ? this.children(body) : null}</div>
          </details>
        );
      }
      case "table": {
        const widths = columnWidths(node);
        const fixed = widths.length > 0 && widths.every((w) => w !== null);
        const total = widths.reduce<number>((sum, w) => sum + (w ?? 0), 0);
        return (
          <div className="table-wrap">
            <table
              className={fixed ? "has-widths" : undefined}
              style={total ? (fixed ? { width: total } : { minWidth: total }) : undefined}
            >
              {total ? (
                <colgroup>
                  {widths.map((w, i) => (
                    <col key={i} style={w ? { width: w } : undefined} />
                  ))}
                </colgroup>
              ) : null}
              <tbody>
                {(node.content ?? []).map((row, i) => {
                  this.inFirstRow = i === 0;
                  return <tr key={i}>{this.children(row)}</tr>;
                })}
              </tbody>
            </table>
          </div>
        );
      }
      case "tableHeader": {
        const span = cellSpan(node);
        // A header cell outside the first row heads its row (a header column).
        return (
          <th scope={this.inFirstRow ? "col" : "row"} {...span}>
            {this.children(node)}
          </th>
        );
      }
      case "tableCell":
        return <td {...cellSpan(node)}>{this.children(node)}</td>;
      default:
        return node.content ? this.children(node) : null;
    }
  }
}

/**
 * Read-only rendering of a Tiptap document without loading the editor. Heading ids match `outlineOf`;
 * pass `anchors={false}` for secondary renderings (version previews) so ids stay unique on the page.
 * `share` is the token of a public link: files are then opened through it. `ticks` lets the reader tick
 * checklist items.
 */
export function ContentView({
  doc,
  anchors = true,
  share,
  ticks,
}: {
  doc: TiptapNode;
  anchors?: boolean;
  share?: string;
  ticks?: PageTicks;
}) {
  const [image, setImage] = useState<LightboxImage | null>(null);
  const body = useMemo(
    () =>
      new Renderer(outlineOf(doc), tasksOf(doc), {
        anchors,
        share,
        openImage: setImage,
        ticks,
      }).children(doc),
    [doc, anchors, share, ticks],
  );
  return (
    <div className="prose-octavo">
      {body}
      <Lightbox image={image} onClose={() => setImage(null)} />
    </div>
  );
}
