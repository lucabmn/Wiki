import { strToU8, type Zippable, zipSync } from "fflate";

/** Real, minimal files for the tests. */
export const PNG = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="),
  (c) => c.charCodeAt(0),
);

export const zipOf = (files: Record<string, string | Uint8Array>): Uint8Array<ArrayBuffer> => {
  const input: Zippable = {};
  for (const [path, content] of Object.entries(files))
    input[path] = typeof content === "string" ? strToU8(content) : content;
  return new Uint8Array(zipSync(input));
};

const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

const p = (text: string, style?: string, extra = "") =>
  `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ""}${extra}</w:pPr><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const bullet = (text: string, level: number) =>
  p(text, undefined, `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="1"/></w:numPr>`);
const cell = (text: string) => `<w:tc><w:tcPr/>${p(text)}</w:tc>`;

/** A Word file as Word writes it: styles by id, numbering, a table, an external link and an embedded picture. */
export function docxFile(): Uint8Array<ArrayBuffer> {
  const image = `<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:docPr id="1" name="Bild" descr="Lageplan"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:blipFill><a:blip r:embed="rId3"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
  const body = [
    p("Reisekostenrichtlinie", "Titel"),
    p("Grundsätze", "berschrift1"),
    `<w:p><w:r><w:t xml:space="preserve">Reisen werden </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>vorab</w:t></w:r><w:r><w:t xml:space="preserve"> genehmigt, siehe </w:t></w:r><w:hyperlink r:id="rId4"><w:r><w:t>Bahn</w:t></w:r></w:hyperlink><w:r><w:t>.</w:t></w:r></w:p>`,
    p("Grundsätze 1", "Verzeichnis1"),
    bullet("Bahn vor Flug", 0),
    bullet("2. Klasse", 1),
    bullet("Belege sammeln", 0),
    `<w:tbl><w:tblPr/><w:tblGrid/><w:tr>${cell("Dauer")}${cell("Pauschale")}</w:tr><w:tr>${cell("ab 8 Stunden")}${cell("14 Euro")}</w:tr></w:tbl>`,
    image,
  ].join("");
  return zipOf({
    "[Content_Types].xml": `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>`,
    "_rels/.rels": `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`,
    "word/document.xml": `${XML}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${REL}"><w:body>${body}<w:sectPr/></w:body></w:document>`,
    "word/styles.xml": `${XML}<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="Titel"><w:name w:val="Title"/></w:style><w:style w:type="paragraph" w:styleId="berschrift1"><w:name w:val="heading 1"/></w:style><w:style w:type="paragraph" w:styleId="Verzeichnis1"><w:name w:val="toc 1"/></w:style></w:styles>`,
    "word/numbering.xml": `${XML}<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`,
    "word/_rels/document.xml.rels": `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${REL}/numbering" Target="numbering.xml"/><Relationship Id="rId3" Type="${REL}/image" Target="media/image1.png"/><Relationship Id="rId4" Type="${REL}/hyperlink" Target="https://www.bahn.de/" TargetMode="External"/></Relationships>`,
    "word/media/image1.png": PNG,
  });
}

export type PdfText = { text: string; x: number; y: number; size: number; bold?: boolean };

/** A PDF with Helvetica text at the given places (`y` from the top of an A4 page). */
export function pdfFile(pages: PdfText[][]): Uint8Array<ArrayBuffer> {
  const objects: string[] = [];
  const kids = pages.map((_, i) => `${5 + i * 2} 0 R`).join(" ");
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  for (const name of ["Helvetica", "Helvetica-Bold"])
    objects.push(`<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`);
  for (const [i, texts] of pages.entries()) {
    const stream = texts
      .map(({ text, x, y, size, bold }) => {
        const escaped = text
          .replace(/[\\()]/g, "\\$&")
          .replace(/•/g, "\\225")
          .replace(/[^\0-\x7e]/g, (c) => `\\${c.charCodeAt(0).toString(8)}`);
        return `BT /${bold ? "F2" : "F1"} ${size} Tf 1 0 0 1 ${x} ${842 - y} Tm (${escaped}) Tj ET`;
      })
      .join("\n");
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`,
    );
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  let out = "%PDF-1.4\n";
  const offsets = objects.map((object, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(out, (c) => c.charCodeAt(0));
}

const line = (text: string, x: number, y: number, size = 11, bold = false): PdfText => ({
  text,
  x,
  y,
  size,
  bold,
});

/** Two pages with running head, page numbers, headings, a split word, a list and a small table. */
export const handbookPdf = () =>
  pdfFile([
    [
      line("Fernhill Robotics", 60, 40, 9),
      line("Betriebshandbuch", 60, 100, 24),
      line("Wartung", 60, 150, 16),
      line("Die Anlage wird jede Woche von einer geschulten Person gewar-", 60, 180),
      line("tet. Danach folgt ein Probelauf mit halber Last und Protokoll.", 60, 195),
      line("Neuer Absatz nach einer Pause.", 60, 225),
      line("•", 70, 250),
      line("Filter tauschen", 84, 250),
      line("•", 70, 265),
      line("Öl prüfen", 84, 265),
      line("Seite 1 von 2", 270, 810, 9),
    ],
    [
      line("Fernhill Robotics", 60, 40, 9),
      line("Intervalle", 60, 100, 16),
      line("Teil", 60, 130),
      line("Woche", 250, 130),
      line("Filter", 60, 146),
      line("4", 255, 146),
      line("Lager", 60, 162),
      line("26", 255, 162),
      line("Seite 2 von 2", 270, 810, 9),
    ],
  ]);
