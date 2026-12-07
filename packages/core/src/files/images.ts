import sharp from "sharp";
import { UploadRejected } from "./validate.ts";

type Pipeline = ReturnType<typeof sharp>;
type Metadata = Awaited<ReturnType<Pipeline["metadata"]>>;

export type ProcessedImage = { bytes: Uint8Array; width: number | null; height: number | null };

/** Formats we re-encode: applies the EXIF orientation and drops EXIF/GPS/XMP in one pass. */
const REENCODE: Record<string, (img: Pipeline) => Pipeline> = {
  "image/jpeg": (img) => img.jpeg({ quality: 88, mozjpeg: true }),
  "image/webp": (img) => img.webp({ quality: 88 }),
  "image/png": (img) => img.png({ compressionLevel: 8 }),
};

const damaged = () =>
  new UploadRejected(415, "This image could not be read. It may be damaged.", {
    reason: "upload.image_damaged",
  });

/** Larger images are kept as uploaded (dimensions only) so a huge photo never stalls a request. */
const MAX_REENCODE_PIXELS = 40_000_000;

/**
 * Reads dimensions and, for JPEG/WebP/PNG, writes an upright copy without metadata.
 * GIF/AVIF/SVG keep their bytes; animated images are never re-encoded.
 */
export async function processImage(bytes: Uint8Array, mimeType: string): Promise<ProcessedImage> {
  let meta: Metadata;
  try {
    meta = await sharp(bytes, { animated: true, limitInputPixels: 268_402_689 }).metadata();
  } catch {
    // SVGs sharp cannot parse are still valid SVGs; a raster image it cannot read is damaged.
    if (mimeType === "image/svg+xml") return { bytes, width: null, height: null };
    throw damaged();
  }
  const rotated = (meta.orientation ?? 1) >= 5;
  const width = (rotated ? meta.height : meta.width) ?? null;
  const height = (rotated ? meta.width : (meta.pageHeight ?? meta.height)) ?? null;
  const encode = REENCODE[mimeType];
  const animated = (meta.pages ?? 1) > 1;
  if (!encode || animated || (meta.width ?? 0) * (meta.height ?? 0) > MAX_REENCODE_PIXELS) {
    return { bytes, width, height };
  }
  const out = await encode(sharp(bytes).rotate())
    .toBuffer({ resolveWithObject: true })
    .catch(() => {
      throw damaged();
    });
  return { bytes: new Uint8Array(out.data), width: out.info.width, height: out.info.height };
}
