/*
 * Stable ids for the configuration errors of this package, with the values their sentences interpolate.
 * The English message stays the API text; the web app shows its own text per reason, in the reader's
 * language. No server imports here: the browser bundle reads these types too.
 */

/** What a checked URL is, named in the message ("The issuer URL must start with https://."). */
export const URL_LABELS = {
  url: "URL",
  issuer: "issuer URL",
  discovery: "discovery URL",
  authorization_endpoint: "authorization endpoint",
  token_endpoint: "token endpoint",
  keys_endpoint: "keys endpoint",
  userinfo_endpoint: "user info endpoint",
  webhook: "webhook URL",
} as const;

export type UrlLabel = keyof typeof URL_LABELS;

type Labeled = { label: UrlLabel };

export type UrlErrorDetails = {
  "url.invalid": Labeled;
  "url.not_https": Labeled;
  "url.credentials": Labeled;
  /** `setting`: the environment variable that lists trusted internal origins. */
  "url.private_address": Labeled & { setting: string };
  "url.host_unresolved": Labeled & { host: string };
  "url.host_private": Labeled & { host: string };
  "url.timeout": Labeled;
  "url.redirect": Labeled;
  "url.http_status": Labeled & { status: number };
  "url.too_large": Labeled;
  "url.not_json": Labeled;
};

export type UrlErrorReason = keyof UrlErrorDetails;

export type SsoErrorDetails = {
  "sso.provider_id_invalid": undefined;
  "sso.provider_id_reserved": { id: string };
  "sso.domains_missing": undefined;
  "sso.domains_too_many": { max: number };
  "sso.domain_invalid": { domain: string };
  "sso.domain_public": { domain: string };
  "sso.tenant_id_invalid": undefined;
  "sso.issuer_mismatch": { found: string; expected: string };
  "sso.discovery_incomplete": undefined;
  "sso.token_auth_unsupported": undefined;
  "sso.certificate_invalid": undefined;
  "sso.saml_url_not_https": undefined;
  "sso.provider_not_found": undefined;
  "sso.rejected": undefined;
};

export type SsoErrorReason = keyof SsoErrorDetails | UrlErrorReason;
