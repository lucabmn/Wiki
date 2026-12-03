import { countTokens } from "gpt-tokenizer";
import { describe, expect, it } from "vite-plus/test";
import { chunkMarkdown, embeddingText, MAX_TOKENS, TARGET_TOKENS } from "./chunker.ts";

const sentence = (i: number) =>
  `Sentence number ${i} explains how the deployment pipeline promotes a build from staging to production.`;

describe("chunkMarkdown", () => {
  it("starts a chunk at every heading and keeps the heading trail", () => {
    const chunks = chunkMarkdown(
      [
        "Intro before any heading.",
        "## Escalation",
        "Call the on-call engineer.",
        "### Paging",
        "Use the **pager** app, see [the guide](https://example.test).",
        "## Contacts",
        "- Mara\n- Jonas",
      ].join("\n\n"),
    );
    expect(chunks.map((c) => [c.headingPath, c.content])).toEqual([
      ["", "Intro before any heading."],
      ["Escalation", "Call the on-call engineer."],
      ["Escalation › Paging", "Use the pager app, see the guide."],
      ["Contacts", "- Mara\n\n- Jonas"],
    ]);
    expect(chunks.map((c) => c.ordinal)).toEqual([0, 1, 2, 3]);
    expect(chunks[2]?.heading).toBe("Paging");
  });

  it("strips Markdown syntax, callout markers and highlights from the text", () => {
    const [chunk] = chunkMarkdown(
      "> [!WARNING]\n> Never ==restart== the `db-primary` by hand.\n\n1. First\n2. Second\n\n- [x] Done",
    );
    expect(chunk?.content).toBe(
      "Never restart the db-primary by hand.\n\n1. First\n\n2. Second\n\n- [x] Done",
    );
  });

  it("packs long sections near the target and never exceeds the cap", () => {
    const body = Array.from({ length: 80 }, (_, i) => sentence(i)).join(" ");
    const chunks = chunkMarkdown(`## Deployments\n\n${body}`);
    expect(chunks.length).toBeGreaterThan(3);
    for (const c of chunks) {
      expect(c.tokenCount).toBeLessThanOrEqual(MAX_TOKENS);
      expect(c.headingPath).toBe("Deployments");
    }
    expect(chunks[0]?.tokenCount).toBeGreaterThan(TARGET_TOKENS * 0.6);
  });

  it("overlaps consecutive chunks of one section with the end of the previous chunk", () => {
    const paragraphs = Array.from({ length: 30 }, (_, i) => `${sentence(i)} ${sentence(i + 100)}`).join(
      "\n\n",
    );
    const [first, second] = chunkMarkdown(paragraphs);
    const lastParagraph = first?.content.split("\n\n").at(-1) ?? "";
    expect(countTokens(lastParagraph)).toBeLessThanOrEqual(50);
    expect(second?.content.split("\n\n")[0]).toBe(lastParagraph);

    // A long last paragraph contributes only its final sentence(s).
    const long = Array.from({ length: 40 }, (_, i) => sentence(i)).join(" ");
    const [a, b] = chunkMarkdown(long);
    const carried = b?.content.split("\n\n")[0] ?? "";
    expect(countTokens(carried)).toBeLessThanOrEqual(50);
    expect(a?.content.endsWith(carried)).toBe(true);
  });

  it("keeps a code block whole and never overlaps code", () => {
    const code = Array.from({ length: 12 }, (_, i) => `kubectl rollout restart deploy/api-${i}`).join("\n");
    const prose = Array.from({ length: 12 }, (_, i) => sentence(i)).join(" ");
    const chunks = chunkMarkdown(`${prose}\n\n\`\`\`sh\n${code}\n\`\`\`\n\n${prose}`);
    const withCode = chunks.filter((c) => c.content.includes("kubectl"));
    expect(withCode).toHaveLength(1);
    expect(withCode[0]?.content).toContain(code);
  });

  it("splits an oversized code block on line boundaries and an oversized table between rows", () => {
    const code = Array.from(
      { length: 200 },
      (_, i) => `echo "step ${i} of the very long migration script"`,
    ).join("\n");
    const codeChunks = chunkMarkdown(`\`\`\`sh\n${code}\n\`\`\``);
    expect(codeChunks.length).toBeGreaterThan(1);
    for (const c of codeChunks) {
      expect(c.tokenCount).toBeLessThanOrEqual(MAX_TOKENS);
      for (const line of c.content.split("\n"))
        expect(line).toMatch(/^echo "step \d+ of the very long migration script"$/);
    }

    const rows = Array.from(
      { length: 120 },
      (_, i) => `| Plan ${i} | €${i * 10} per seat | Annual billing only |`,
    );
    const tableChunks = chunkMarkdown(
      ["| Plan | Price | Notes |", "| --- | --- | --- |", ...rows].join("\n"),
    );
    expect(tableChunks.length).toBeGreaterThan(1);
    for (const c of tableChunks) {
      expect(c.content.split("\n")[0]).toBe("Plan | Price | Notes");
      expect(countTokens(c.content)).toBeLessThanOrEqual(MAX_TOKENS);
    }
  });

  it("returns nothing for empty pages and builds the embedded text with title and headings", () => {
    expect(chunkMarkdown("")).toEqual([]);
    expect(chunkMarkdown("## Only a heading")).toEqual([]);
    expect(
      embeddingText("VPN setup", { headingPath: "macOS › Install", content: "Download the client." }),
    ).toBe("VPN setup › macOS › Install\n\nDownload the client.");
  });
});
