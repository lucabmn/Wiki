// @vitest-environment happy-dom
import { tiptapToMarkdown } from "@octavo/core/markdown";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { parsePdf } from "./parse-pdf.ts";
import { joinLines } from "./pdf-layout.ts";
import { handbookPdf, pdfFile } from "./test-files.ts";

beforeAll(async () => {
  // Node has no web workers; pdf.js then runs the worker code found here in the same thread.
  // @ts-expect-error The worker file has no type declarations.
  Object.assign(globalThis, { pdfjsWorker: await import("pdfjs-dist/legacy/build/pdf.worker.mjs") });
});

describe("parsePdf", () => {
  it("rebuilds headings, paragraphs, lists and tables without running heads", async () => {
    const doc = await parsePdf(handbookPdf());
    expect(doc.title).toBe("Betriebshandbuch");
    expect(tiptapToMarkdown(doc.content)).toBe(
      [
        "## Wartung",
        "Die Anlage wird jede Woche von einer geschulten Person gewartet. Danach folgt ein Probelauf mit halber Last und Protokoll.",
        "Neuer Absatz nach einer Pause.",
        "- Filter tauschen\n- Öl prüfen",
        "## Intervalle",
        "| Teil | Woche |\n| --- | --- |\n| Filter | 4 |\n| Lager | 26 |\n",
      ].join("\n\n"),
    );
  });

  it("does not take the first of several equal headings for the title", async () => {
    const at = (text: string, y: number, size = 11) => ({ text, x: 60, y, size });
    const doc = await parsePdf(
      pdfFile([
        [
          at("1. Zweck", 100, 16),
          at("Der Zweck dieser Regel steht hier.", 130),
          at("2. Umfang", 170, 16),
          at("Sie gilt für alle Standorte der Firma.", 200),
        ],
      ]),
    );
    expect(doc.title).toBeNull();
    expect(tiptapToMarkdown(doc.content)).toContain("## 1. Zweck\n\nDer Zweck");
  });

  it("keeps line breaks the author made, also in indented short lines", async () => {
    const at = (text: string, x: number, y: number) => ({ text, x, y, size: 11 });
    const doc = await parsePdf(
      pdfFile([
        [
          at("Diese Zeile reicht bis an den rechten Rand der Spalte und bestimmt sie damit", 60, 100),
          at("Fernhill GmbH", 130, 140),
          at("Hafenweg 3 im Hinterhof", 130, 155),
          at("Hamburg", 130, 170),
        ],
      ]),
    );
    expect(tiptapToMarkdown(doc.content)).toContain("Fernhill GmbH\\\nHafenweg 3 im Hinterhof\\\nHamburg");
  });

  it("tells scans and broken files apart", async () => {
    await expect(parsePdf(pdfFile([[], []]))).rejects.toMatchObject({ problem: "no_text" });
    await expect(parsePdf(new Uint8Array(200))).rejects.toMatchObject({ problem: "damaged" });
  });
});

describe("joinLines", () => {
  it("joins split words and keeps real hyphens", () => {
    expect(joinLines("gewar-", "tet")).toBe("gewartet");
    expect(joinLines("Ein-", "und Ausgang")).toBe("Ein- und Ausgang");
    expect(joinLines("Nord-", "Süd")).toBe("Nord-Süd");
    expect(joinLines("ein", "Wort")).toBe("ein Wort");
  });
});
