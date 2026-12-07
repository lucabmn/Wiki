import type { RequestMeta } from "@octavo/core/audit";
import type { Principal } from "@octavo/core/principal";
import type { Database } from "@octavo/db";

/** Everything a tool call needs: who is calling, from where, and how to build links. */
export type ToolContext = {
  db: Database;
  principal: Principal;
  /** Public origin of the app (APP_URL), used for absolute page URLs. */
  baseUrl: string;
  meta: RequestMeta;
  /** OAuth client id when the caller connected through OAuth; recorded in the audit log. */
  clientId?: string;
};

export const pageUrl = (ctx: Pick<ToolContext, "baseUrl">, id: string) => `${ctx.baseUrl}/pages/${id}`;
export const spaceUrl = (ctx: Pick<ToolContext, "baseUrl">, slug: string) =>
  `${ctx.baseUrl}/spaces/${encodeURIComponent(slug)}`;
export const inboxUrl = (ctx: Pick<ToolContext, "baseUrl">, proposalId: string) =>
  `${ctx.baseUrl}/inbox?id=${encodeURIComponent(proposalId)}`;
