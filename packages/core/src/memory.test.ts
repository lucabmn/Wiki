import { describe, expect, it } from "vite-plus/test";
import { firstLineOf } from "./memory.ts";

describe("firstLineOf", () => {
  it("returns the first line of content as plain words", () => {
    expect(firstLineOf("\n## Status\n\nMore.")).toBe("Status");
    expect(firstLineOf("- [x] See [On-call rotation](/pages/abc) and **ask** `Jonas`.")).toBe(
      "See On-call rotation and ask Jonas.",
    );
    expect(firstLineOf("> [!NOTE] Prefers *short* answers, <u>always</u>.")).toBe(
      "Prefers short answers, always.",
    );
  });

  it("keeps underscores and asterisks that are not emphasis", () => {
    expect(firstLineOf("File Q3_report_final.pdf, rate 2 * 3")).toBe("File Q3_report_final.pdf, rate 2 * 3");
  });
});
