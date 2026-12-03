/**
 * Link rules shared by the editor and the read view: http(s), mailto, in-page anchors and
 * same-site paths. Everything else (javascript:, data:, protocol-relative, …) is refused.
 */
export function safeHref(raw: string): string | null {
  const href = raw.trim();
  if (!href) return null;
  if (href.startsWith("#")) return href;
  if (href.startsWith("/") && !href.startsWith("//")) return href;
  try {
    const url = new URL(href);
    return ["http:", "https:", "mailto:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

/** What a person typed into a link field: bare domains get https://, e-mail addresses mailto:. */
export function normalizeHref(input: string): string | null {
  const value = input.trim();
  if (!value) return null;
  if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(value)) return `mailto:${value}`;
  if (/^(https?:|mailto:|\/|#)/i.test(value)) return safeHref(value);
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/|$|\?|#)/.test(value)) return safeHref(`https://${value}`);
  return null;
}

/** The id of an internal page link (`/pages/<id>`), for client-side navigation. */
export const pageLinkId = (href: string) => /^\/pages\/([A-Za-z0-9_-]+)(?:#.*)?$/.exec(href)?.[1] ?? null;

/** Same-site absolute URLs become paths so internal links survive a domain change. */
export function toHref(input: string): string | null {
  const href = normalizeHref(input);
  if (!href || typeof window === "undefined") return href;
  try {
    const url = new URL(href);
    if (url.origin === window.location.origin) return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    // Relative paths and anchors are already fine.
  }
  return href;
}

/** The link stored for an internal page; backlinks are built from exactly this form. */
export const pageHref = (id: string) => `/pages/${id}`;
