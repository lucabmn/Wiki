/** Words too common to mean anything in a wiki query (English and German). Kept short on purpose. */
const STOPWORDS = new Set(
  (
    "a about also an and any are as at be by can could do does did for from get got has have how i if in is it its " +
    "just many may me might much must my need of on " +
    "or our should so that the their then there this to was we what when where which who why will with would you " +
    "your " +
    "aber als am an auf aus bei beim bin bis da das dass dem den der des die du ein eine einem einen einer es " +
    "für gibt hab habe haben hat ich ihr im in ins ist ja kann man mich mir mit muss nach nicht noch oder sich " +
    "viel viele " +
    "sie sind so soll tun und uns unser unsere vom von was welche welcher wenn wer wie wir wo zu zum zur"
  ).split(" "),
);

const WORD = /[\p{L}\p{N}]+/gu;

/** Lowercase without diacritics, so "Übersicht" and "ubersicht" compare equal. */
export function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/** Longest first. English and German inflections; terms are prefix-matched, so the stem finds every form. */
const SUFFIXES = ["ungen", "ings", "ing", "ung", "es", "ed", "en", "er", "s", "e"];

/**
 * A deliberately light stemmer for prefix matching: "stops" → "stop" (finds "stopped"), "Entwickler" →
 * "entwickl" (finds "Entwicklung"), "stopped" → "stop" (a doubled consonant before the suffix is undone,
 * except l, s, z and f: "stalled" → "stall"). Words under five letters and stems under four letters stay as
 * they are.
 */
export function stem(word: string): string {
  if (word.length < 5 || /\d/.test(word)) return word;
  for (const suffix of SUFFIXES) {
    if (word.endsWith(suffix) && word.length - suffix.length >= 4) {
      const base = word.slice(0, -suffix.length);
      return base.length > 4 && /([^aeiouylszf])\1$/.test(base) ? base.slice(0, -1) : base;
    }
  }
  return word;
}

/**
 * Distinct meaningful terms of a query (lowercase, stemmed), in order. Falls back to all words when every
 * word is a stopword.
 */
export function queryTerms(query: string): string[] {
  const words = [...new Set((query.match(WORD) ?? []).map((w) => w.toLowerCase()))];
  const meaningful = words.filter((w) => !STOPWORDS.has(w) && (w.length > 1 || /\d/.test(w)));
  return [...new Set((meaningful.length ? meaningful : words).map(stem))].slice(0, 12);
}

/**
 * Character ranges [start, end) of words in `text` that start with one of the query terms
 * (case- and accent-insensitive). Short terms (< 4 characters) must match a whole word.
 */
export function highlightRanges(text: string, terms: string[]): Array<[number, number]> {
  const folded = terms.map(fold).filter(Boolean);
  if (!folded.length) return [];
  const ranges: Array<[number, number]> = [];
  for (const match of text.matchAll(WORD)) {
    const word = fold(match[0]);
    const hit = folded.some((t) => (t.length < MIN_PREFIX_LENGTH ? word === t : word.startsWith(t)));
    if (hit) ranges.push([match.index, match.index + match[0].length]);
  }
  return ranges;
}

/** Terms shorter than this match whole words only: "hil" must not find "Fernhill". */
const MIN_PREFIX_LENGTH = 4;

/**
 * Characters that carry meaning in to_tsquery syntax are removed; terms of four characters or more become
 * prefix matches, shorter ones match whole words.
 */
export function prefixTsQuery(terms: string[]): string | null {
  const parts = tsTerms(terms);
  return parts.length ? parts.join(" | ") : null;
}

const tsTerms = (terms: string[]) =>
  terms
    .map((t) => t.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter(Boolean)
    .map((t) => (t.length >= MIN_PREFIX_LENGTH ? `${t}:*` : t));

/** Larger tsqueries cost more to evaluate per row than they filter out (measured at 25k chunks). */
const MAX_TSQUERY_GROUPS = 70;

const binomial = (n: number, k: number) => {
  let result = 1;
  for (let i = 1; i <= k; i++) result = (result * (n - k + i)) / i;
  return result;
};

/**
 * A `to_tsquery` text matching text that contains at least `k` of the terms (fewer when that would need
 * more than MAX_TSQUERY_GROUPS groups): the OR of every k-term AND. The full-text index answers it in one
 * scan, so "half of the terms of a long question" does not mean scoring every chunk with any one of them.
 */
export function atLeastTsQuery(terms: string[], atLeast: number): string | null {
  const parts = tsTerms(terms);
  if (!parts.length) return null;
  let k = Math.min(atLeast, parts.length);
  while (k > 1 && binomial(parts.length, k) > MAX_TSQUERY_GROUPS) k--;
  if (k <= 1) return parts.join(" | ");
  const groups: string[] = [];
  const pick = (from: number, chosen: string[]) => {
    if (chosen.length === k) {
      groups.push(`(${chosen.join(" & ")})`);
      return;
    }
    for (let i = from; i <= parts.length - (k - chosen.length); i++)
      pick(i + 1, [...chosen, parts[i] as string]);
  };
  pick(0, []);
  return groups.join(" | ");
}

/**
 * Words in the query that look like identifiers: error codes, commands, file names, addresses and acronyms
 * ("E122", "wg-quick", "rust-toolchain.toml", "privacy@fernhill.example", "KTLO"). They are matched exactly
 * and weigh more than ordinary words: a page that contains one is almost always what was meant. Hyphenated
 * capitalised words are German compounds ("Grower-Dashboard", "E-Mail"), not identifiers.
 */
export function identifierTokens(query: string): string[] {
  const tokens = query
    .split(/[\s,;:!?()"'[\]{}]+/)
    .map((t) => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter(
      (t) =>
        t.length >= 2 &&
        (/\p{L}.*\d|\d.*\p{L}/u.test(t) ||
          /[\p{L}\p{N}][_@/.\-+][\p{L}\p{N}/]/u.test(t) ||
          /^\p{Lu}{2,6}s?$/u.test(t)) &&
        !/^\p{Lu}\p{Ll}*(-\p{Lu}\p{Ll}*)+$/u.test(t),
    );
  return [...new Set(tokens)].slice(0, 6);
}
