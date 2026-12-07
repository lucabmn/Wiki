import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { URL_LABELS, type UrlErrorDetails, type UrlErrorReason, type UrlLabel } from "./reasons.ts";

/**
 * Guards server-side requests to URLs that admins type in (OIDC discovery, SAML metadata).
 * Allowed: https URLs whose host is publicly routable, or any URL on an origin the operator
 * listed in AUTH_TRUSTED_IDP_ORIGINS (internal identity providers, local test IdPs).
 */
export type OutboundPolicy = { trustedOrigins: readonly string[] };

export class UnsafeUrlError extends Error {
  readonly reason: UrlErrorReason;
  readonly details: UrlErrorDetails[UrlErrorReason];

  constructor(reason: UrlErrorReason, message: string, details: UrlErrorDetails[UrlErrorReason]) {
    super(message);
    this.name = "UnsafeUrlError";
    this.reason = reason;
    this.details = details;
  }
}

/** `write` gets the English name of the URL; the error carries its id for other languages. */
function unsafe<R extends UrlErrorReason>(
  reason: R,
  label: UrlLabel,
  write: (name: string) => string,
  extra: Omit<UrlErrorDetails[R], "label">,
): UnsafeUrlError {
  return new UnsafeUrlError(reason, write(URL_LABELS[label]), { label, ...extra } as UrlErrorDetails[R]);
}

const BLOCKED_HOSTNAMES = /^(localhost|.*\.localhost|.*\.local|.*\.internal|metadata\.google\.internal)$/i;

function ipv4ToInt(ip: string): number {
  return ip.split(".").reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

const V4_BLOCKED: Array<[string, number]> = [
  ["0.0.0.0", 8], // "this" network
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, cloud metadata
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // documentation
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // documentation
  ["203.0.113.0", 24], // documentation
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, broadcast
];

function isPrivateIpv4(ip: string): boolean {
  const value = ipv4ToInt(ip);
  return V4_BLOCKED.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return (value & mask) === (ipv4ToInt(base) & mask);
  });
}

function isPrivateIpv6(ip: string): boolean {
  const v = ip.toLowerCase().replace(/^\[|\]$/g, "");
  if (v === "::" || v === "::1") return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
  if (mapped?.[1]) return isPrivateIpv4(mapped[1]);
  // fc00::/7 unique local, fe80::/10 link-local, ff00::/8 multicast, 2001:db8::/32 documentation, 64:ff9b::/96 NAT64
  return /^(f[cd]|fe[89ab]|ff|2001:0?db8:|64:ff9b:)/.test(v);
}

/** True for loopback, private, link-local, CGNAT, multicast, documentation and reserved addresses. */
export function isPrivateAddress(ip: string): boolean {
  const bare = ip.replace(/^\[|\]$/g, "");
  const family = isIP(bare);
  if (family === 4) return isPrivateIpv4(bare);
  if (family === 6) return isPrivateIpv6(bare);
  return false;
}

/** Synchronous checks on the URL itself: scheme, credentials, host literal. Returns the parsed URL. */
export function assertSafeUrl(raw: string, policy: OutboundPolicy, label: UrlLabel = "url"): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw unsafe("url.invalid", label, (name) => `The ${name} is not a valid URL.`, {});
  }
  if (policy.trustedOrigins.includes(url.origin)) return url;
  if (url.protocol !== "https:")
    throw unsafe("url.not_https", label, (name) => `The ${name} must start with https://.`, {});
  if (url.username || url.password)
    throw unsafe("url.credentials", label, (name) => `The ${name} must not contain credentials.`, {});
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (BLOCKED_HOSTNAMES.test(host) || isPrivateAddress(host) || (!host.includes(".") && !isIP(host))) {
    throw unsafe(
      "url.private_address",
      label,
      (name) =>
        `The ${name} points to a private or local address. Add its origin to AUTH_TRUSTED_IDP_ORIGINS if this identity provider runs on your internal network.`,
      { setting: "AUTH_TRUSTED_IDP_ORIGINS" },
    );
  }
  return url;
}

/** Full check before a fetch: the URL, then every address its host name resolves to. */
export async function assertSafeOutbound(
  raw: string,
  policy: OutboundPolicy,
  label: UrlLabel = "url",
  resolve: (host: string) => Promise<string[]> = defaultResolve,
): Promise<URL> {
  const url = assertSafeUrl(raw, policy, label);
  if (policy.trustedOrigins.includes(url.origin) || isIP(url.hostname.replace(/^\[|\]$/g, ""))) return url;
  let addresses: string[];
  try {
    addresses = await resolve(url.hostname);
  } catch {
    throw unsafe(
      "url.host_unresolved",
      label,
      (name) => `The host of the ${name} (${url.hostname}) could not be resolved.`,
      { host: url.hostname },
    );
  }
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
    throw unsafe(
      "url.host_private",
      label,
      (name) => `The host of the ${name} (${url.hostname}) resolves to a private address.`,
      { host: url.hostname },
    );
  }
  return url;
}

async function defaultResolve(host: string): Promise<string[]> {
  return (await lookup(host, { all: true })).map((r) => r.address);
}

/**
 * GET a small JSON document from an admin-supplied URL: guarded, no redirects, 8 s timeout, 256 KB cap.
 */
export async function fetchJsonSafely(
  raw: string,
  policy: OutboundPolicy,
  label: UrlLabel,
  fetchImpl: typeof fetch = fetch,
): Promise<unknown> {
  const url = await assertSafeOutbound(raw, policy, label);
  let response: Response;
  try {
    response = await fetchImpl(url, {
      redirect: "manual",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw unsafe("url.timeout", label, (name) => `The ${name} did not answer within 8 seconds.`, {});
  }
  if (response.status >= 300 && response.status < 400) {
    throw unsafe(
      "url.redirect",
      label,
      (name) => `The ${name} redirects elsewhere. Enter the final URL instead.`,
      {},
    );
  }
  if (!response.ok) {
    throw unsafe("url.http_status", label, (name) => `The ${name} answered with HTTP ${response.status}.`, {
      status: response.status,
    });
  }
  const text = await response.text();
  if (text.length > 256 * 1024)
    throw unsafe(
      "url.too_large",
      label,
      (name) => `The ${name} returned an unexpectedly large document.`,
      {},
    );
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw unsafe("url.not_json", label, (name) => `The ${name} did not return JSON.`, {});
  }
}
