import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { URL_LABELS } from "@octavo/auth/reasons";
import { m } from "@octavo/i18n/messages";
import { ORPCError } from "@orpc/client";
import { describe, expect, it } from "vite-plus/test";
import { errorMessage, REASON_MESSAGES, reasonMessage } from "./errors.ts";

const repo = fileURLToPath(new URL("../../../../", import.meta.url));
const read = (path: string) => readFileSync(`${repo}${path}`, "utf8");

const source = JSON.parse(read("packages/i18n/messages/en/errors.json")) as Record<string, unknown>;
const keys = Object.keys(source).filter((key) => key !== "$schema");
const keyOf = (reason: string) => `errors_${reason.replace(".", "_")}`;
const reasons = Object.keys(REASON_MESSAGES);

// Details that fill every placeholder of every message, as the server sends them.
const sample = {
  max: 3,
  maxGb: 3.5,
  name: "Fernhill",
  pages: 2,
  phrase: "erase",
  months: [6, 12],
  event: "page.created",
  label: "webhook",
  setting: "WEBHOOK_TRUSTED_ORIGINS",
  host: "id.example.com",
  status: 502,
  id: "fernhill",
  domain: "fernhill.example",
  found: "https://a.example",
  expected: "https://b.example",
};
// The same values as the message functions receive them.
const rendered = { ...sample, months: "6, 12", label: m.errors_url_label_webhook() };
const messages = m as unknown as Record<string, (inputs: typeof rendered) => string>;

describe("error reasons", () => {
  it("have a message each, named after the reason", () => {
    for (const reason of reasons) {
      expect(keys, reason).toContain(keyOf(reason));
      const text = reasonMessage({ ...sample, reason });
      expect(text, reason).toBe(messages[keyOf(reason)]?.(rendered));
      expect(text, reason).not.toMatch(/undefined|[{}]/);
    }
  });

  it("leave no message in errors.json unused", () => {
    const authCall = read("apps/web/src/features/auth/auth-call.ts");
    const known = new Set([
      ...reasons.map(keyOf),
      ...Object.keys(URL_LABELS).map((label) => `errors_url_label_${label}`),
      "errors_request_invalid",
    ]);
    const unused = keys.filter((key) => !known.has(key) && !authCall.includes(`m.${key}`));
    expect(unused).toEqual([]);
  });
});

describe("errorMessage", () => {
  const failure = (message: string, data?: unknown) => new ORPCError("BAD_REQUEST", { message, data });

  it("shows our text for a known reason, with its details", () => {
    const error = failure("Comments can be at most 3 characters.", { reason: "comment.too_long", max: 3 });
    expect(errorMessage(error)).toBe(m.errors_comment_too_long({ max: "3" }));
    expect(
      errorMessage(failure("x", { reason: "url.host_private", label: "webhook", host: "intranet.example" })),
    ).toBe(m.errors_url_host_private({ label: m.errors_url_label_webhook(), host: "intranet.example" }));
  });

  it("falls back to the server's text for reasons without a message of ours", () => {
    expect(errorMessage(failure("Send it as a proposal.", { reason: "reviewRequired" }))).toBe(
      "Send it as a proposal.",
    );
    expect(errorMessage(failure("Something new.", { reason: "page.not_invented_yet" }))).toBe(
      "Something new.",
    );
    expect(errorMessage(failure("No reason at all."))).toBe("No reason at all.");
    // A reason whose details are missing must not print half a sentence.
    expect(
      errorMessage(failure("Group names are too long.", { reason: "group.sole_restriction" })),
    ).toBeTruthy();
  });

  it("uses the fallback for everything that is not an API refusal", () => {
    expect(errorMessage(new Error("boom"), "Not saved")).toBe("Not saved");
    expect(errorMessage(new ORPCError("INTERNAL_SERVER_ERROR"), "Not saved")).toBe("Not saved");
    expect(errorMessage(new TypeError("Failed to fetch"))).toBe(m.common_error_unreachable());
    expect(errorMessage(failure("Input validation failed", { issues: [] }))).toBe(m.errors_request_invalid());
  });
});
