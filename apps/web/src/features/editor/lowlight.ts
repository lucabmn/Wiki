import { common, createLowlight } from "lowlight";

/** One highlighter for the editor and the read view, so both colour code the same way. */
export const lowlight = createLowlight(common);

/** Highlighted languages by their own names; "plain text" (an empty id) is added by the picker. */
export const CODE_LANGUAGES: { id: string; label: string }[] = [
  { id: "bash", label: "Bash" },
  { id: "c", label: "C" },
  { id: "csharp", label: "C#" },
  { id: "cpp", label: "C++" },
  { id: "css", label: "CSS" },
  { id: "diff", label: "Diff" },
  { id: "go", label: "Go" },
  { id: "graphql", label: "GraphQL" },
  { id: "xml", label: "HTML / XML" },
  { id: "ini", label: "INI / TOML" },
  { id: "java", label: "Java" },
  { id: "javascript", label: "JavaScript" },
  { id: "json", label: "JSON" },
  { id: "kotlin", label: "Kotlin" },
  { id: "markdown", label: "Markdown" },
  { id: "php", label: "PHP" },
  { id: "python", label: "Python" },
  { id: "ruby", label: "Ruby" },
  { id: "rust", label: "Rust" },
  { id: "sql", label: "SQL" },
  { id: "swift", label: "Swift" },
  { id: "typescript", label: "TypeScript" },
  { id: "yaml", label: "YAML" },
];

const ALIASES: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  js: "javascript",
  jsx: "javascript",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  html: "xml",
  yml: "yaml",
  toml: "ini",
  py: "python",
  rb: "ruby",
  rs: "rust",
  md: "markdown",
  "c++": "cpp",
  cs: "csharp",
  golang: "go",
  kt: "kotlin",
};

/** Canonical id for a language name or alias ("ts" → "typescript"); unknown names pass through. */
export function languageId(name: string | null | undefined): string {
  const value = (name ?? "").trim().toLowerCase();
  return ALIASES[value] ?? value;
}
