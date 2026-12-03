import type { Auth } from "@octavo/auth";
import type { RequestMeta } from "@octavo/core/audit";
import type { Database } from "@octavo/db";

/** Built once per request by the HTTP layer (apps/web) and passed to every procedure. */
export type ApiContext = {
  db: Database;
  auth: Auth;
  headers: Headers;
  meta: RequestMeta;
};

export function requestMeta(headers: Headers): RequestMeta {
  return {
    ip: headers.get("x-octavo-client-ip"),
    userAgent: headers.get("user-agent"),
  };
}
