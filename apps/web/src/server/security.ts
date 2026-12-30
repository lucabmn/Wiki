import { env } from "@octavo/env";

const appOrigin = new URL(env.APP_URL).origin;
const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Cookie-authenticated, state-changing requests must come from our own origin. Requests carrying
 * a bearer token are exempt (no ambient credentials); Better Auth checks its own routes.
 */
export function originRejected(request: Request): boolean {
  if (!UNSAFE_METHODS.has(request.method)) return false;
  const path = new URL(request.url).pathname;
  if (path.startsWith("/api/auth/")) return false;
  if (/^bearer\s/i.test(request.headers.get("authorization") ?? "")) return false;
  if (!request.headers.get("cookie")) return false;
  const origin = request.headers.get("origin");
  if (origin) return origin !== appOrigin;
  return request.headers.get("sec-fetch-site") !== "same-origin";
}

export type CspOptions = { production: boolean; https: boolean };

/**
 * Production: scripts only from our origin plus TanStack's nonce'd inline bootstrap; no plugins, frames,
 * foreign forms or base-URL tricks. Development relaxes scripts and sockets for Vite's dev client.
 */
export function contentSecurityPolicy(
  nonce: string,
  { production, https }: CspOptions = { production: env.isProduction, https: env.isHttps },
): string {
  return [
    "default-src 'self'",
    production ? `script-src 'self' 'nonce-${nonce}'` : "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
    // Style attributes (positioning, space colours, popover anchors) need 'unsafe-inline'; it cannot run code.
    "style-src 'self' 'unsafe-inline'",
    // Editor images and pasted files: our origin, data: previews and blob: object URLs only.
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    // Vite inlines very small font subsets as data: URLs.
    "font-src 'self' data:",
    production ? "connect-src 'self'" : "connect-src 'self' ws: wss:",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "base-uri 'none'",
    "object-src 'none'",
    ...(https ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}

const PERMISSIONS_POLICY = [
  "camera=()",
  "microphone=()",
  "geolocation=()",
  "payment=()",
  "usb=()",
  "serial=()",
  "hid=()",
  "bluetooth=()",
  "browsing-topics=()",
  "display-capture=()",
  // Passkeys are created and used on our own origin only.
  "publickey-credentials-create=(self)",
  "publickey-credentials-get=(self)",
].join(", ");

/** Pages opened by a public link: no session, not for search engines, and their address is the key. */
export const isPublicPage = (path: string) => path.startsWith("/s/");

/** Responses that carry credentials or account data must never be stored by a cache. */
const NO_STORE_PREFIXES = ["/api/auth/", "/api/rpc/", "/api/v1/"];

export function applySecurityHeaders(response: Response, nonce: string, path = ""): Response {
  // Spell out status: the server runtime's Response does not copy it from a Response used as init.
  const res = new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: new Headers(response.headers),
  });
  const h = res.headers;
  if ((h.get("content-type") ?? "").includes("text/html")) {
    h.set("Content-Security-Policy", contentSecurityPolicy(nonce));
  }
  h.set("X-Content-Type-Options", "nosniff");
  h.set("Referrer-Policy", isPublicPage(path) ? "no-referrer" : "strict-origin-when-cross-origin");
  if (isPublicPage(path)) {
    h.set("X-Robots-Tag", "noindex, nofollow");
    h.set("Cache-Control", "private, no-store");
  }
  h.set("Permissions-Policy", PERMISSIONS_POLICY);
  h.set("Cross-Origin-Opener-Policy", "same-origin");
  h.set("Cross-Origin-Resource-Policy", "same-origin");
  h.set("X-Frame-Options", "DENY");
  h.delete("X-Powered-By");
  if (env.isHttps) h.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains");
  if (NO_STORE_PREFIXES.some((p) => path.startsWith(p)) && !h.has("Cache-Control")) {
    h.set("Cache-Control", "no-store");
  }
  return res;
}

/**
 * The client address. Without TRUST_PROXY: the socket. With it: the right-most X-Forwarded-For entry,
 * i.e. the address our one trusted reverse proxy saw (entries further left are client-supplied).
 */
export function clientIp(forwardedFor: string | null, socketIp: string | undefined, trustProxy: boolean) {
  if (trustProxy && forwardedFor) {
    const hops = forwardedFor
      .split(",")
      .map((h) => h.trim())
      .filter(Boolean);
    const last = hops.at(-1);
    if (last) return last;
  }
  return socketIp;
}

/** Rebuilds the request with `x-octavo-client-ip` set by us (any client-sent value is dropped). */
export function withClientIp(request: Request): Request {
  const headers = new Headers(request.headers);
  headers.delete("x-octavo-client-ip");
  const ip = clientIp(
    headers.get("x-forwarded-for"),
    (request as Request & { ip?: string }).ip,
    env.TRUST_PROXY,
  );
  if (ip) headers.set("x-octavo-client-ip", ip);
  // The runtime's request object is not always a native Request, so rebuild it from its parts.
  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  return new Request(request.url, {
    method: request.method,
    headers,
    body: hasBody ? request.body : null,
    signal: request.signal,
    ...(hasBody ? { duplex: "half" } : {}),
  } as RequestInit);
}
