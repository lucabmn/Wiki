import { describe, expect, it } from "vite-plus/test";
import {
  kindOf,
  type PlanFile,
  planPages,
  selectedParent,
  titleFromName,
  withDescendants,
  withoutDuplicateTables,
} from "./plan.ts";

const ID = "0123456789abcdef0123456789abcdef";
const file = (path: string, title: string | null = null, extra: Partial<PlanFile> = {}): PlanFile => ({
  path,
  kind: kindOf(path) ?? "other",
  doc: { title, content: { type: "doc" }, images: [], droppedImages: 0 },
  original: null,
  problem: null,
  ...extra,
});
const outline = (files: PlanFile[]) =>
  planPages(files).map((item) => `${"  ".repeat(item.depth)}${item.title}`);

describe("planPages", () => {
  it("nests Notion pages below the page their folder is named after", () => {
    expect(
      outline([
        file(`zip-0/Export-${ID}/Handbuch ${ID}/Urlaub ${ID}.md`),
        file(`zip-0/Export-${ID}/Handbuch ${ID}.md`, "Handbuch"),
        file(`zip-0/Export-${ID}/Handbuch ${ID}/Urlaub/Antrag ${ID}.md`),
        file(`zip-0/Export-${ID}/Projekte ${ID}_all.csv`),
        file(`zip-0/Export-${ID}/Projekte/Umzug ${ID}.md`),
      ]),
    ).toEqual(["Handbuch", "  Urlaub", "    Antrag", "Projekte", "  Umzug"]);
  });

  it("turns other folders into pages and sorts naturally", () => {
    expect(
      outline([file("zip-0/Team/10 Ende.md"), file("zip-0/Team/2 Mitte.docx"), file("zip-0/Anfang.txt")]),
    ).toEqual(["Anfang", "Team", "  2 Mitte", "  10 Ende"]);
  });

  it("follows the parents a Confluence export names and survives loops", () => {
    expect(
      outline([
        file("zip-0/T/Kind_2.html", "Kind", { parentPath: "zip-0/T/Start_1.html" }),
        file("zip-0/T/Start_1.html", "Start", { parentPath: null }),
      ]),
    ).toEqual(["Start", "  Kind"]);
    expect(
      outline([
        file("zip-0/a.html", "A", { parentPath: "zip-0/b.html" }),
        file("zip-0/b.html", "B", { parentPath: "zip-0/a.html" }),
      ]),
    ).toHaveLength(2);
  });

  it("keeps files with a problem in the list without giving them pages", () => {
    const items = planPages([
      file("zip-0/a/x.pdf", null, { problem: "no_text", doc: null }),
      file("zip-0/a/y.md"),
    ]);
    expect(items.map((item) => [item.fileName, item.problem])).toEqual([
      ["a", null],
      ["x.pdf", "no_text"],
      ["y.md", null],
    ]);
  });

  it("moves children of a page that is left out up", () => {
    const items = planPages([
      file("zip-0/A.md"),
      file("zip-0/A/B.md"),
      file("zip-0/A/B/C.md"),
      file("zip-0/D.md"),
    ]);
    const byId = new Map(items.map((item) => [item.id, item]));
    const [a, b, c] = items;
    if (!a || !b || !c) throw new Error("plan");
    expect(selectedParent(c, byId, new Set([a.id, c.id]))).toBe(a.id);
    expect(selectedParent(c, byId, new Set([c.id]))).toBeNull();
    expect(withDescendants(items, a.id)).toEqual([a.id, b.id, c.id]);
  });
});

describe("names", () => {
  it("drops extensions and Notion ids", () => {
    expect(titleFromName(`Urlaub & Krankheit ${ID}.md`)).toBe("Urlaub & Krankheit");
    expect(titleFromName("files/Version 1.2.docx")).toBe("Version 1.2");
    expect(titleFromName(`${ID}.md`)).toBe(ID);
  });

  it("keeps only the complete table of a Notion database", () => {
    const { paths, aliases } = withoutDuplicateTables(["a/DB.csv", "a/DB_all.csv", "a/Other.csv"]);
    expect(paths).toEqual(["a/DB_all.csv", "a/Other.csv"]);
    expect(aliases.get("a/DB.csv")).toBe("a/DB_all.csv");
  });
});
