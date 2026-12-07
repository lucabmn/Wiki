import { invalid } from "./errors.ts";

/** What a redacted secret is replaced with. */
export const REDACTED = "[redacted]";

export type Redaction = {
  text: string;
  /** Secrets replaced, plus `<private>` blocks removed. */
  count: number;
};

/*
 * Every pattern runs in linear time: quantifiers are bounded, and a token may not start right after a
 * character it could itself contain (look-behind), so a long run is tried from its start only.
 */

/** `<private>…</private>` is the person's way of saying "never store this"; an unclosed tag runs to the end. */
const PRIVATE_BLOCK = /<private>[\s\S]*?(?:<\/private>|$)/gi;

const PEM_PRIVATE_KEY =
  /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----|$)/g;

const NOT_AFTER_TOKEN = "(?<![A-Za-z0-9_-])";
const NOT_BEFORE_TOKEN = "(?![A-Za-z0-9_-])";
const token = (body: string) => new RegExp(`${NOT_AFTER_TOKEN}${body}${NOT_BEFORE_TOKEN}`, "g");

/** Formats with a fixed, unmistakable shape. Each match is replaced as a whole. */
const TOKEN_PATTERNS: RegExp[] = [
  PEM_PRIVATE_KEY,
  // AWS access key ids.
  token("(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}"),
  // GitHub tokens: classic (ghp_, gho_, ghu_, ghs_, ghr_) and fine-grained.
  token("gh[pousr]_[A-Za-z0-9]{36,255}"),
  token("github_pat_[A-Za-z0-9_]{22,255}"),
  // GitLab personal access tokens.
  token("glpat-[A-Za-z0-9_-]{20,64}"),
  // Google API keys.
  token("AIza[A-Za-z0-9_-]{35}"),
  // Slack tokens and incoming webhook URLs.
  token("xox[bpars]-[A-Za-z0-9-]{10,255}"),
  /https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9]{1,32}\/[A-Za-z0-9]{1,32}\/[A-Za-z0-9]{1,64}/g,
  // Stripe live secret and restricted keys.
  token("[sr]k_live_[A-Za-z0-9]{16,255}"),
  // JSON Web Tokens: base64url header and payload, both JSON objects ("eyJ" = '{"').
  token("eyJ[A-Za-z0-9_-]{8,512}\\.eyJ[A-Za-z0-9_-]{8,8192}\\.[A-Za-z0-9_-]{8,1024}"),
];

/** OpenAI / Anthropic style keys: long, and with digits, unlike hyphenated words such as "sk-learn". */
const SK_KEY = token("sk-[A-Za-z0-9_-]{20,512}");

/** `Bearer <token>`: the token alone is replaced. */
const BEARER = /(?<![A-Za-z])(Bearer[ \t]{1,4})([A-Za-z0-9._~+/-]{20,4096}={0,2})(?![A-Za-z0-9._~+/=-])/gi;

/** `Basic <base64 of user:password>`: replaced only when it really decodes to `user:password`. */
const BASIC = /(?<![A-Za-z])(Basic[ \t]{1,4})([A-Za-z0-9+/]{8,1024}={0,2})(?![A-Za-z0-9+/=])/g;

/** The password in `scheme://user:password@host`; user and host stay. */
const URL_PASSWORD =
  /(?<![A-Za-z0-9+.-])([A-Za-z][A-Za-z0-9+.-]{1,19}:\/\/[^\s:@/?#]{1,128}:)([^\s@/?#]{1,256})@/g;

/**
 * Words that make a key name a secret's name, anywhere in it (`DB_PASSWORD`, `clientSecret`, `API key`).
 * Longest first, so "password" wins over "pass".
 */
const KEY_WORD =
  /passphrase|passwort|password|passwd|kennwort|secret|token|api[ _-]?key|private[ _-]?key|pass|pwd/gi;

/** Short words count only as a whole part of the key: `DB_PASS`, `dbPwd`, not "compass" or "passport". */
const WHOLE_PART_ONLY = new Set(["pass", "pwd"]);
/** Common words that merely start like a key word. */
const NOT_A_KEY = /^(?:tokeni[sz]|secretar|secretion)/i;
const PASSWORD_WORDS = /pass|pwd|kennwort/i;

const KEY_CHAR = /[A-Za-z0-9_.-]/;
const MAX_KEY = 64;
const MAX_VALUE = 4096;
/** Characters that end a value: whitespace, quotes, and what closes Markdown, HTML or a query parameter. */
const VALUE_END = /[\s"'`&<>)\]]/;

const isUpper = (c: string | undefined) => c !== undefined && c >= "A" && c <= "Z";
const isLower = (c: string | undefined) => c !== undefined && c >= "a" && c <= "z";
const isDigit = (c: string | undefined) => c !== undefined && c >= "0" && c <= "9";

/** Whether `text[start, end)` is a whole part of a key name: separators, camelCase or the key's ends. */
function isWholePart(text: string, start: number, end: number, keyStart: number, keyEnd: number): boolean {
  const before = text[start - 1];
  const first = text[start];
  const last = text[end - 1];
  const after = text[end];
  const leftOk =
    start === keyStart ||
    before === "_" ||
    before === "-" ||
    before === "." ||
    (isUpper(first) && !isUpper(before));
  const rightOk =
    end === keyEnd ||
    after === "_" ||
    after === "-" ||
    after === "." ||
    isDigit(after) ||
    (isUpper(after) && isLower(last));
  return leftOk && rightOk;
}

/** Words as prose writes them: "mindestens", "Required", "REQUIRED", "GitHub-Actions", "Zwei-Faktor". */
const PROSE_WORD = /^[\p{L}]{1,64}(?:[-'’][\p{L}]{1,64}){0,8}$/u;
/** A product name that starts with a digit: "1Password", "3Com". */
const DIGIT_NAME = /^\d\p{Lu}\p{Ll}{2,32}$/u;
const VERSION = /^v?\d{1,6}(?:\.\d{1,6}){1,3}(?:[-+][0-9A-Za-z.-]{1,32})?$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
/** `${DB_PASSWORD}`, `{{ secret }}`, `%TOKEN%`, `********`, `xxxxxxxx`: references and masks, not values. */
const PLACEHOLDER =
  /^(?:\$\{?[A-Za-z_][A-Za-z0-9_]{0,64}\}?|\{\{.{0,128}\}\}|%[A-Za-z_][A-Za-z0-9_]{0,64}%|(.)\1{3,})$/;

/** Values that look like a secret: digits or symbols in something that is not prose, a date or a version. */
function looksLikeSecretValue(value: string, passwordKey: boolean): boolean {
  if (value.length < (passwordKey ? 6 : 8)) return false;
  if (value.toLowerCase().startsWith("[redacted")) return false;
  if (PROSE_WORD.test(value) || DIGIT_NAME.test(value)) return false;
  return !VERSION.test(value) && !DATE_TIME.test(value) && !PLACEHOLDER.test(value);
}

/**
 * `password: …`, `DB_PASS=…`, `"clientSecret": "…"`, `API key: …`: the value alone is replaced. Finds the key
 * words, then reads the key name and the value around them by hand, each within a fixed length.
 */
function redactKeyValues(text: string): Redaction {
  const ranges: Array<[number, number]> = [];
  KEY_WORD.lastIndex = 0;
  for (let match = KEY_WORD.exec(text); match; match = KEY_WORD.exec(text)) {
    const wordStart = match.index;
    const wordEnd = wordStart + match[0].length;
    let keyStart = wordStart;
    while (keyStart > 0 && wordStart - keyStart < MAX_KEY && KEY_CHAR.test(text[keyStart - 1] ?? ""))
      keyStart--;
    let keyEnd = wordEnd;
    while (keyEnd < text.length && keyEnd - wordEnd < MAX_KEY && KEY_CHAR.test(text[keyEnd] ?? "")) keyEnd++;
    // Continue after this key name either way: every character is looked at a bounded number of times.
    KEY_WORD.lastIndex = Math.max(keyEnd, wordEnd);
    if (keyStart > 0 && KEY_CHAR.test(text[keyStart - 1] ?? "")) continue; // longer than a key name
    const word = match[0].toLowerCase();
    if (WHOLE_PART_ONLY.has(word) && !isWholePart(text, wordStart, wordEnd, keyStart, keyEnd)) continue;
    if (NOT_A_KEY.test(text.slice(wordStart, wordStart + 12))) continue;

    // Separator: optional closing quote or **, a few spaces, `:` or `=`, then **, spaces and an opening quote.
    let i = keyEnd;
    if (text[i] === '"' || text[i] === "'") i++;
    if (text.startsWith("**", i)) i += 2;
    for (let n = 0; n < 4 && (text[i] === " " || text[i] === "\t"); n++) i++;
    if (text[i] !== ":" && text[i] !== "=") continue;
    i++;
    if (text.startsWith("**", i)) i += 2;
    for (let n = 0; n < 4 && (text[i] === " " || text[i] === "\t"); n++) i++;
    if (text[i] === '"' || text[i] === "'" || text[i] === "`") i++;
    const valueStart = i;
    // Links and paths are not secrets, but may carry keys of their own (`?token=…`): look inside them.
    if (/^(?:https?:\/\/|~?\.{0,2}\/|[A-Za-z]:\\)/i.test(text.slice(valueStart, valueStart + 8))) continue;
    // Already redacted by an earlier pass: skip the marker, look for keys after it.
    if (text.slice(valueStart, valueStart + 9).toLowerCase() === "[redacted") {
      KEY_WORD.lastIndex = Math.max(KEY_WORD.lastIndex, valueStart + 9);
      continue;
    }
    while (i < text.length && i - valueStart < MAX_VALUE && !VALUE_END.test(text[i] ?? "")) i++;
    // Sentence punctuation after the value stays.
    let valueEnd = i;
    while (valueEnd > valueStart && ".,;:".includes(text[valueEnd - 1] ?? "")) valueEnd--;
    const value = text.slice(valueStart, valueEnd);
    if (!looksLikeSecretValue(value, PASSWORD_WORDS.test(word))) {
      // A rejected value (prose, a version, a date, a placeholder) holds no key of its own: never read it
      // again, so each character is scanned a bounded number of times.
      KEY_WORD.lastIndex = Math.max(KEY_WORD.lastIndex, i);
      continue;
    }
    ranges.push([valueStart, valueEnd]);
    KEY_WORD.lastIndex = Math.max(KEY_WORD.lastIndex, i);
  }
  if (!ranges.length) return { text, count: 0 };
  let out = "";
  let at = 0;
  for (const [start, end] of ranges) {
    out += text.slice(at, start) + REDACTED;
    at = end;
  }
  return { text: out + text.slice(at), count: ranges.length };
}

/** IBAN length per country (ISO 13616 registry); other country codes are not treated as IBANs. */
const IBAN_LENGTH: Record<string, number> = {
  AD: 24,
  AE: 23,
  AL: 28,
  AT: 20,
  AZ: 28,
  BA: 20,
  BE: 16,
  BG: 22,
  BH: 22,
  BR: 29,
  BY: 28,
  CH: 21,
  CR: 22,
  CY: 28,
  CZ: 24,
  DE: 22,
  DK: 18,
  DO: 28,
  EE: 20,
  EG: 29,
  ES: 24,
  FI: 18,
  FO: 18,
  FR: 27,
  GB: 22,
  GE: 22,
  GI: 23,
  GL: 18,
  GR: 27,
  GT: 28,
  HR: 21,
  HU: 28,
  IE: 22,
  IL: 23,
  IQ: 23,
  IS: 26,
  IT: 27,
  JO: 30,
  KW: 30,
  KZ: 20,
  LB: 28,
  LC: 32,
  LI: 21,
  LT: 20,
  LU: 20,
  LV: 21,
  MC: 27,
  MD: 24,
  ME: 22,
  MK: 19,
  MR: 27,
  MT: 31,
  MU: 30,
  NL: 18,
  NO: 15,
  PK: 24,
  PL: 28,
  PS: 29,
  PT: 25,
  QA: 29,
  RO: 24,
  RS: 22,
  SA: 24,
  SC: 31,
  SE: 24,
  SI: 19,
  SK: 24,
  SM: 27,
  ST: 25,
  SV: 28,
  TL: 23,
  TN: 24,
  TR: 26,
  UA: 29,
  VA: 22,
  VG: 24,
  XK: 20,
};

const ALNUM = /[\p{L}\p{N}]/u;
const isAlnum = (c: string | undefined) => c !== undefined && ALNUM.test(c);
const isAsciiAlnum = (c: string | undefined) =>
  c !== undefined && ((c >= "0" && c <= "9") || (c >= "A" && c <= "Z") || (c >= "a" && c <= "z"));

/** ISO 7064 mod 97-10 over the rearranged IBAN, digit by digit (no big integers). */
function ibanChecksumOk(iban: string): boolean {
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let rest = 0;
  for (const c of rearranged) {
    const value = c >= "0" && c <= "9" ? c.charCodeAt(0) - 48 : c.charCodeAt(0) - 55;
    rest = value > 9 ? (rest * 100 + value) % 97 : (rest * 10 + value) % 97;
  }
  return rest === 1;
}

const IBAN_START = /(?<![\p{L}\p{N}])[A-Za-z]{2}\d{2}/gu;

/** Separators people put between digit groups: space, no-break spaces, hyphen, dot (cards only). */
const GROUP_SEPARATORS = new Set([" ", " ", " ", "-", "."]);

/**
 * IBANs, written compact or in groups separated by single spaces, no-break spaces or hyphens, that pass the
 * country length and the mod-97 check. Each start reads at most the country's length (plus separators)
 * ahead: linear.
 */
function ibanRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  IBAN_START.lastIndex = 0;
  for (let match = IBAN_START.exec(text); match; match = IBAN_START.exec(text)) {
    const start = match.index;
    const country = text.slice(start, start + 2).toUpperCase();
    const length = IBAN_LENGTH[country];
    if (!length) continue;
    let chars = country + text.slice(start + 2, start + 4);
    let i = start + 4;
    while (chars.length < length && i < text.length) {
      if (GROUP_SEPARATORS.has(text[i] ?? "") && text[i] !== "." && isAsciiAlnum(text[i + 1])) i++;
      if (!isAsciiAlnum(text[i])) break;
      chars += (text[i] as string).toUpperCase();
      i++;
    }
    if (chars.length !== length || isAlnum(text[i])) continue;
    if (!ibanChecksumOk(chars)) continue;
    ranges.push([start, i]);
    IBAN_START.lastIndex = i;
  }
  return ranges;
}

function luhnOk(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

/** Card networks by number prefix and length: what makes a Luhn-valid digit string a card number. */
function cardBrandOk(digits: string): boolean {
  const n = digits.length;
  const p2 = Number(digits.slice(0, 2));
  const p3 = Number(digits.slice(0, 3));
  const p4 = Number(digits.slice(0, 4));
  const p6 = Number(digits.slice(0, 6));
  if (digits[0] === "4") return n === 13 || n === 16 || n === 19; // Visa
  if ((p2 >= 51 && p2 <= 55) || (p4 >= 2221 && p4 <= 2720)) return n === 16; // Mastercard
  if (p2 === 34 || p2 === 37) return n === 15; // American Express
  if (p4 === 6011 || p2 === 65 || (p3 >= 644 && p3 <= 649) || (p6 >= 622126 && p6 <= 622925))
    return n >= 16 && n <= 19; // Discover
  if (p4 >= 3528 && p4 <= 3589) return n >= 16 && n <= 19; // JCB
  if ((p3 >= 300 && p3 <= 305) || p2 === 36 || p2 === 38 || p2 === 39) return n >= 14 && n <= 19; // Diners
  if (p2 === 62) return n >= 16 && n <= 19; // UnionPay
  if (p2 === 50 || (p2 >= 56 && p2 <= 69)) return n >= 13 && n <= 19; // Maestro
  return false;
}

/** How card numbers are grouped when written with separators: 4-4-4-4(-3), Amex 4-6-5, Diners 4-6-4. */
function cardGroupingOk(lengths: number[]): boolean {
  if (lengths.length === 1) return true;
  const shape = lengths.join("-");
  if (shape === "4-6-5" || shape === "4-6-4") return true;
  const last = lengths.at(-1) ?? 0;
  return lengths.slice(0, -1).every((l) => l === 4) && last >= 1 && last <= 4;
}

/**
 * Digit groups separated by one space, no-break space, hyphen or dot, not glued to letters, digits, a leading
 * `+` (phones) or an identifier (`TICKET-…`, `v4.…`).
 */
const DIGIT_RUN = /(?<![\p{L}\p{N}+]|[\p{L}\p{N}][-_./])\d{1,19}(?:[   .-]\d{1,19}){0,7}/gu;

/** Words that say the next number is a card. */
const CARD_WORD =
  /(?<!\p{L})(?:(?:kredit)?karte|card|credit|debit|visa|mastercard|amex|american express|discover|jcb|diners|maestro|unionpay)\p{L}*|(?<!\p{L})(?:cc|pan)(?!\p{L})/giu;
/** Words that say the next number is some other identifier (order, invoice, barcode, customer, ...). */
const ID_WORD =
  /(?<!\p{L})(?:(?:order|bestell|auftrag|invoice|rechnung|ticket|tracking|sendung|artikel|kunden|customer|vertrag|referenz|reference|barcode)\p{L}*|(?:ean|gtin|isbn|upc|sku|ref|id|nr|no)(?!\p{L}))/giu;
const KEYWORD_WINDOW = 40;

/** End of the last match of a global pattern in a short text, or -1. */
function lastMatchEnd(pattern: RegExp, text: string): number {
  let end = -1;
  pattern.lastIndex = 0;
  for (let m = pattern.exec(text); m; m = pattern.exec(text)) end = m.index + m[0].length;
  return end;
}

/** Which kind of word stands closest before a number: a card word or an identifier word. */
function keywordBefore(text: string, start: number): { card: boolean; id: boolean } {
  const before = text.slice(Math.max(0, start - KEYWORD_WINDOW), start);
  const card = lastMatchEnd(CARD_WORD, before);
  const id = lastMatchEnd(ID_WORD, before);
  return { card: card >= 0 && card >= id, id: id > card };
}

/**
 * Whether a span of digits counts as a card number by how it is written. A number grouped like a printed
 * card, or a compact 15-digit Amex or 16-digit Visa, Mastercard or Discover number, counts unless an
 * identifier word stands right before it. Anything else (13-digit EAN-like runs, other compact lengths)
 * counts only right after a card word.
 */
function cardShapeOk(digits: string, groups: number, near: { card: boolean; id: boolean }): boolean {
  if (near.card) return true;
  if (near.id) return false;
  if (groups > 1) return true;
  const n = digits.length;
  const p2 = Number(digits.slice(0, 2));
  const p4 = Number(digits.slice(0, 4));
  if (n === 15) return p2 === 34 || p2 === 37;
  if (n === 16) {
    return (
      digits[0] === "4" || (p2 >= 51 && p2 <= 55) || (p4 >= 2221 && p4 <= 2720) || p4 === 6011 || p2 === 65
    );
  }
  return false;
}

/**
 * Payment card numbers: 13 to 19 digits, compact or grouped as cards are printed, with a known network
 * prefix and a valid Luhn check digit, written like a card (see `cardShapeOk`). Order numbers, barcodes,
 * phone numbers and dates fail one of these. Every run of digit groups is looked at once, trying its (at
 * most 36) contiguous group spans, with one fixed-size look back for keywords: linear.
 */
function cardRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  DIGIT_RUN.lastIndex = 0;
  for (let match = DIGIT_RUN.exec(text); match; match = DIGIT_RUN.exec(text)) {
    const run = match[0];
    if (run.length < 13) continue;
    const groups: Array<{ start: number; digits: string; sep: string }> = [];
    const groupPattern = /\d+/g;
    for (let g = groupPattern.exec(run); g; g = groupPattern.exec(run)) {
      groups.push({ start: match.index + g.index, digits: g[0], sep: run[g.index - 1] ?? "" });
    }
    const runEnd = match.index + run.length;
    const near = keywordBefore(text, match.index);
    let from = 0;
    while (from < groups.length) {
      let found: [number, number] | null = null;
      for (let to = groups.length - 1; to >= from && !found; to--) {
        const span = groups.slice(from, to + 1);
        const digits = span.map((g) => g.digits).join("");
        if (digits.length < 13 || digits.length > 19) continue;
        // One kind of separator inside a card number.
        if (span.slice(1).some((g) => g.sep !== span[1]?.sep)) continue;
        const last = span.at(-1) as { start: number; digits: string };
        const end = last.start + last.digits.length;
        if (end === runEnd && isAlnum(text[end])) continue;
        if (!cardGroupingOk(span.map((g) => g.digits.length))) continue;
        if (!cardBrandOk(digits) || !luhnOk(digits)) continue;
        if (!cardShapeOk(digits, span.length, near)) continue;
        found = [span[0]?.start ?? 0, end];
        from = to + 1;
      }
      if (found) ranges.push(found);
      else from++;
    }
  }
  return ranges;
}

/** Replaces the ranges (sorted, not overlapping) with `[redacted]`. */
function replaceRanges(text: string, ranges: Array<[number, number]>): string {
  let out = "";
  let at = 0;
  for (const [start, end] of ranges) {
    out += text.slice(at, start) + REDACTED;
    at = end;
  }
  return out + text.slice(at);
}

/** Whether base64 decodes to `user:password` (printable, with a colon). */
function isBasicCredential(encoded: string): boolean {
  try {
    const decoded = atob(encoded);
    return /^[\x20-\x7e]{1,255}:[\x20-\x7e]{1,255}$/.test(decoded);
  } catch {
    return false;
  }
}

/**
 * Finds high-confidence secrets in text and replaces them with `[redacted]`; `<private>` blocks are removed
 * entirely. Deterministic, pure and linear in the length of the text: no model, no network.
 */
export function redactSecrets(input: string): Redaction {
  let count = 0;
  let text = input.replace(PRIVATE_BLOCK, () => {
    count++;
    return "";
  });
  for (const pattern of TOKEN_PATTERNS) {
    text = text.replace(pattern, () => {
      count++;
      return REDACTED;
    });
  }
  text = text.replace(SK_KEY, (match) => {
    if (!/\d/.test(match)) return match;
    count++;
    return REDACTED;
  });
  text = text.replace(URL_PASSWORD, (match, prefix: string, password: string) => {
    if (password.startsWith(REDACTED) || PLACEHOLDER.test(password)) return match;
    count++;
    return `${prefix}${REDACTED}@`;
  });
  text = text.replace(BEARER, (match, prefix: string, value: string) => {
    if (!/\d/.test(value)) return match;
    count++;
    return `${prefix}${REDACTED}`;
  });
  text = text.replace(BASIC, (match, prefix: string, value: string) => {
    if (!isBasicCredential(value)) return match;
    count++;
    return `${prefix}${REDACTED}`;
  });
  // Payment data: bank accounts and card numbers, each only when its check digits are right.
  const ibans = ibanRanges(text);
  if (ibans.length) {
    text = replaceRanges(text, ibans);
    count += ibans.length;
  }
  const cards = cardRanges(text);
  if (cards.length) {
    text = replaceRanges(text, cards);
    count += cards.length;
  }
  const keyValues = redactKeyValues(text);
  return { text: keyValues.text, count: count + keyValues.count };
}

/** Whether text still says anything once redaction markers, Markdown and punctuation are gone. */
export function hasMeaningfulText(text: string): boolean {
  return /[\p{L}\p{N}]/u.test(text.split(REDACTED).join(" "));
}

export const NOTHING_LEFT =
  "Nothing is left to remember once the secrets are removed: Octavo never stores passwords, keys or tokens. " +
  "Remember what the secret is for and where the person keeps it (for example their password manager), without the value.";

/**
 * Redacts what an AI client writes into a memory entry. Throws when a part that had secrets says nothing
 * once they are gone, so no empty entry is stored.
 */
export function redactMemoryWrite(input: { title?: string | undefined; markdown?: string | undefined }) {
  const title = input.title === undefined ? undefined : redactSecrets(input.title);
  const markdown = input.markdown === undefined ? undefined : redactSecrets(input.markdown);
  const count = (title?.count ?? 0) + (markdown?.count ?? 0);
  if (
    (title?.count && !hasMeaningfulText(title.text)) ||
    (markdown?.count && !hasMeaningfulText(markdown.text))
  ) {
    throw invalid("memory.nothing_left", NOTHING_LEFT, { redacted: count });
  }
  return { title: title?.text, markdown: markdown?.text, count };
}
