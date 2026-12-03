/**
 * Shiki theme derived from the dark tokens in packages/ui/src/styles/tokens.css.
 * Mostly ink on panel; three quiet hues from the space palette carry the syntax.
 * Yellow stays reserved for marking, so it never appears here.
 */
const t = {
  bg: "#141516", // --bg-panel (dark)
  fg: "#f2f2ef", // --fg
  muted: "#a4a5a0", // --fg-muted
  subtle: "#8a8b86", // between --fg-muted and --fg-subtle, AA on --bg-panel
  sky: "#8dbdf0", // --space-sky, lifted for contrast
  moss: "#93c9a2", // --space-moss, lifted
  coral: "#f4a07e", // --space-coral, lifted
  line: "#2a2b2f", // --bg-active
};

export const octavoTheme = {
  name: "octavo",
  type: "dark" as const,
  colors: {
    "editor.background": t.bg,
    "editor.foreground": t.fg,
    "editor.lineHighlightBackground": t.line,
  },
  settings: [
    { settings: { foreground: t.fg, background: t.bg } },
    { scope: ["comment", "punctuation.definition.comment"], settings: { foreground: t.subtle, fontStyle: "italic" } },
    {
      scope: ["keyword", "storage", "storage.type", "keyword.control", "keyword.operator.new", "support.type.property-name.json"],
      settings: { foreground: t.sky },
    },
    { scope: ["string", "string.quoted", "markup.inline.raw"], settings: { foreground: t.moss } },
    { scope: ["constant.numeric", "constant.language", "constant.other", "support.constant"], settings: { foreground: t.coral } },
    { scope: ["entity.name.function", "support.function", "meta.function-call"], settings: { foreground: t.fg } },
    { scope: ["variable.other.env", "variable.other.constant", "entity.name.tag", "entity.name.type"], settings: { foreground: t.fg, fontStyle: "" } },
    { scope: ["punctuation", "meta.brace", "keyword.operator"], settings: { foreground: t.muted } },
    { scope: ["variable.parameter", "variable.other.readwrite"], settings: { foreground: t.fg } },
    { scope: ["entity.other.attribute-name", "support.type.property-name"], settings: { foreground: t.sky } },
    { scope: ["markup.heading"], settings: { foreground: t.fg, fontStyle: "bold" } },
  ],
};
