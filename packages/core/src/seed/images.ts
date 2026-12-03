/**
 * Three diagrams for the demo pages, drawn as SVG and rendered to PNG at seed time,
 * then stored through the configured storage driver like any upload.
 */
import type { Database } from "@octavo/db";
import { file, page, type TiptapNode } from "@octavo/db/schema";
import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import { uploadFile } from "../files/service.ts";
import type { StorageDriver } from "../files/storage.ts";
import { excerptOf, tiptapToMarkdown } from "../markdown.ts";
import type { Principal } from "../principal.ts";

const INK = "#141513";
const MUTED = "#5d5f59";
const SUBTLE = "#8b8d86";
const LINE = "#d4d5cf";
const PAPER = "#fbfbf9";
const RAISED = "#f0f1ec";
const MARK = "#ffd84a";
const FONT = "font-family='Segoe UI, Helvetica Neue, Arial, sans-serif'";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

const text = (
  x: number,
  y: number,
  value: string,
  opts: { size?: number; weight?: number; fill?: string; anchor?: string } = {},
) =>
  `<text x="${x}" y="${y}" font-size="${opts.size ?? 22}" font-weight="${opts.weight ?? 400}" fill="${opts.fill ?? INK}" text-anchor="${opts.anchor ?? "start"}" ${FONT}>${esc(value)}</text>`;

const box = (
  x: number,
  y: number,
  w: number,
  h: number,
  opts: { fill?: string; stroke?: string; r?: number; dash?: boolean } = {},
) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${opts.r ?? 14}" fill="${opts.fill ?? PAPER}" stroke="${opts.stroke ?? LINE}" stroke-width="2"${opts.dash ? ' stroke-dasharray="8 8"' : ""}/>`;

const node = (x: number, y: number, w: number, title: string, detail: string, fill = PAPER) =>
  box(x, y, w, 92, { fill, stroke: fill === MARK ? "#e0b800" : LINE }) +
  text(x + 22, y + 40, title, { size: 24, weight: 600 }) +
  text(x + 22, y + 70, detail, { size: 18, fill: fill === MARK ? "#3d3200" : MUTED });

const arrow = (x1: number, y1: number, x2: number, y2: number, label?: string, both = false) =>
  `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${INK}" stroke-width="2" marker-end="url(#head)"${both ? ' marker-start="url(#tail)"' : ""}/>` +
  (label
    ? text((x1 + x2) / 2 + (y1 === y2 ? 0 : 12), (y1 + y2) / 2 - (y1 === y2 ? 12 : 0), label, {
        size: 17,
        fill: MUTED,
        anchor: y1 === y2 ? "middle" : "start",
      })
    : "");

const svg = (
  w: number,
  h: number,
  body: string,
) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<defs>
  <marker id="head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill="${INK}"/></marker>
  <marker id="tail" viewBox="0 0 10 10" refX="1" refY="5" markerWidth="9" markerHeight="9" orient="auto"><path d="M10 0 L0 5 L10 10 z" fill="${INK}"/></marker>
</defs>
<rect width="${w}" height="${h}" fill="${PAPER}"/>
${body}
</svg>`;

function architecture(): string {
  return svg(
    1600,
    900,
    [
      text(64, 84, "Fern-3 software, one robot and the cloud", { size: 34, weight: 600 }),
      text(64, 122, "Data flows left to right; the safety controller can stop the arm on its own.", {
        size: 20,
        fill: MUTED,
      }),
      box(64, 170, 930, 660, { fill: RAISED }),
      text(96, 216, "On the robot", { size: 20, weight: 600, fill: MUTED }),
      node(104, 250, 250, "Cameras", "2 stereo pairs, 1 hyper."),
      node(424, 250, 250, "Perception", "fruit, stems, ripeness"),
      node(704, 250, 250, "Motion planning", "arm path and cut"),
      node(704, 470, 250, "Arm and base", "6 axes, rail drive"),
      node(424, 470, 250, "Fleet agent", "telemetry, updates"),
      node(104, 690, 380, "Safety controller", "own power, cannot be overridden", MARK),
      arrow(354, 296, 418, 296),
      arrow(674, 296, 698, 296),
      arrow(829, 342, 829, 464),
      arrow(549, 342, 549, 464, "detections"),
      arrow(484, 736, 822, 736) +
        `<line x1="829" y1="736" x2="829" y2="568" stroke="${INK}" stroke-width="2" marker-end="url(#head)"/>`,
      text(600, 724, "emergency stop", { size: 17, fill: MUTED }),
      box(1080, 170, 456, 660, { dash: true }),
      text(1112, 216, "Fernhill cloud", { size: 20, weight: 600, fill: MUTED }),
      node(1120, 250, 376, "MQTT broker", "per-site topics, TLS"),
      node(1120, 410, 376, "Telemetry store", "90 days, then hourly roll-ups"),
      node(1120, 570, 376, "Grower dashboard", "rows picked, robot status"),
      node(1120, 710, 376, "Update service", "staged rollouts by site"),
      `<polyline points="549,568 549,628 1040,628 1040,296 1114,296" fill="none" stroke="${INK}" stroke-width="2" marker-start="url(#tail)" marker-end="url(#head)"/>`,
      text(1028, 618, "MQTT (ADR 012)", { size: 17, fill: MUTED, anchor: "end" }),
      `<polyline points="1496,756 1516,756 1516,296 1502,296" fill="none" stroke="${INK}" stroke-width="2" marker-end="url(#head)"/>`,
      arrow(1308, 342, 1308, 404),
      arrow(1308, 502, 1308, 564),
    ].join("\n"),
  );
}

function rota(): string {
  const weeks = ["7 Dec", "14 Dec", "21 Dec", "28 Dec", "4 Jan"];
  const squads: [string, string[]][] = [
    ["Perception", ["Ines", "Priya", "Kofi", "Ines", "Mei"]],
    ["Motion", ["Tomás", "Lena", "Sam", "Ravi", "Tomás"]],
    ["Fleet", ["Jonas", "Noor", "Elif", "Jonas", "Ada"]],
  ];
  const x0 = 64;
  const labelW = 260;
  const colW = 248;
  const rowH = 120;
  const y0 = 250;
  const current = 1;
  const parts = [
    text(64, 84, "On-call rota, December to early January", { size: 34, weight: 600 }),
    text(64, 122, "Weeks start Monday 10:00. The highlighted week is the current one.", {
      size: 20,
      fill: MUTED,
    }),
    box(x0, y0 - 70, labelW + colW * weeks.length, 70 + rowH * squads.length, { fill: PAPER }),
    `<rect x="${x0 + labelW + colW * current}" y="${y0 - 70}" width="${colW}" height="${70 + rowH * squads.length}" fill="${MARK}" opacity="0.55"/>`,
  ];
  weeks.forEach((w, i) => {
    parts.push(
      text(x0 + labelW + colW * i + 28, y0 - 26, `Week of ${w}`, {
        size: 20,
        weight: 600,
        fill: i === current ? INK : MUTED,
      }),
    );
    parts.push(
      `<line x1="${x0 + labelW + colW * i}" y1="${y0 - 70}" x2="${x0 + labelW + colW * i}" y2="${y0 + rowH * squads.length}" stroke="${LINE}" stroke-width="2"/>`,
    );
  });
  squads.forEach(([squad, people], r) => {
    const y = y0 + rowH * r;
    parts.push(
      `<line x1="${x0}" y1="${y}" x2="${x0 + labelW + colW * weeks.length}" y2="${y}" stroke="${LINE}" stroke-width="2"/>`,
    );
    parts.push(text(x0 + 28, y + 70, squad, { size: 26, weight: 600 }));
    people.forEach((person, i) => {
      const cx = x0 + labelW + colW * i + 28;
      parts.push(
        `<circle cx="${cx + 22}" cy="${y + 61}" r="22" fill="${i === current ? PAPER : RAISED}" stroke="${LINE}" stroke-width="2"/>`,
      );
      parts.push(text(cx + 22, y + 69, person.slice(0, 1), { size: 20, weight: 600, anchor: "middle" }));
      parts.push(text(cx + 58, y + 69, person, { size: 22 }));
    });
  });
  parts.push(
    text(
      64,
      y0 + rowH * squads.length + 64,
      "Swap weeks freely and update the calendar. The Fleet engineer is first responder for grower reports.",
      { size: 20, fill: MUTED },
    ),
  );
  return svg(1600, 760, parts.join("\n"));
}

function greenhouse(): string {
  const parts = [
    text(64, 84, "Greenhouse cell layout for a standard installation", { size: 34, weight: 600 }),
    text(64, 122, "One cell: 8 rows on heating rails, a dock at the path end of every second row.", {
      size: 20,
      fill: MUTED,
    }),
    box(64, 160, 1472, 680, { fill: RAISED }),
    `<rect x="64" y="160" width="190" height="680" rx="14" fill="${PAPER}" stroke="${LINE}" stroke-width="2"/>`,
    text(159, 506, "Main path", { size: 22, weight: 600, anchor: "middle", fill: MUTED }),
  ];
  for (let i = 0; i < 8; i++) {
    const y = 196 + i * 78;
    parts.push(
      `<rect x="330" y="${y}" width="1160" height="40" rx="8" fill="#dfe8df" stroke="#b9c9b9" stroke-width="2"/>`,
    );
    parts.push(
      `<line x1="330" y1="${y + 48}" x2="1490" y2="${y + 48}" stroke="${SUBTLE}" stroke-width="3"/>`,
    );
    parts.push(
      `<line x1="330" y1="${y + 56}" x2="1490" y2="${y + 56}" stroke="${SUBTLE}" stroke-width="3"/>`,
    );
    parts.push(text(1470, y + 28, `Row ${i + 1}`, { size: 18, anchor: "end", fill: MUTED }));
    const dock = i % 2 === 0;
    parts.push(box(268, y + 6, 48, 52, { r: 8, fill: dock ? PAPER : RAISED }));
    if (dock) parts.push(text(292, y + 40, "D", { size: 18, weight: 600, anchor: "middle" }));
  }
  const ry = 196 + 2 * 78;
  parts.push(
    `<rect x="760" y="${ry + 30}" width="96" height="36" rx="8" fill="${MARK}" stroke="#e0b800" stroke-width="2"/>`,
  );
  parts.push(text(808, ry + 54, "Fern", { size: 18, weight: 600, anchor: "middle" }));
  parts.push(arrow(870, ry + 48, 1000, ry + 48, "picking"));
  parts.push(
    box(268, 866, 48, 40, { r: 8 }) + text(292, 893, "D", { size: 16, weight: 600, anchor: "middle" }),
  );
  parts.push(text(330, 893, "Dock and charger", { size: 18, fill: MUTED }));
  parts.push(
    `<line x1="520" y1="882" x2="580" y2="882" stroke="${SUBTLE}" stroke-width="3"/><line x1="520" y1="890" x2="580" y2="890" stroke="${SUBTLE}" stroke-width="3"/>`,
  );
  parts.push(text(596, 893, "Heating rails", { size: 18, fill: MUTED }));
  return svg(1600, 950, parts.join("\n"));
}

type SeedImage = {
  page: string;
  author: string;
  name: string;
  alt: string;
  caption: string;
  /** Insert before this heading, or after it when `after` is the number of blocks to skip. */
  heading: string;
  after?: number;
  draw: () => string;
};

export const SEED_IMAGES: SeedImage[] = [
  {
    page: "eng-platform",
    author: "jonas",
    name: "fern-3-architecture.png",
    alt: "Diagram: cameras feed perception, which feeds motion planning and the arm; the fleet agent talks MQTT to the cloud broker, telemetry store, dashboard and update service; the safety controller can stop the arm directly.",
    caption: "Fern-3 services on the robot and in the cloud",
    heading: "Software",
    after: 2,
    draw: architecture,
  },
  {
    page: "eng-oncall",
    author: "jonas",
    name: "on-call-rota.png",
    alt: "On-call rota table: Perception, Motion and Fleet squads over five weeks from 7 December, the week of 14 December highlighted.",
    caption: "Current rota; the calendar is the source of truth",
    heading: "Handover",
    draw: rota,
  },
  {
    page: "support-onboarding",
    author: "ines",
    name: "greenhouse-cell-layout.png",
    alt: "Greenhouse cell plan: a main path on the left, eight rows on heating rails, a dock at the path end of every second row and one robot picking in row three.",
    caption: "Standard cell layout used in the site survey",
    heading: "Installation week",
    draw: greenhouse,
  },
];

function insertAt(doc: TiptapNode, image: SeedImage, imageNode: TiptapNode): TiptapNode {
  const content = [...(doc.content ?? [])];
  const index = content.findIndex(
    (n) => n.type === "heading" && (n.content ?? []).map((c) => c.text ?? "").join("") === image.heading,
  );
  const at = index < 0 ? content.length : image.after === undefined ? index : index + 1 + image.after;
  content.splice(Math.min(at, content.length), 0, imageNode);
  return { ...doc, content };
}

/** Uploads each diagram once (keyed by page and file name) and places it in its page. */
export async function seedImages(
  db: Database,
  storage: StorageDriver,
  pageIds: Map<string, string>,
  principalOf: (key: string) => Principal,
): Promise<number> {
  let added = 0;
  for (const image of SEED_IMAGES) {
    const pageId = pageIds.get(image.page);
    if (!pageId) continue;
    const [existing] = await db
      .select({ id: file.id })
      .from(file)
      .where(and(eq(file.pageId, pageId), eq(file.name, image.name)))
      .limit(1);
    if (existing) continue;
    const png = await sharp(Buffer.from(image.draw())).png({ compressionLevel: 9 }).toBuffer();
    const uploaded = await uploadFile(
      db,
      storage,
      principalOf(image.author),
      { name: image.name, bytes: new Uint8Array(png), pageId },
      { maxBytes: 25 * 1_048_576 },
    );
    const [row] = await db.select({ content: page.content }).from(page).where(eq(page.id, pageId)).limit(1);
    if (!row) continue;
    const content = insertAt(row.content, image, {
      type: "image",
      attrs: {
        src: uploaded.url,
        fileId: uploaded.id,
        alt: image.alt,
        title: image.caption,
        width: uploaded.width,
        height: uploaded.height,
        size: null,
      },
    });
    await db
      .update(page)
      .set({ content, contentMarkdown: tiptapToMarkdown(content), excerpt: excerptOf(content) })
      .where(eq(page.id, pageId));
    added++;
  }
  return added;
}
