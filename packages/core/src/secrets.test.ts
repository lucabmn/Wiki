import { describe, expect, it } from "vite-plus/test";
import { hasMeaningfulText, REDACTED, redactSecrets } from "./secrets.ts";

// Built at runtime so secret scanners do not flag the test file itself.
const fake = (prefix: string, length: number, alphabet = "aB3dE5fG7hJ9kL2mN4pQ6rS8tU0vW1xY") =>
  prefix + Array.from({ length }, (_, i) => alphabet[(i * 7) % alphabet.length]).join("");

describe("redactSecrets", () => {
  it.each([
    ["AWS access key id", `key ${fake("AKIA", 16, "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567")} here`],
    ["GitHub classic token", `use ${fake("ghp_", 36)} for CI`],
    ["GitHub OAuth token", fake("gho_", 36)],
    ["GitHub server token", fake("ghs_", 40)],
    ["GitHub fine-grained token", fake("github_pat_", 60)],
    ["Slack bot token", `${fake("xoxb-", 12, "0123456789")}-${fake("", 24)}`],
    ["OpenAI key", fake("sk-proj-", 40)],
    ["Anthropic key", fake("sk-ant-api03-", 60)],
    ["Stripe live key", fake("sk_live_", 24)],
    ["JWT", `${fake("eyJ", 20)}.${fake("eyJ", 40)}.${fake("", 43)}`],
  ])("replaces a %s", (_, text) => {
    const result = redactSecrets(text);
    expect(result.count).toBe(1);
    expect(result.text).toContain(REDACTED);
    expect(result.text).not.toMatch(/AKIA|gh[pos]_|github_pat_|xoxb-|sk-|sk_live|eyJ/);
  });

  it("replaces PEM private key blocks, also unterminated ones", () => {
    const pem = `-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA${fake("", 64)}\n-----END RSA PRIVATE KEY-----`;
    expect(redactSecrets(`Server key:\n${pem}\nDone.`)).toEqual({
      text: `Server key:\n${REDACTED}\nDone.`,
      count: 1,
    });
    expect(redactSecrets(`-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXk${fake("", 40)}`).text).toBe(
      REDACTED,
    );
    // Public keys and certificates are not secrets.
    const cert = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----";
    expect(redactSecrets(cert)).toEqual({ text: cert, count: 0 });
  });

  it("keeps the label of Bearer tokens and key-value pairs, replacing only the value", () => {
    expect(redactSecrets(`Authorization: Bearer ${fake("", 32)}`).text).toBe(
      `Authorization: Bearer ${REDACTED}`,
    );
    expect(redactSecrets("password: Sommer2024!").text).toBe(`password: ${REDACTED}`);
    expect(redactSecrets("Passwort = hunter2hunter2").text).toBe(`Passwort = ${REDACTED}`);
    expect(redactSecrets("DB_PASSWORD=s3cr3t-Value").text).toBe(`DB_PASSWORD=${REDACTED}`);
    expect(redactSecrets(`{"client_secret": "a8f3k2l9q0w1"}`).text).toBe(`{"client_secret": "${REDACTED}"}`);
    expect(redactSecrets("api-key: 9f8e7d6c5b4a").text).toBe(`api-key: ${REDACTED}`);
    expect(redactSecrets("**Token:** abcd1234efgh").text).toBe(`**Token:** ${REDACTED}`);
    expect(redactSecrets("https://x.test/cb?token=a1b2c3d4e5f6&x=1").text).toBe(
      `https://x.test/cb?token=${REDACTED}&x=1`,
    );
  });

  it("drops <private> blocks entirely, including an unclosed one", () => {
    expect(redactSecrets("Keep this. <private>my PIN is 4711</private> And this.")).toEqual({
      text: "Keep this.  And this.",
      count: 1,
    });
    expect(redactSecrets("A <PRIVATE>x</PRIVATE> b <private>y")).toEqual({ text: "A  b ", count: 2 });
  });

  it("counts every secret and never redacts twice", () => {
    const key = fake("sk-ant-api03-", 50);
    const result = redactSecrets(`api_key: ${key}\nsecret = ${fake("", 20)}`);
    expect(result.count).toBe(2);
    expect(result.text).toBe(`api_key: ${REDACTED}\nsecret = ${REDACTED}`);
  });

  it.each([
    "Das Passwort: mindestens zwölf Zeichen, eine Zahl und ein Sonderzeichen.",
    "Passwort: Zwei-Faktor-Authentifizierung ist Pflicht.",
    "Password: REQUIRED for every account; rotate it every 90 days.",
    "Secret: Santa is on the 19th.",
    "The token: refreshing happens automatically every hour.",
    "Token: 2026-12-01 is when the old tokens expire.",
    "API key: see https://platform.example.com/account/keys for where to create one.",
    "Mara uses a password manager (Bitwarden) and never shares secrets by email.",
    "She is the bearer of bad news; Bearer authentication is described in the API guide.",
    "Ask Jonas: the deploy token lives in the vault, not in the repo.",
    "Wir nutzen sk-learn und scikit-learn-Modelle für die Auswertung.",
    "Die Rechnung ist fällig: Zahlung bis 15.12., Betrag 1.800 Euro pro Roboter.",
    "Call eyJ… what? It is the start of every JWT, nothing more.",
    "The AKIA prefix marks AWS access key ids.",
    "Release cadence: weekly; next train on 2026-12-09, owner Jonas.",
  ])("leaves prose alone: %s", (text) => {
    expect(redactSecrets(text)).toEqual({ text, count: 0 });
  });
});

describe("redactSecrets: key names, URLs and headers", () => {
  it.each([
    [
      "aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
      `aws_secret_access_key = ${REDACTED}`,
    ],
    ["SECRET_KEY=django-insecure-8f7d2k1m9q0w3e4r", `SECRET_KEY=${REDACTED}`],
    ["DB_PASS=Sommer2024!", `DB_PASS=${REDACTED}`],
    ["private_key: MIIEvQIBADANBgkqhkiG9w0", `private_key: ${REDACTED}`],
    ["clientSecret: abcd1234efgh", `clientSecret: ${REDACTED}`],
    ["accessToken: ya29.a0AfH6SMBx9", `accessToken: ${REDACTED}`],
    [`{"privateKey": "k3y-M4t3r1al/xyz"}`, `{"privateKey": "${REDACTED}"}`],
    ["dbPwd=Winter2026", `dbPwd=${REDACTED}`],
    ["Kennwort: Sommer2024!", `Kennwort: ${REDACTED}`],
    ["API key: 9f8e7d6c5b4a3f2e", `API key: ${REDACTED}`],
    ["password: hunter2", `password: ${REDACTED}`],
    [
      "DATABASE_URL=postgres://admin:S3cretPass@db.internal:5432/app",
      `DATABASE_URL=postgres://admin:${REDACTED}@db.internal:5432/app`,
    ],
    ["Authorization: Basic dXNlcjpwYXNzd29yZA==", `Authorization: Basic ${REDACTED}`],
    [`maps ${fake("AIza", 35)} key`, `maps ${REDACTED} key`],
    [fake("glpat-", 20), REDACTED],
    [
      `hook https://hooks.slack.com/services/T0123ABCD/B0456EFGH/${fake("", 24)} done`,
      `hook ${REDACTED} done`,
    ],
  ])("%s", (input, expected) => {
    expect(redactSecrets(input).text).toBe(expected);
  });

  it("keeps the closing parts of Markdown and HTML around a redacted value", () => {
    expect(redactSecrets("[Link](https://x.test/cb?token=a1b2c3d4e5f6) danach").text).toBe(
      `[Link](https://x.test/cb?token=${REDACTED}) danach`,
    );
    expect(redactSecrets("<a href=x?token=a1b2c3d4e5f6>x</a>").text).toBe(
      `<a href=x?token=${REDACTED}>x</a>`,
    );
    expect(redactSecrets("Set password: Sommer2024!.").text).toBe(`Set password: ${REDACTED}.`);
  });

  it.each([
    "secret: 1Password",
    "token: v1.2.3-rc1",
    "token: GitHub-Actions",
    "token: 2026-11-30T14:00",
    "secret: 2026-11-30T14:00:00Z",
    "password: ${DB_PASSWORD}",
    "password: ********",
    "pwd: /home/mara/projects",
    "The compass: N12345678 is fine, passport: X1234567 too.",
    "tokenizer: cl100k_base",
    "Secretary: Anna-Lena",
    "postgres://admin@db.internal:5432/app",
    "Basic configuration: done in 2026",
    "Passwort-Manager: Bitwarden",
    "Mein Passwort ist geheim, sagt sie.",
  ])("leaves alone: %s", (text) => {
    expect(redactSecrets(text)).toEqual({ text, count: 0 });
  });
});

describe("redactSecrets performance", () => {
  const SIZE = 200_000;
  const uuids = (() => {
    const parts: string[] = [];
    for (let i = 0; parts.join("-").length < SIZE; i++) {
      const hex = (n: number) => (n >>> 0).toString(16).padStart(8, "0");
      parts.push(
        `${hex(i * 2654435761)}-${hex(i).slice(4)}-4${hex(i * 7).slice(5)}-a${hex(i * 13).slice(5)}-${hex(i * 31)}${hex(i).slice(4)}`,
      );
    }
    return parts.join("-").slice(0, SIZE);
  })();
  const snake = Array.from({ length: 20_000 }, (_, i) => `user_password_hash_value_${i}`)
    .join(" ")
    .slice(0, SIZE);
  const cases: Array<[string, string]> = [
    ["a_ repeated", "a_".repeat(SIZE / 2)],
    ["UUIDs joined by -", uuids],
    ["a long snake_case list", snake],
    ["JWT-like segments", `${"eyJ"}${"a".repeat(10)}-`.repeat(SIZE / 14).slice(0, SIZE)],
    ["key words with separators", "password=".repeat(SIZE / 9)],
    ["key words without separators", "token_".repeat(SIZE / 6)],
    ["URL values with keys", "token=https://x?token=".repeat(SIZE / 22)],
    ["spaces after a key", `secret${" ".repeat(SIZE)}`],
    ["sk- repeated", "sk-".repeat(SIZE / 3)],
    ["Bearer repeated", "Bearer ".repeat(SIZE / 7)],
    ["unterminated PEM blocks", "-----BEGIN PRIVATE KEY-----\n".repeat(SIZE / 28)],
    ["URL schemes", "a://b:".repeat(SIZE / 6)],
    ["rejected redaction markers", "token:[redacted".repeat(SIZE / 15)],
    ["redaction markers after keys", "password=[redacted] ".repeat(SIZE / 20)],
  ];

  it.each(cases)("is linear for %s (200k characters)", (_, input) => {
    const started = performance.now();
    redactSecrets(input);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("is linear for 400k characters of rejected redaction markers", () => {
    const input = "token:[redacted".repeat(400_000 / 15);
    const started = performance.now();
    redactSecrets(input);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe("hasMeaningfulText", () => {
  it("is false when only redaction markers, Markdown and punctuation remain", () => {
    expect(hasMeaningfulText(`${REDACTED}`)).toBe(false);
    expect(hasMeaningfulText(`- ${REDACTED}\n\n**${REDACTED}**: `)).toBe(false);
    expect(hasMeaningfulText(`password: ${REDACTED}`)).toBe(true);
    expect(hasMeaningfulText("Ä")).toBe(true);
  });
});

describe("redactSecrets: IBANs and payment cards", () => {
  it.each([
    ["German IBAN in groups", "Überweisung an DE89 3704 0044 0532 0130 00 bitte bis Freitag."],
    ["German IBAN compact", "IBAN: DE89370400440532013000"],
    ["British IBAN", "Pay GB82 WEST 1234 5698 7654 32 by Friday."],
    ["Dutch IBAN, lower case", "rekening nl91abna0417164300."],
    ["Austrian IBAN", "AT61 1904 3002 3457 3201"],
    ["Swiss IBAN", "Konto CH93 0076 2011 6238 5295 7, Zürich"],
    ["French IBAN with letters", "FR14 2004 1010 0505 0001 3M02 606"],
  ])("replaces a %s", (_, text) => {
    const result = redactSecrets(text);
    expect(result.count).toBe(1);
    expect(result.text).toContain(REDACTED);
    expect(result.text).not.toMatch(/\d{4} ?\d{4}/);
  });

  it.each([
    ["Visa in groups", "Card 4111 1111 1111 1111, exp 12/28"],
    ["Visa compact", "Karte 4012888888881881 nutzen"],
    ["Mastercard with hyphens", "MC 5555-5555-5555-4444."],
    ["Mastercard 2-series", "2223003122003222"],
    ["American Express 4-6-5", "Amex 3782 822463 10005"],
    ["Discover", "6011 1111 1111 1117"],
    ["JCB after a card word", "JCB card 3530111333300000"],
    ["Diners 14 digits", "Diners 30569309025904"],
    ["Visa with no-break spaces", "4111 1111 1111 1111"],
    ["Visa with narrow no-break spaces", "Karte 4111 1111 1111 1111"],
    ["Visa with dots", "4111.1111.1111.1111"],
    [
      "Mastercard compact after an order word but closer to a card word",
      "Bestellung bezahlt, Karte 5105105105105100",
    ],
    ["Visa 13 digits after a card word", "Kreditkarte: 4222222222222"],
  ])("replaces a %s", (_, text) => {
    const result = redactSecrets(text);
    expect(result.count).toBe(1);
    expect(result.text).toContain(REDACTED);
    expect(result.text).not.toMatch(/\d{4}[ -.  ]?\d{4}/);
  });

  it.each([
    ["German IBAN with hyphens", "DE89-3704-0044-0532-0130-00"],
    ["German IBAN with no-break spaces", "DE89 3704 0044 0532 0130 00"],
  ])("replaces a %s", (_, text) => {
    expect(redactSecrets(text)).toEqual({ text: REDACTED, count: 1 });
  });

  it("counts several in one text", () => {
    const result = redactSecrets("IBAN DE89 3704 0044 0532 0130 00 and card 4111 1111 1111 1111.");
    expect(result).toEqual({ text: `IBAN ${REDACTED} and card ${REDACTED}.`, count: 2 });
  });

  it.each([
    ["an IBAN with a wrong check digit", "DE88 3704 0044 0532 0130 00"],
    ["an IBAN of the wrong length", "DE89 3704 0044 0532 0130 0"],
    ["an IBAN glued to a word", "refDE89370400440532013000x"],
    ["a country code without an IBAN", "DE12 is the department code, AT01 the room."],
    ["a card number failing Luhn", "4111 1111 1111 1112"],
    ["an order number", "Order 1234567890123456 shipped on 2026-12-07."],
    ["an order number with a card-like prefix", "Bestellnummer 4000123456789011"],
    ["a German mobile number", "Ruf an: +49 151 23456789 oder 0151 23456789"],
    ["an international phone number", "+1 415 555 2671 4111"],
    ["dates and times", "2026-12-07 14:30, 07.12.2026, 2026-12-07T14:30:00Z"],
    ["a Unix timestamp in milliseconds", "created 1733580000000"],
    ["oddly grouped digits", "4111 11 1111 1111 11"],
    ["a version and a ticket id", "v4.111.1111 and TICKET-4111111111111111"],
    ["a sum of amounts", "Total: 4 111 111 EUR and 1 111 111 EUR"],
    ["an EAN-13 barcode that passes Luhn", "Artikel 4006381333924 im Lager"],
    ["a bare EAN-13 that passes Luhn", "4006381333924"],
    ["a 16-digit customer id starting with 5", "Kundennummer 5105105105105100"],
    ["a 16-digit id starting with 4", "ID: 4111111111111111"],
    ["a grouped tracking number", "Sendung 4111 1111 1111 1111"],
    ["a compact JCB-prefixed number without a card word", "3530111333300000"],
  ])("keeps %s", (_, text) => {
    expect(redactSecrets(text)).toEqual({ text, count: 0 });
  });

  const SIZE = 200_000;
  it.each([
    ["one long digit run", "4".repeat(SIZE)],
    ["digit groups", "4111 ".repeat(SIZE / 5)],
    ["hyphenated digit groups", "1234-".repeat(SIZE / 5)],
    ["single digits with spaces", "4 ".repeat(SIZE / 2)],
    ["card numbers back to back", "4111 1111 1111 1111 ".repeat(SIZE / 20)],
    ["IBAN starts", "DE89 ".repeat(SIZE / 5)],
    ["IBAN-like runs", "DE89370400440532013001 ".repeat(SIZE / 23)],
    ["letters and digits", "AB12".repeat(SIZE / 4)],
    ["dotted digit groups", "4111.".repeat(SIZE / 5)],
    ["no-break spaced groups", "4111 ".repeat(SIZE / 5)],
    ["card words before numbers", "card 4111 1111 1111 1111 order ".repeat(SIZE / 31)],
    ["hyphenated IBAN starts", "DE89-".repeat(SIZE / 5)],
  ])("is linear for %s (200k characters)", (_, input) => {
    const started = performance.now();
    redactSecrets(input);
    expect(performance.now() - started).toBeLessThan(500);
  });
});
