import type { TiptapNode } from "@octavo/core/markdown";

export type DocKind = "docx" | "pdf" | "markdown" | "text" | "html" | "csv";

/** Why a file cannot become a page; the text of each is in `import.json`. */
export type Problem =
  | "unsupported"
  | "legacy_word"
  | "too_large"
  | "total_too_large"
  | "too_many"
  | "too_long"
  | "password"
  | "damaged"
  | "empty"
  | "no_text"
  | "nothing_found";

export class ImportProblem extends Error {
  readonly problem: Problem;
  constructor(problem: Problem) {
    super(problem);
    this.name = "ImportProblem";
    this.problem = problem;
  }
}

export type ImportImage = { name: string; type: string; bytes: Uint8Array<ArrayBuffer> };

/** One converted document. Links and images in `content` are placeholders until the import runs (see doc.ts). */
export type ParsedDoc = {
  /** The heading that opens the document, already removed from `content`. */
  title: string | null;
  content: TiptapNode;
  images: ImportImage[];
  /** Pictures in the source that cannot be taken over (external, missing, unsupported format). */
  droppedImages: number;
  /** Rows left out of a very long table. */
  droppedRows?: number;
};

/** A row of the review list: a page to create, or a file that cannot be read. */
export type ImportItem = {
  id: string;
  /** Path inside the import; links between files resolve against it. */
  path: string;
  kind: DocKind | "folder" | "other";
  fileName: string;
  parentId: string | null;
  depth: number;
  title: string;
  doc: ParsedDoc | null;
  original: File | null;
  problem: Problem | null;
};

export const MAX_FILES = 500;
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 300 * 1024 * 1024;
/** Rows kept from a CSV file; the editor gets slow far beyond this. */
export const MAX_ROWS = 1000;
