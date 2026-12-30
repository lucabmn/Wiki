/** One quoted CSV cell. Text a spreadsheet would run as a formula gets a leading apostrophe. Browser-safe. */
export function csvCell(value: unknown): string {
  const text =
    value === null || value === undefined ? "" : typeof value === "string" ? value : JSON.stringify(value);
  const safe = /^[=+\-@\t\r\n]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** A CSV file; the byte order mark makes Excel read it as UTF-8. */
export const csvFile = (rows: readonly (readonly unknown[])[]) =>
  `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
