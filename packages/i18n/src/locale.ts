import {
  cookieMaxAge,
  cookieName,
  defineCustomClientStrategy,
  defineCustomServerStrategy,
  isLocale,
  type Locale,
} from "./paraglide/runtime.js";

export {
  getLocale,
  isLocale,
  locales,
  setLocale,
  type Locale,
  type LocalizedString,
} from "./paraglide/runtime.js";

/**
 * The language of a visitor who has not chosen one. Not the inlang `baseLocale`: that is "en", the language
 * the messages are written in and what a message missing from `messages/de` falls back to.
 */
export const DEFAULT_LOCALE: Locale = "de";

/** Every language is listed under its own name, whatever the current locale is. */
export const LOCALE_NAMES: Record<Locale, string> = { de: "Deutsch", en: "English" };

// Last entry of the strategy in project.inlang/paraglide.config.ts. Outside a request (jobs, scripts, tests)
// the server resolves through the client handlers, so both are registered.
// Not every package that imports this knows the DOM types.
const browser = globalThis as { document?: { documentElement: { lang: string } } };
// In the browser the page's own language comes first: public pages follow the visitor's browser settings, which
// only the server saw (apps/web/src/server/locale.ts).
defineCustomClientStrategy("custom-default", {
  getLocale: () => asLocale(browser.document?.documentElement.lang) ?? DEFAULT_LOCALE,
  setLocale: () => {},
});
defineCustomServerStrategy("custom-default", { getLocale: () => DEFAULT_LOCALE });

/** Narrows a stored value (user record, cookie) to a locale this build knows. */
export const asLocale = (value: unknown): Locale | undefined => (isLocale(value) ? value : undefined);

/** `Set-Cookie` value that stores a locale exactly like the browser-side `setLocale()` does. */
export const localeCookie = (locale: Locale) =>
  `${cookieName}=${locale}; Path=/; Max-Age=${cookieMaxAge}; SameSite=Lax`;

/** The locale a `Cookie` header carries, if any. */
export function localeFromCookieHeader(header: string | null | undefined): Locale | undefined {
  const prefix = `${cookieName}=`;
  const pair = header
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  return asLocale(pair?.slice(prefix.length));
}
