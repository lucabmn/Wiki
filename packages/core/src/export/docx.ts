import type { TiptapNode } from "@octavo/db/schema";
import { env } from "@octavo/env";
import type * as Docx from "docx";
import { dayOfHref, personOfHref } from "../chips.ts";
import { formatBytes, highlightColor, imageAlign, imageSize, textAlign, textColor } from "../markdown.ts";

/*
 * A page as a Word document. Built from the stored document rather than from HTML, so headings, lists,
 * checklists and tables are Word's own and can be edited there. `docx` is loaded on first use.
 */

export type DocxImage = { bytes: Uint8Array; type: "png" | "jpg"; width: number; height: number };

/** Words the document adds itself, in the reader's language. */
export type DocxLabels = {
  untitled: string;
  file: string;
  callout: Record<"info" | "tip" | "warning" | "danger", string>;
};

export type DocxInput = {
  title: string;
  /** Shown under the title, e.g. "Updated 30 December 2026". */
  subtitle: string;
  doc: TiptapNode;
  /** By file id; images missing here are named by their alt text. */
  images: ReadonlyMap<string, DocxImage>;
  labels: DocxLabels;
};

type Block = Docx.Paragraph | Docx.Table;
/** Where a block stands: list depth (-1 outside lists) and left indent in twips. */
type Place = { depth: number; indent: number };

const MONO = "Consolas";
const STEP = 425;
const MARGIN = 1134;
/** The text column of an A4 page, in twips and in pixels at 96 dpi. */
const COLUMN = 11_906 - 2 * MARGIN;
const COLUMN_PX = Math.floor(COLUMN / 15);
const MAX_IMAGE_HEIGHT_PX = 800;

const INK = {
  gray: "6B6D67",
  red: "C0353A",
  orange: "C2571E",
  green: "1F7A4D",
  blue: "2368B0",
  purple: "8A45AD",
};
const MARKER = {
  yellow: "FFF0A8",
  green: "CFEBD9",
  blue: "D3E5F8",
  purple: "E8D9F2",
  red: "F9D6D6",
  gray: "E4E4E0",
};
const CALLOUT = {
  info: { line: "2573C4", fill: "EEF4FB" },
  tip: { line: "1F8A55", fill: "EDF6F1" },
  warning: { line: "C98F00", fill: "FDF7E3" },
  danger: { line: "D13438", fill: "FCEFEF" },
};
const LINE = "D9DAD6";
const HEAD_FILL = "F1F1EE";

const str = (value: unknown) => (typeof value === "string" ? value : "");
/** Characters XML cannot carry would make Word refuse the file. */
const clean = (value: string) =>
  // oxlint-disable-next-line no-control-regex
  value.toWellFormed().replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "");

/** An address Word can open from anywhere: pages and files of this wiki get its full address. */
function absoluteHref(href: string): string | null {
  const value = href.trim();
  if (value.startsWith("/") && !value.startsWith("//")) return env.APP_URL.replace(/\/+$/, "") + value;
  return /^(https?:\/\/|mailto:)/i.test(value) && URL.canParse(value) ? value : null;
}

class Writer {
  private readonly d: typeof Docx;
  private readonly input: DocxInput;
  /** One numbering per ordered list, so each counts from its own start. */
  readonly numbering: { reference: string; levels: Docx.ILevelsOptions[] }[] = [];

  constructor(d: typeof Docx, input: DocxInput) {
    this.d = d;
    this.input = input;
  }

  blocks(nodes: TiptapNode[] = [], place: Place = { depth: -1, indent: 0 }): Block[] {
    return nodes.flatMap((node) => this.block(node, place));
  }

  private paragraph(node: TiptapNode, place: Place, options: Docx.IParagraphOptions = {}) {
    const align = textAlign(node.attrs?.textAlign);
    return new this.d.Paragraph({
      children: this.inline(node.content),
      ...(place.indent ? { indent: { left: place.indent } } : {}),
      ...(align ? { alignment: align === "justify" ? "both" : align } : {}),
      ...options,
    });
  }

  private block(node: TiptapNode, place: Place): Block[] {
    const { d } = this;
    switch (node.type) {
      case "paragraph":
        return [this.paragraph(node, place)];
      case "heading": {
        const level = Math.min(3, Math.max(1, Number(node.attrs?.level) || 1));
        const heading = [d.HeadingLevel.HEADING_1, d.HeadingLevel.HEADING_2, d.HeadingLevel.HEADING_3][
          level - 1
        ];
        return [this.paragraph(node, place, heading ? { heading } : {})];
      }
      case "bulletList":
        return this.list(node, place, "bullets");
      case "orderedList":
        return this.list(node, place, this.ordered(Number(node.attrs?.start ?? 1)));
      case "taskList":
        return this.list(node, place, null);
      case "blockquote":
        return this.box(this.blocks(node.content), place, { line: "B9BBB4" });
      case "callout": {
        const kind = (
          Object.hasOwn(CALLOUT, str(node.attrs?.kind)) ? node.attrs?.kind : "info"
        ) as keyof typeof CALLOUT;
        const label = new d.Paragraph({
          keepNext: true,
          children: [
            new d.TextRun({ text: this.input.labels.callout[kind], bold: true, color: CALLOUT[kind].line }),
          ],
        });
        return this.box([label, ...this.blocks(node.content)], place, CALLOUT[kind]);
      }
      case "codeBlock": {
        const lines = (node.content ?? [])
          .map((child) => child.text ?? "")
          .join("")
          .replace(/\t/g, "  ")
          .split("\n");
        return [
          new d.Paragraph({
            style: "Code",
            ...(place.indent ? { indent: { left: place.indent } } : {}),
            children: lines.map(
              (line, i) => new d.TextRun({ text: clean(line), ...(i ? { break: 1 } : {}) }),
            ),
          }),
        ];
      }
      case "horizontalRule":
        return [new d.Paragraph({ border: { bottom: { style: "single", size: 6, color: LINE, space: 1 } } })];
      case "image":
        return this.image(node, place);
      case "attachment": {
        const name = clean(str(node.attrs?.name)) || this.input.labels.file;
        const size = node.attrs?.size;
        const href = absoluteHref(`/api/files/${encodeURIComponent(str(node.attrs?.fileId))}?download`);
        return [
          new d.Paragraph({
            ...(place.indent ? { indent: { left: place.indent } } : {}),
            children: [
              ...(href ? [this.link(href, [new d.TextRun({ text: name, style: "Hyperlink" })])] : []),
              ...(typeof size === "number"
                ? [new d.TextRun({ text: ` (${formatBytes(size)})`, color: INK.gray })]
                : []),
            ],
          }),
        ];
      }
      case "details": {
        const summary = node.content?.find((child) => child.type === "detailsSummary");
        const body = node.content?.find((child) => child.type === "detailsContent");
        return [
          new d.Paragraph({
            keepNext: true,
            ...(place.indent ? { indent: { left: place.indent } } : {}),
            children: this.inline(summary?.content, { bold: true }),
          }),
          ...this.blocks(body?.content, { ...place, indent: place.indent + STEP }),
        ];
      }
      case "table":
        return this.table(node, place);
      default:
        return node.content ? this.blocks(node.content, place) : [];
    }
  }

  private ordered(start: number): string {
    const reference = `ordered-${this.numbering.length + 1}`;
    const formats = ["decimal", "lowerLetter", "lowerRoman"] as const;
    this.numbering.push({
      reference,
      levels: Array.from({ length: 9 }, (_, level) => ({
        level,
        format: formats[level % 3] ?? "decimal",
        text: `%${level + 1}.`,
        start: Number.isInteger(start) && start >= 0 ? start : 1,
        style: { paragraph: { indent: { left: STEP * (level + 1), hanging: STEP } } },
      })),
    });
    return reference;
  }

  /** `reference`: the numbering of the list; null for a checklist, whose items carry a checkbox instead. */
  private list(node: TiptapNode, place: Place, reference: string | null): Block[] {
    const { d } = this;
    const depth = place.depth + 1;
    // Lists inside other blocks start at that block's indent.
    const indent = place.indent + STEP;
    const layout = { indent: { left: indent, hanging: STEP }, spacing: { after: 60 } };
    return (node.content ?? []).flatMap((item) => {
      const [first, ...rest] = item.content ?? [];
      const lead = first?.type === "paragraph" ? first : undefined;
      const others = lead ? rest : (item.content ?? []);
      const head = reference
        ? this.paragraph(lead ?? { type: "paragraph" }, place, {
            numbering: { reference, level: Math.min(depth, 8) },
            ...layout,
          })
        : this.paragraph(lead ?? { type: "paragraph" }, place, {
            ...layout,
            children: [
              new d.CheckBox({
                checked: item.attrs?.checked === true,
                checkedState: { value: "2612", font: "MS Gothic" },
                uncheckedState: { value: "2610", font: "MS Gothic" },
              }),
              new d.TextRun("\t"),
              ...this.inline(lead?.content),
            ],
          });
      return [head, ...this.blocks(others, { depth, indent })];
    });
  }

  /** A one-cell table with a line on the left: it can hold any blocks, unlike a bordered paragraph. */
  private box(children: Block[], place: Place, look: { line: string; fill?: string }): Block[] {
    const { d } = this;
    const none = { style: "none" as const, size: 0, color: "auto" };
    const width = COLUMN - place.indent;
    return [
      new d.Table({
        width: { size: width, type: "dxa" },
        columnWidths: [width],
        ...(place.indent ? { indent: { size: place.indent, type: "dxa" } } : {}),
        borders: {
          top: none,
          bottom: none,
          right: none,
          left: none,
          insideHorizontal: none,
          insideVertical: none,
        },
        rows: [
          new d.TableRow({
            children: [
              new d.TableCell({
                width: { size: width, type: "dxa" },
                borders: {
                  top: none,
                  bottom: none,
                  right: none,
                  left: { style: "single", size: 24, color: look.line },
                },
                ...(look.fill ? { shading: { type: "clear", fill: look.fill, color: "auto" } } : {}),
                margins: { top: 100, bottom: 40, left: 200, right: 160 },
                children: children.length ? children : [new d.Paragraph("")],
              }),
            ],
          }),
        ],
      }),
      this.gap(),
    ];
  }

  /** Word joins tables that touch, and wants a paragraph at the end of every cell. */
  private gap() {
    return new this.d.Paragraph({ spacing: { before: 0, after: 0, line: 160, lineRule: "exact" } });
  }

  private table(node: TiptapNode, place: Place): Block[] {
    const { d } = this;
    const rows = (node.content ?? []).filter((row) => row.content?.length);
    if (!rows.length) return [];
    const span = (cell: TiptapNode, name: string) => Math.max(1, Math.floor(Number(cell.attrs?.[name]) || 1));
    const stored = (rows[0]?.content ?? []).flatMap((cell) => {
      const widths = Array.isArray(cell.attrs?.colwidth) ? (cell.attrs.colwidth as unknown[]) : [];
      return Array.from({ length: span(cell, "colspan") }, (_, i) => Number(widths[i]) || 0);
    });
    // Columns without a stored width share the average of the others.
    const known = stored.filter((w) => w > 0);
    const average = known.length ? known.reduce((sum, w) => sum + w, 0) / known.length : 1;
    const weights = stored.map((w) => w || average);
    const total = weights.reduce((sum, w) => sum + w, 0);
    const width = COLUMN - place.indent;
    const columns = weights.map((w) => Math.floor((w / total) * width));
    const edge = { style: "single" as const, size: 4, color: LINE };
    return [
      new d.Table({
        width: { size: width, type: "dxa" },
        columnWidths: columns,
        ...(place.indent ? { indent: { size: place.indent, type: "dxa" } } : {}),
        borders: {
          top: edge,
          bottom: edge,
          left: edge,
          right: edge,
          insideHorizontal: edge,
          insideVertical: edge,
        },
        rows: rows.map(
          (row, index) =>
            new d.TableRow({
              cantSplit: true,
              tableHeader: index === 0 && (row.content ?? []).every((cell) => cell.type === "tableHeader"),
              children: (row.content ?? []).map((cell) => {
                const head = cell.type === "tableHeader";
                const children = (cell.content ?? []).flatMap((child) =>
                  child.type === "paragraph"
                    ? [
                        this.paragraph(
                          child,
                          { depth: -1, indent: 0 },
                          {
                            spacing: { after: 0 },
                            ...(head ? { children: this.inline(child.content, { bold: true }) } : {}),
                          },
                        ),
                      ]
                    : this.block(child, { depth: -1, indent: 0 }),
                );
                return new d.TableCell({
                  ...(span(cell, "colspan") > 1 ? { columnSpan: span(cell, "colspan") } : {}),
                  ...(span(cell, "rowspan") > 1 ? { rowSpan: span(cell, "rowspan") } : {}),
                  ...(head ? { shading: { type: "clear", fill: HEAD_FILL, color: "auto" } } : {}),
                  margins: { top: 70, bottom: 70, left: 110, right: 110 },
                  children: children.length ? children : [new d.Paragraph("")],
                });
              }),
            }),
        ),
      }),
      this.gap(),
    ];
  }

  private image(node: TiptapNode, place: Place): Block[] {
    const { d } = this;
    const alt = clean(str(node.attrs?.alt));
    const caption = clean(str(node.attrs?.title));
    const image = this.input.images.get(str(node.attrs?.fileId));
    const size = imageSize(node.attrs?.size);
    const align = (size ? imageAlign(node.attrs?.align) : null) ?? "center";
    const alignment = {
      alignment: align as "left" | "center" | "right",
      ...(place.indent ? { indent: { left: place.indent } } : {}),
    };
    const blocks: Block[] = [];
    if (image) {
      const room = COLUMN_PX - Math.round(place.indent / 15);
      const wanted = size ? (room * size) / 100 : Math.min(image.width, room);
      const scale = Math.min(wanted / image.width, MAX_IMAGE_HEIGHT_PX / image.height);
      blocks.push(
        new d.Paragraph({
          ...alignment,
          keepNext: Boolean(caption),
          children: [
            new d.ImageRun({
              type: image.type,
              data: image.bytes,
              transformation: {
                width: Math.max(1, Math.round(image.width * scale)),
                height: Math.max(1, Math.round(image.height * scale)),
              },
              altText: { name: alt || caption || "image", description: alt, title: caption },
            }),
          ],
        }),
      );
    } else if (alt || !caption) {
      const words = alt || this.input.labels.file;
      blocks.push(
        new d.Paragraph({ ...alignment, children: [new d.TextRun({ text: `[${words}]`, color: INK.gray })] }),
      );
    }
    if (caption)
      blocks.push(
        new d.Paragraph({
          ...alignment,
          children: [new d.TextRun({ text: caption, color: INK.gray, size: 19 })],
        }),
      );
    return blocks;
  }

  private link(href: string, children: Docx.TextRun[]) {
    return new this.d.ExternalHyperlink({ link: href, children });
  }

  private inline(nodes: TiptapNode[] = [], base: Docx.IRunOptions = {}): Docx.ParagraphChild[] {
    const { d } = this;
    return nodes.flatMap((node): Docx.ParagraphChild[] => {
      if (node.type === "hardBreak") return [new d.TextRun({ break: 1 })];
      if (node.type !== "text" || !node.text) return this.inline(node.content, base);
      const marks = new Map((node.marks ?? []).map((mark) => [mark.type, mark.attrs]));
      const color = marks.has("textColor") ? textColor(marks.get("textColor")?.color) : null;
      const code = marks.has("code");
      const fill = marks.has("highlight")
        ? MARKER[highlightColor(marks.get("highlight")?.color) ?? "yellow"]
        : code
          ? HEAD_FILL
          : null;
      const raw = str(marks.get("link")?.href);
      // People and dates are words in a document; their addresses mean something only inside the wiki.
      const href = personOfHref(raw) || dayOfHref(raw) ? null : absoluteHref(raw);
      const run = new d.TextRun({
        ...base,
        text: clean(node.text),
        ...(marks.has("bold") ? { bold: true } : {}),
        ...(marks.has("italic") ? { italics: true } : {}),
        ...(marks.has("strike") ? { strike: true } : {}),
        ...(marks.has("underline") ? { underline: {} } : {}),
        ...(color ? { color: INK[color] } : {}),
        ...(fill ? { shading: { type: "clear", fill, color: "auto" } } : {}),
        ...(code ? { font: MONO } : {}),
        ...(href ? { style: "Hyperlink" } : {}),
      });
      return href ? [this.link(href, [run])] : [run];
    });
  }
}

/** The bytes of a `.docx` file. */
export async function writeDocx(input: DocxInput): Promise<Uint8Array<ArrayBuffer>> {
  const d = await import("docx");
  const writer = new Writer(d, input);
  const title = clean(input.title).trim() || input.labels.untitled;
  const body = writer.blocks(input.doc.content);
  const heading = (size: number, before: number) => ({
    run: { size, bold: true, color: "141513", font: "Calibri" },
    paragraph: { spacing: { before, after: 100 }, keepNext: true },
  });
  const file = new d.Document({
    title,
    creator: "Octavo",
    styles: {
      default: {
        document: { run: { font: "Calibri", size: 22 }, paragraph: { spacing: { after: 140, line: 276 } } },
        title: {
          run: { size: 48, bold: true, color: "141513", font: "Calibri" },
          paragraph: { spacing: { after: 60 } },
        },
        heading1: heading(32, 360),
        heading2: heading(27, 300),
        heading3: heading(23, 240),
      },
      paragraphStyles: [
        {
          id: "Code",
          name: "Code",
          basedOn: "Normal",
          quickFormat: true,
          run: { font: MONO, size: 18 },
          paragraph: {
            spacing: { before: 60, after: 180, line: 252 },
            alignment: "left",
            shading: { type: "clear", fill: HEAD_FILL, color: "auto" },
          } as Docx.IParagraphStyleOptions["paragraph"],
        },
      ],
    },
    numbering: {
      config: [
        {
          reference: "bullets",
          levels: Array.from({ length: 9 }, (_, level) => ({
            level,
            format: "bullet" as const,
            text: ["•", "◦", "▪"][level % 3] ?? "•",
            style: { paragraph: { indent: { left: STEP * (level + 1), hanging: STEP } } },
          })),
        },
        ...writer.numbering,
      ],
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: 11_906, height: 16_838 },
            margin: { top: MARGIN, right: MARGIN, bottom: MARGIN, left: MARGIN },
          },
        },
        children: [
          new d.Paragraph({ heading: d.HeadingLevel.TITLE, children: [new d.TextRun(title)] }),
          new d.Paragraph({
            spacing: { after: 320 },
            children: [new d.TextRun({ text: clean(input.subtitle), color: INK.gray, size: 19 })],
          }),
          ...body,
        ],
      },
    ],
  });
  return new Uint8Array(await d.Packer.toArrayBuffer(file));
}
