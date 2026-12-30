import { describe, expect, it } from "vite-plus/test";
import { zipOf } from "./test-files.ts";
import { ImportProblem } from "./types.ts";
import { readZip, safeEntryPath } from "./zip.ts";

const all = { want: () => true, budget: { left: 10_000_000 } };
const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);

describe("readZip", () => {
  it("unpacks wanted files and reports the others", async () => {
    const zip = zipOf({ "a/Übersicht.md": "# Hallo", "a/film.mp4": "x", "a/bild.png": "y" });
    const result = await readZip(zip, { ...all, want: (path) => !path.endsWith(".mp4") });
    expect(result.entries.map((entry) => entry.path)).toEqual(["a/Übersicht.md", "a/bild.png"]);
    expect(text(result.entries[0]?.bytes)).toBe("# Hallo");
    expect(result.ignored).toEqual(["a/film.mp4"]);
  });

  it("ignores traversal, absolute, macOS and hidden names", async () => {
    const zip = zipOf({
      "../evil.md": "x",
      "__MACOSX/a.md": "x",
      "a/.DS_Store": "x",
      "/etc/b.md": "x",
      "ok.md": "x",
    });
    const result = await readZip(zip, all);
    expect(result.entries.map((entry) => entry.path)).toEqual(["ok.md"]);
    expect(safeEntryPath("a\\..\\..\\b.md")).toBeNull();
    expect(safeEntryPath("C:/b.md")).toBeNull();
    expect(safeEntryPath("a\\b.md")).toBe("a/b.md");
  });

  it("stops at the total limit even when the headers claim a small size", async () => {
    const zip = zipOf({ "bomb.txt": new Uint8Array(5_000_000) });
    const view = new DataView(zip.buffer);
    // Uncompressed size in the local header and in the directory.
    view.setUint32(22, 10, true);
    const directory = view.getUint32(zip.length - 22 + 16, true);
    view.setUint32(directory + 24, 10, true);
    await expect(readZip(zip, { ...all, budget: { left: 1_000_000 } })).rejects.toMatchObject({
      problem: "total_too_large",
    });
  });

  it("reads names of old Windows archives", async () => {
    const zip = zipOf({ "Xbung.md": "x" });
    const at = (from: number) => zip.indexOf("X".charCodeAt(0), from);
    const first = at(0);
    const second = at(first + 1);
    zip[first] = 0x9a;
    zip[zip.indexOf("X".charCodeAt(0), second)] = 0x9a;
    const result = await readZip(zip, all);
    expect(result.entries[0]?.path).toBe("Übung.md");
  });

  it("refuses broken archives and marks encrypted entries", async () => {
    await expect(readZip(new Uint8Array(100), all)).rejects.toBeInstanceOf(ImportProblem);
    const zip = zipOf({ "a.md": "x" });
    const directory = new DataView(zip.buffer).getUint32(zip.length - 22 + 16, true);
    zip[directory + 8] = (zip[directory + 8] ?? 0) | 1;
    expect((await readZip(zip, all)).failed).toEqual([{ path: "a.md", problem: "password" }]);
  });
});
