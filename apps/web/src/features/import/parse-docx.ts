import mammoth from "mammoth";
import { ImageBag } from "./doc.ts";
import { parseHtml } from "./parse-html.ts";
import { ImportProblem, MAX_TOTAL_BYTES, type ParsedDoc } from "./types.ts";
import { readZip } from "./zip.ts";

/** On top of mammoth's defaults. Style names are the English built-in ones in every Word language. */
const STYLES = [
  "p[style-name='Title'] => h1:fresh",
  "p[style-name='Quote'] => blockquote > p:fresh",
  "p[style-name='Intense Quote'] => blockquote > p:fresh",
  "u => u",
  "highlight => mark",
  // A printed table of contents only repeats the headings with page numbers.
  "p[style-name='TOC Heading'] => !",
  ...Array.from({ length: 9 }, (_, i) => `p[style-name='toc ${i + 1}'] => !`),
];

export async function parseDocx(
  bytes: Uint8Array<ArrayBuffer>,
  path: string,
  signal?: AbortSignal,
): Promise<ParsedDoc> {
  // Encrypted Word files and renamed .doc files are not ZIP archives but OLE containers.
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new ImportProblem("password");
  // mammoth unpacks without a limit, so the archive is measured first.
  const { entries } = await readZip(bytes, {
    want: () => true,
    budget: { left: MAX_TOTAL_BYTES },
    ...(signal ? { signal } : {}),
  });
  if (!entries.some((entry) => /^word\/document\d*\.xml$/.test(entry.path)))
    throw new ImportProblem("damaged");

  const bag = new ImageBag();
  const arrayBuffer = bytes.slice().buffer;
  // The browser build reads `arrayBuffer`, the Node build (tests) `buffer`.
  const input = { arrayBuffer, buffer: arrayBuffer as unknown as Buffer };
  const { value } = await mammoth
    .convertToHtml(input, {
      styleMap: STYLES,
      convertImage: mammoth.images.imgElement(async (image) => {
        const src = bag.add(new Uint8Array(await image.readAsArrayBuffer()), image.contentType);
        return { src: src ?? "" };
      }),
    })
    .catch(() => {
      throw new ImportProblem("damaged");
    });
  return parseHtml(value, path, bag, { ownImages: true });
}
