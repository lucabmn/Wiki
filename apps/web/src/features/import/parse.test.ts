// @vitest-environment happy-dom
import { plainText, tiptapToMarkdown } from "@octavo/core/markdown";
import { describe, expect, it, vi } from "vite-plus/test";
import { fillPlaceholders, ImageBag, importHref, linkedPaths, linkPlaceholder } from "./doc.ts";
import { parseDocx } from "./parse-docx.ts";
import { confluenceParent, parseHtml } from "./parse-html.ts";
import { decodeText, parseCsv, parseCsvDoc, parseMarkdown, parsePlainText } from "./parse-text.ts";
import { docxFile, PNG, zipOf } from "./test-files.ts";

// The editor's extensions import icons for their menus; loading the whole icon set takes Node most of a minute.
vi.mock("@phosphor-icons/react", () => {
  const known = (key: string | symbol) => key !== "then";
  return new Proxy(
    {},
    { has: (_, key) => known(key), get: (_, key) => (known(key) ? () => null : undefined) },
  );
});

const bagWith = (...paths: string[]) => new ImageBag((path) => (paths.includes(path) ? PNG : undefined));

describe("links", () => {
  it("keeps safe links, marks relative ones and refuses the rest", () => {
    expect(importHref("https://example.com/a", "zip-0/a.md")).toBe("https://example.com/a");
    expect(importHref("../B%20C.md#x", "zip-0/d/a.md")).toBe(linkPlaceholder("zip-0/B C.md"));
    for (const href of [
      "javascript:alert(1)",
      " JavaScript:alert(1)",
      "data:text/html,x",
      "/pages/abc",
      "//evil.example",
      "../../a.md",
      "file:///c:/x",
      "vbscript:x",
    ])
      expect(importHref(href, "zip-0/a.md")).toBeNull();
    // A scheme split by a line break is no scheme here, only a path that leads nowhere.
    expect(importHref("java\nscript:alert(1)", "zip-0/a.md")).not.toMatch(/^java/);
  });
});

describe("parseMarkdown", () => {
  it("takes the title, resolves pictures and marks links to other files", () => {
    const doc = parseMarkdown(
      "# Urlaub\n\nSiehe [Antrag](Urlaub/Antrag.md) und [böse](javascript:alert(1)).\n\n![Plan](Urlaub/plan.png)\n\n![weg](https://x.example/a.png)\n",
      "zip-0/Urlaub.md",
      bagWith("zip-0/Urlaub/plan.png"),
    );
    expect(doc.title).toBe("Urlaub");
    expect(linkedPaths(doc.content)).toEqual(["zip-0/Urlaub/Antrag.md"]);
    expect(doc.images).toHaveLength(1);
    expect(doc.droppedImages).toBe(1);
    expect(JSON.stringify(doc.content)).not.toContain("javascript:");
    const filled = fillPlaceholders(
      doc.content,
      () => "p1",
      () => ({ id: "f1", url: "/api/files/f1", width: 1, height: 1 }),
    );
    expect(tiptapToMarkdown(filled)).toBe("Siehe [Antrag](/pages/p1) und böse.\n\n![Plan](/api/files/f1)\n");
    // Without targets the texts stay and the picture goes.
    expect(
      tiptapToMarkdown(
        fillPlaceholders(
          doc.content,
          () => undefined,
          () => undefined,
        ),
      ),
    ).toBe("Siehe Antrag und böse.\n");
  });

  it("reads Notion properties, callouts and stray HTML", () => {
    const doc = parseMarkdown(
      '# Umzug\n\nStatus: Offen\nVerantwortlich: Mara\n\n<aside>\n💡 Nicht vergessen\n\n</aside>\n\nZeile<br>zwei <span style="color:red">rot</span> `<b>`\n\n```html\n<div>x</div>\n```\n',
      "zip-0/a.md",
    );
    expect(tiptapToMarkdown(doc.content)).toBe(
      "Status: Offen\\\nVerantwortlich: Mara\n\n> [!NOTE]\n> 💡 Nicht vergessen\n\nZeile\\\nzwei rot `<b>`\n\n```html\n<div>x</div>\n```\n",
    );
  });

  it("leaves comments and nested tag fragments out", () => {
    const text = (markdown: string) => plainText(parseMarkdown(markdown, "files/a.md").content).trim();
    expect(text("Vor <!-- a --> mitte <!-- b\nweg\nc --> nach")).toMatch(/^Vor\s+mitte\s+nach$/);
    expect(text("<!-- offen\nbis zum Ende")).toBe("");
    const nested = parseMarkdown('A <ifr<iframe>ame src="https://x.test"></iframe> B', "files/a.md");
    expect(JSON.stringify(nested.content)).not.toMatch(/"type":"(?!doc|paragraph|text)/);
  });

  it("uses the title from front matter and drops links to stored files", () => {
    const doc = parseMarkdown(
      '---\ntitle: "Mein Titel"\ntags: [a]\n---\n\nText\n\n[geheim.pdf](/api/files/abc)\n',
      "files/a.md",
    );
    expect(doc.title).toBe("Mein Titel");
    expect(tiptapToMarkdown(doc.content)).toBe("Text\n\ngeheim.pdf\n");
  });
});

describe("plain text and CSV", () => {
  it("decodes Windows-1252 and keeps line breaks", () => {
    expect(decodeText(Uint8Array.from([0x47, 0x72, 0xf6, 0xdf, 0x65]))).toBe("Größe");
    expect(tiptapToMarkdown(parsePlainText("eins\r\nzwei\r\n\r\n\r\ndrei").content)).toBe(
      "eins\\\nzwei\n\ndrei\n",
    );
  });

  it("finds the separator and handles quotes", () => {
    expect(parseCsv('\uFEFFName;Betrag\r\n"Müller; Sohn";"1,50"\r\n"sagt ""hi""\nneu";2\r\n;;\r\n')).toEqual([
      ["Name", "Betrag"],
      ["Müller; Sohn", "1,50"],
      ['sagt "hi"\nneu', "2"],
    ]);
  });

  it("becomes a table and shortens very long ones", () => {
    expect(tiptapToMarkdown(parseCsvDoc("a,b\n1,2").content)).toBe("| a | b |\n| --- | --- |\n| 1 | 2 |\n");
    const long = parseCsvDoc(Array.from({ length: 1501 }, (_, i) => `${i},x`).join("\n"));
    expect(long.droppedRows).toBe(500);
  });
});

describe("parseHtml", () => {
  it("cleans the document and keeps structure", () => {
    const doc = parseHtml(
      `<html><head><title>x</title><style>p{}</style></head><body><nav>Menü</nav><h1>Titel</h1><p onclick="x()" style="font-weight:700">Fett <a href="javascript:alert(1)">klick</a> <a href="b.html">weiter</a></p><script>alert(1)</script><img src="x.png" onerror="alert(1)"><img src="bild.png"><ul><li><input type="checkbox" checked> fertig</li><li><input type="checkbox"> offen</li></ul></body></html>`,
      "zip-0/a.html",
      bagWith("zip-0/bild.png"),
    );
    expect(doc.title).toBe("Titel");
    expect(doc.images).toHaveLength(1);
    expect(doc.droppedImages).toBe(1);
    expect(linkedPaths(doc.content)).toEqual(["zip-0/b.html"]);
    expect(doc.content.content?.map((node) => node.type)).toEqual(["paragraph", "image", "taskList"]);
    expect(doc.content.content?.[2]?.content?.map((item) => item.attrs?.checked)).toEqual([true, false]);
    expect(JSON.stringify(doc)).not.toMatch(/javascript:|alert|onclick|Menü|\uE000|\uE001/);
  });

  it("does not trust HTML that claims to come from the editor", () => {
    const doc = parseHtml(
      `<p data-pm-slice="1 1 []">a <a href="javascript:x">b</a></p><img src="/api/files/secret"><div data-attachment data-file-id="secret" data-name="n"></div>`,
      "files/a.html",
    );
    expect(JSON.stringify(doc.content)).not.toMatch(/javascript:|secret/);
  });

  it("reads Notion and Confluence pages without their frame", () => {
    const notion = parseHtml(
      `<body><article class="page sans"><header><div class="page-header-icon"><span class="icon">📘</span></div><h1 class="page-title">Onboarding</h1></header><div class="page-body"><p>Hallo</p><details><summary>Mehr</summary><p>Innen</p></details></div></article></body>`,
      "zip-0/a.html",
    );
    expect(notion.title).toBe("Onboarding");
    expect(plainText(notion.content)).toBe("Hallo\nMehr\nInnen");

    const html = `<body><ol id="breadcrumbs"><li><a href="index.html">Team</a></li><li><a href="Start_1.html">Start</a></li></ol><h1 id="title-heading"><span id="title-text"> Team : Regeln: kurz </span></h1><div id="main-content"><p>Inhalt</p></div><div id="footer">Footer</div></body>`;
    expect(parseHtml(html, "zip-0/T/R_2.html")).toMatchObject({ title: "Regeln: kurz" });
    expect(plainText(parseHtml(html, "zip-0/T/R_2.html").content)).toBe("Inhalt");
    expect(confluenceParent(html, "zip-0/T/R_2.html")).toBe("zip-0/T/Start_1.html");
    expect(confluenceParent("<p>x</p>", "a.html")).toBeUndefined();
  });
});

describe("parseDocx", () => {
  it("converts headings, lists, tables, links and pictures", async () => {
    const doc = await parseDocx(docxFile(), "files/Richtlinie.docx");
    expect(doc.title).toBe("Reisekostenrichtlinie");
    expect(doc.images).toMatchObject([{ type: "image/png", name: "image-1.png" }]);
    const filled = fillPlaceholders(
      doc.content,
      () => undefined,
      () => ({ id: "f1", url: "/api/files/f1", width: 1, height: 1 }),
    );
    expect(tiptapToMarkdown(filled)).toBe(
      [
        "# Grundsätze",
        "Reisen werden **vorab** genehmigt, siehe [Bahn](https://www.bahn.de/).",
        "- Bahn vor Flug\n  - 2. Klasse\n- Belege sammeln",
        "| Dauer | Pauschale |\n| --- | --- |\n| ab 8 Stunden | 14 Euro |",
        "![Lageplan](/api/files/f1)\n",
      ].join("\n\n"),
    );
  });

  it("names the reason a file cannot be read", async () => {
    await expect(parseDocx(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0]), "a.docx")).rejects.toMatchObject({
      problem: "password",
    });
    await expect(parseDocx(zipOf({ "a.txt": "x" }), "a.docx")).rejects.toMatchObject({ problem: "damaged" });
  });
});
