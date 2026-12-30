/** Names Windows reserves for devices, whatever the extension. */
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** A title as a file or folder name that every system accepts. */
export function safeFileName(title: string, fallback: string, max = 80): string {
  const clean = title
    .toWellFormed()
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ")
    .replace(/\s+/g, " ")
    .slice(0, max)
    // No hidden files, and Windows drops dots and spaces at the end.
    .replace(/^[.\s]+|[.\s]+$/g, "");
  if (!clean) return fallback;
  return RESERVED.test(clean) ? `${clean}_` : clean;
}

/** Hands out names that are unique in their folder, whatever the case. */
export function uniqueNames() {
  const taken = new Set<string>();
  return (folder: string, stem: string, extension = ""): string => {
    for (let n = 1; ; n++) {
      const name = n === 1 ? stem : `${stem} (${n})`;
      const key = `${folder}/${name}${extension}`.toLowerCase();
      if (taken.has(key)) continue;
      taken.add(key);
      return name + extension;
    }
  };
}
