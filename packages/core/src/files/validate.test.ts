import sharp from "sharp";
import { describe, expect, it } from "vite-plus/test";
import { processImage } from "./images.ts";
import { cleanFileName, sniffUpload, UploadRejected } from "./validate.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const png = async (w = 4, h = 3) =>
  new Uint8Array(
    await sharp({ create: { width: w, height: h, channels: 3, background: "#ffd84a" } })
      .png()
      .toBuffer(),
  );

describe("sniffUpload", () => {
  it("identifies images by their bytes, not the name", async () => {
    expect(await sniffUpload(await png(), "photo.txt")).toEqual({
      mimeType: "image/png",
      ext: "png",
      kind: "image",
    });
  });

  it("accepts PDFs and text formats by extension when the bytes are clean UTF-8", async () => {
    expect((await sniffUpload(enc("%PDF-1.7\n%âãÏÓ\n1 0 obj\n"), "a.pdf")).mimeType).toBe("application/pdf");
    expect((await sniffUpload(enc("name,role\nMara,owner\n"), "people.csv")).mimeType).toBe("text/csv");
    expect((await sniffUpload(enc("# Notes\n"), "notes.md")).mimeType).toBe("text/markdown");
  });

  it("treats SVG as its own kind and rejects fake SVGs", async () => {
    const svg = enc('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    expect((await sniffUpload(svg, "diagram.svg")).kind).toBe("svg");
    await expect(sniffUpload(enc("<html><script>alert(1)</script></html>"), "x.svg")).rejects.toThrow(
      UploadRejected,
    );
  });

  it("rejects executables, HTML and unknown binaries", async () => {
    const exe = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00, ...new Array(64).fill(0)]);
    await expect(sniffUpload(exe, "setup.png")).rejects.toMatchObject({ status: 415 });
    await expect(sniffUpload(enc("<!doctype html><p>hi</p>"), "page.html")).rejects.toMatchObject({
      status: 415,
    });
    await expect(sniffUpload(enc("plain words"), "script.js")).rejects.toMatchObject({ status: 415 });
    await expect(sniffUpload(new Uint8Array(), "empty.txt")).rejects.toMatchObject({ status: 400 });
  });
});

describe("cleanFileName", () => {
  it("strips paths and control characters and fixes the extension", () => {
    expect(cleanFileName("C:\\Users\\me\\Report\u202E.pdf", "pdf")).toBe("Report.pdf");
    expect(cleanFileName("../../etc/passwd", "txt")).toBe("passwd.txt");
    expect(cleanFileName("photo.jpeg", "jpg")).toBe("photo.jpeg");
    expect(cleanFileName("innocent.png", "pdf")).toBe("innocent.pdf");
  });
});

describe("processImage", () => {
  it("reads dimensions and strips metadata from JPEGs", async () => {
    const jpeg = await sharp({ create: { width: 30, height: 20, channels: 3, background: "#123456" } })
      .jpeg()
      .withMetadata({ orientation: 6, exif: { IFD0: { Copyright: "secret" } } })
      .toBuffer();
    const out = await processImage(new Uint8Array(jpeg), "image/jpeg");
    // Orientation 6 means "rotate 90°": the upright copy is 20 × 30.
    expect([out.width, out.height]).toEqual([20, 30]);
    const meta = await sharp(out.bytes).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.orientation).toBeUndefined();
  });

  it("keeps GIF bytes and still reports dimensions", async () => {
    const gif = new Uint8Array(
      await sharp({ create: { width: 5, height: 7, channels: 4, background: "#000" } })
        .gif()
        .toBuffer(),
    );
    const out = await processImage(gif, "image/gif");
    expect(out.bytes).toBe(gif);
    expect([out.width, out.height]).toEqual([5, 7]);
  });
});

describe("damaged images", () => {
  it("are refused instead of failing the request", async () => {
    const good = await png(8, 8);
    const broken = good.slice(0, 40);
    await expect(processImage(broken, "image/png")).rejects.toMatchObject({ status: 415 });
  });
});
