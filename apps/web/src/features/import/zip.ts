import { Inflate } from "fflate";
import { ImportProblem, MAX_FILE_BYTES } from "./types.ts";

export type ZipEntry = { path: string; bytes: Uint8Array<ArrayBuffer> };
/** Bytes that may still be unpacked; shared by everything chosen in one go. */
export type Budget = { left: number };

/** Entries looked at per archive; more is an attack or not a document export. */
const MAX_ENTRIES = 20_000;
/** Compressed bytes per step: deflate expands at most ~1000 times, so one step stays near 16 MB. */
const STEP = 16 * 1024;
/** Unpacked bytes after which the browser gets to paint. */
const BREATHE = 8 * 1024 * 1024;

const CP437 =
  "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ";

/** Names are UTF-8, except in older Windows archives, which use the DOS code page without saying so. */
function decodeName(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return Array.from(bytes, (b) => (b < 128 ? String.fromCharCode(b) : CP437[b - 128])).join("");
  }
}

/** A clean relative path, or null for names to ignore: traversal, absolute paths, macOS and hidden files. */
export function safeEntryPath(raw: string): string | null {
  const path = raw.replace(/\\/g, "/").normalize("NFC");
  if (path.startsWith("/") || /^[a-z]:/i.test(path) || /\p{Cc}/u.test(path)) return null;
  const parts = path.split("/").filter((part) => part && part !== ".");
  if (!parts.length || parts.some((part) => part.startsWith(".") || part === "__MACOSX")) return null;
  return parts.join("/");
}

type Header = { path: string; method: number; encrypted: boolean; compressed: number; offset: number };

/** The archive's table of contents. Sizes in it are only used to find the data, never trusted as limits. */
function readDirectory(bytes: Uint8Array): Header[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const big = (at: number) => Number(view.getBigUint64(at, true));
  let end = bytes.length - 22;
  const stop = Math.max(0, end - 65_535);
  while (end >= stop && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < stop || end < 0) throw new ImportProblem("damaged");
  let count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  if ((count === 0xffff || at === 0xffffffff) && end >= 20 && view.getUint32(end - 20, true) === 0x07064b50) {
    const zip64 = big(end - 12);
    count = big(zip64 + 32);
    at = big(zip64 + 48);
  }
  if (count > MAX_ENTRIES) throw new ImportProblem("too_many");

  const headers: Header[] = [];
  for (let i = 0; i < count; i++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new ImportProblem("damaged");
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const name = decodeName(bytes.subarray(at + 46, at + 46 + nameLength));
    let compressed = view.getUint32(at + 20, true);
    let offset = view.getUint32(at + 42, true);
    const extraEnd = at + 46 + nameLength + extraLength;
    for (let x = at + 46 + nameLength; x + 4 <= extraEnd; x += 4 + view.getUint16(x + 2, true)) {
      if (view.getUint16(x, true) !== 1) continue;
      let field = x + 4;
      if (view.getUint32(at + 24, true) === 0xffffffff) field += 8;
      if (compressed === 0xffffffff) {
        compressed = big(field);
        field += 8;
      }
      if (offset === 0xffffffff) offset = big(field);
    }
    const path = name.endsWith("/") ? null : safeEntryPath(name);
    if (path)
      headers.push({
        path,
        method: view.getUint16(at + 10, true),
        encrypted: (view.getUint16(at + 8, true) & 1) === 1,
        compressed,
        offset,
      });
    at = extraEnd + view.getUint16(at + 32, true);
  }
  return headers;
}

/** Unpacks one entry and stops as soon as it or the whole import grows past its limit. */
function unpack(data: Uint8Array, method: number, budget: Budget): Uint8Array<ArrayBuffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const take = (chunk: Uint8Array) => {
    size += chunk.length;
    budget.left -= chunk.length;
    if (budget.left < 0) throw new ImportProblem("total_too_large");
    if (size > MAX_FILE_BYTES) throw new ImportProblem("too_large");
    chunks.push(chunk);
  };
  if (method === 0) take(data);
  else if (method === 8) {
    const inflate = new Inflate(take);
    for (let at = 0; at < data.length; at += STEP)
      inflate.push(data.subarray(at, at + STEP), at + STEP >= data.length);
  } else throw new ImportProblem("unsupported");
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

export type ZipContents = {
  entries: ZipEntry[];
  /** Entries that were wanted but could not be unpacked. */
  failed: { path: string; problem: ImportProblem["problem"] }[];
  /** Files in the archive that `want` turned down. */
  ignored: string[];
};

/** Reads the wanted files of a ZIP archive. Throws `ImportProblem` when the archive as a whole is unusable. */
export async function readZip(
  bytes: Uint8Array,
  options: { want: (path: string) => boolean; budget: Budget; signal?: AbortSignal },
): Promise<ZipContents> {
  const { want, budget, signal } = options;
  let headers: Header[];
  try {
    headers = readDirectory(bytes);
  } catch (error) {
    throw error instanceof ImportProblem ? error : new ImportProblem("damaged");
  }
  const result: ZipContents = { entries: [], failed: [], ignored: [] };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let sinceBreath = 0;
  for (const header of headers) {
    signal?.throwIfAborted();
    if (!want(header.path)) {
      result.ignored.push(header.path);
      continue;
    }
    try {
      if (header.encrypted) throw new ImportProblem("password");
      const start =
        header.offset +
        30 +
        view.getUint16(header.offset + 26, true) +
        view.getUint16(header.offset + 28, true);
      const data = bytes.subarray(start, start + header.compressed);
      const entry = { path: header.path, bytes: unpack(data, header.method, budget) };
      result.entries.push(entry);
      sinceBreath += entry.bytes.length;
    } catch (error) {
      const problem = error instanceof ImportProblem ? error.problem : "damaged";
      if (problem === "total_too_large") throw error;
      result.failed.push({ path: header.path, problem });
    }
    if (sinceBreath > BREATHE) {
      sinceBreath = 0;
      await new Promise((resolve) => setTimeout(resolve));
    }
  }
  return result;
}
