import { asLocale, DEFAULT_LOCALE, localeCookie, localeFromCookieHeader } from "@octavo/i18n/locale";
import { defineCustomServerStrategy, paraglideMiddleware } from "@octavo/i18n/server";
import { getServerContext } from "./context.ts";

const isPageLoad = (request: Request) =>
  request.method === "GET" &&
  (request.headers.get("sec-fetch-dest") === "document" ||
    (request.headers.get("accept") ?? "").includes("text/html"));

// First entry of the locale strategy (packages/i18n/project.inlang/paraglide.config.ts): on a page load the
// language stored on the signed-in account wins over the cookie. Everything else (RPC, server functions)
// reads only the cookie, which the page load below keeps in step with the account.
defineCustomServerStrategy("custom-user", {
  getLocale: async (request) => {
    if (!request || !isPageLoad(request)) return undefined;
    if (!request.headers.get("cookie")?.includes("session_token")) return undefined;
    const { auth } = await getServerContext();
    const session = await auth.api.getSession({ headers: request.headers }).catch(() => null);
    return asLocale(session?.user.locale);
  },
});

/**
 * Runs `handle` with the request's locale in AsyncLocalStorage, so concurrent requests never share one.
 * When the account's language differs from what the browser would pick by itself, the response refreshes
 * the cookie: the browser hydrates in the language the server rendered.
 */
export function withLocale(request: Request, handle: () => Response | Promise<Response>): Promise<Response> {
  return paraglideMiddleware(request, async ({ locale }) => {
    const response = await handle();
    const browserLocale = localeFromCookieHeader(request.headers.get("cookie")) ?? DEFAULT_LOCALE;
    if (locale === browserLocale || !isPageLoad(request)) return response;
    const headers = new Headers(response.headers);
    headers.append("set-cookie", localeCookie(locale));
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  });
}
