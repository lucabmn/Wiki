import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { DEFAULT_LOCALE, getLocale, localeCookie, localeFromCookieHeader, locales } from "./locale.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const settings = JSON.parse(readFileSync(`${root}project.inlang/settings.json`, "utf8")) as {
  baseLocale: string;
  "plugin.inlang.messageFormat": { pathPattern: string[] };
};
const registered = new Set(settings["plugin.inlang.messageFormat"].pathPattern);

// A locale without translations yet has no folder.
const files = (locale: string) =>
  existsSync(`${root}messages/${locale}`)
    ? readdirSync(`${root}messages/${locale}`, { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
        .map((entry) => entry.name.slice(0, -".json".length))
    : [];

const keys = (locale: string, namespace: string) =>
  Object.keys(
    JSON.parse(readFileSync(`${root}messages/${locale}/${namespace}.json`, "utf8")) as Record<
      string,
      unknown
    >,
  ).filter((key) => key !== "$schema");

describe("message files", () => {
  it("are registered in project.inlang/settings.json", () => {
    // A file missing from `pathPattern` is skipped by the compiler without a word.
    for (const locale of locales) {
      for (const namespace of files(locale)) {
        expect(registered, `${locale}/${namespace}.json`).toContain(`./messages/{locale}/${namespace}.json`);
      }
    }
  });

  it("prefix every key with the namespace of their file", () => {
    for (const locale of locales) {
      for (const namespace of files(locale)) {
        for (const key of keys(locale, namespace)) {
          expect(key.startsWith(`${namespace}_`), `${locale}/${namespace}.json: ${key}`).toBe(true);
          expect(key, `${locale}/${namespace}.json`).toMatch(/^[a-z][a-z0-9_]*$/);
        }
      }
    }
  });

  it("translate only keys the source language has", () => {
    const source = settings.baseLocale;
    for (const locale of locales.filter((l) => l !== source)) {
      for (const namespace of files(locale)) {
        const known = new Set(files(source).includes(namespace) ? keys(source, namespace) : []);
        for (const key of keys(locale, namespace)) {
          expect(known.has(key), `${locale}/${namespace}.json: ${key} is not in ${source}`).toBe(true);
        }
      }
    }
  });
});

describe("locale", () => {
  it("is the default outside a request and without a cookie", () => {
    expect(getLocale()).toBe(DEFAULT_LOCALE);
  });

  it("reads back the cookie it writes", () => {
    const cookie = localeCookie("en").split(";")[0];
    expect(localeFromCookieHeader(`theme=dark; ${cookie}; other=1`)).toBe("en");
    expect(localeFromCookieHeader("octavo-locale=fr")).toBeUndefined();
    expect(localeFromCookieHeader(null)).toBeUndefined();
  });
});
