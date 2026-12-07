import { asLocale, getLocale, type Locale, setLocale } from "@octavo/i18n/locale";
import { m } from "@octavo/i18n/messages";
import { authClient } from "./auth-client.ts";

/**
 * Switches the interface language: stored on the account when signed in (it follows the person to other
 * devices), always in the cookie, then a full reload so every string and `<html lang>` change together.
 */
export async function changeLocale(locale: Locale, { account }: { account: boolean }): Promise<void> {
  if (account) {
    const { error } = await authClient.updateUser({ locale });
    if (error) throw new Error(m.settings_language_error());
  }
  await setLocale(locale);
}

/**
 * Browser only: the language stored on the account wins over this browser's cookie. A page load settles
 * that on the server (server/locale.ts); this covers a sign-in without one.
 */
export async function adoptAccountLocale(stored: string | null): Promise<void> {
  const locale = asLocale(stored);
  if (typeof document === "undefined" || !locale || locale === getLocale()) return;
  await setLocale(locale);
  // The document is reloading: keep the router from rendering the old language meanwhile.
  await new Promise(() => {});
}
