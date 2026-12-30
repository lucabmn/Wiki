import { createHash } from "node:crypto";
import type { Database } from "@octavo/db";
import {
  file,
  organization,
  page,
  pageRestriction,
  pageShare,
  space,
  type TiptapNode,
  user,
  workspaceSettings,
} from "@octavo/db/schema";
import { env } from "@octavo/env";
import { and, desc, eq, sql } from "drizzle-orm";
import { customAlphabet } from "nanoid";
import {
  assert,
  canEditPage,
  canManageSpace,
  canManageWorkspace,
  type PageAccess,
  readablePageCondition,
} from "./access.ts";
import { appendAudit, type RequestMeta } from "./audit.ts";
import { forbidden, invalid, notFound } from "./errors.ts";
import type { FileRecord } from "./files/service.ts";
import { loadPage } from "./pages.ts";
import type { Principal } from "./principal.ts";
import { templateOfKey } from "./template-access.ts";
import { getSettings } from "./workspace.ts";

/*
 * Public links: one page, read-only, for people without an account. Every request checks again whether the
 * link still counts (`statusOf`), so switching links off, closing the page or trashing it works at once.
 *
 * A page is "closed" when not every member can read it: its space has no default access, or a view
 * restriction applies to it. Only space managers share closed pages. The link remembers which closings its
 * creator accepted (a fingerprint at the end of the token), so one added later stops it until it is renewed.
 */

/** Days a link can last; null: until someone removes it. */
export const SHARE_DAYS = [7, 30, 90] as const;
export type ShareDays = (typeof SHARE_DAYS)[number] | null;

const DAY_MS = 86_400_000;
const FINGERPRINT = 12;
/** Letters and digits only (190 bits), so chat apps and mail clients never cut the link short. */
const randomPart = customAlphabet("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz", 32);
const TOKEN = /^[0-9A-Za-z]{32}(?:[0-9a-f]{12})?$/;

/** Why a link does not open right now; `active` opens. */
export type ShareStatus = "active" | "expired" | "off" | "draft" | "restricted" | "trashed";
/** Why the caller cannot share the page. */
export type ShareBlock = "private" | "not_allowed" | "off" | "draft" | "managers_only";

type PageRow = typeof page.$inferSelect;
type SpaceRow = typeof space.$inferSelect;
type ShareRow = typeof pageShare.$inferSelect;

type Closings = {
  /** Pages with a view restriction that applies here: the page itself and those above it. */
  restrictedBy: string[];
  /** One of them was set (or changed) after the page's link was made. */
  sinceShare: boolean;
};
const OPEN: Closings = { restrictedBy: [], sinceShare: false };

async function closingsOf(db: Database, pageIds: string[]): Promise<Map<string, Closings>> {
  if (!pageIds.length) return new Map();
  const ids = sql.join(
    pageIds.map((id) => sql`${id}`),
    sql`, `,
  );
  const result = await db.execute(sql`
    with recursive chain(root, id, parent_id) as (
      select id, id, parent_id from ${page} where id in (${ids})
      union
      select c.root, p.id, p.parent_id from ${page} p join chain c on p.id = c.parent_id
    )
    select c.root, r.page_id as "restrictedBy", coalesce(bool_or(r.created_at >= s.created_at), false) as "sinceShare"
    from chain c
    join ${pageRestriction} r on r.page_id = c.id and r.kind = 'view'
    left join ${pageShare} s on s.page_id = c.root
    group by c.root, r.page_id`);
  const map = new Map<string, Closings>();
  for (const row of (
    result as unknown as { rows: { root: string; restrictedBy: string; sinceShare: boolean }[] }
  ).rows) {
    const known = map.get(row.root) ?? { restrictedBy: [], sinceShare: false };
    known.restrictedBy.push(row.restrictedBy);
    known.sinceShare ||= Boolean(row.sinceShare);
    map.set(row.root, known);
  }
  return map;
}

/** Identifies the closings in force; empty for a page every member can read. */
function fingerprint(target: Pick<SpaceRow, "id" | "defaultAccess">, closings: Closings): string {
  const keys = closings.restrictedBy.map((id) => `page:${id}`);
  if (target.defaultAccess === "none") keys.push(`space:${target.id}`);
  if (!keys.length) return "";
  return createHash("sha256").update(keys.sort().join("\n")).digest("hex").slice(0, FINGERPRINT);
}

const newToken = (closed: string) => randomPart() + closed;
const acceptedClosings = (token: string) => token.slice(32);

type Shared = {
  share: ShareRow;
  page: Pick<PageRow, "status" | "deletedAt" | "isMemory">;
  space: Pick<SpaceRow, "id" | "kind" | "defaultAccess" | "archivedAt">;
  enabled: boolean | null;
};

function statusOf({ share, page: p, space: s, enabled }: Shared, closings: Closings): ShareStatus {
  if (p.deletedAt || s.archivedAt) return "trashed";
  if (share.expiresAt && share.expiresAt.getTime() <= Date.now()) return "expired";
  if (!enabled) return "off";
  if (p.status !== "published") return "draft";
  if (s.kind !== "standard" || p.isMemory) return "restricted";
  const closed = fingerprint(s, closings);
  if (closed && (closed !== acceptedClosings(share.token) || closings.sinceShare)) return "restricted";
  return "active";
}

export const shareUrl = (token: string) => `${env.APP_URL.replace(/\/+$/, "")}/s/${token}`;

// ---------------------------------------------------------------------------
// Managing a link (people in the app)
// ---------------------------------------------------------------------------

export type ShareState = {
  /** The workspace allows public links. */
  enabled: boolean;
  /** The caller may switch them on or off. */
  canEnable: boolean;
  /** Null when the caller may share the page. */
  blocked: ShareBlock | null;
  /** Not every member of the workspace can read the page. */
  closed: boolean;
  share: {
    /** Only for people who may edit the page. */
    url: string | null;
    status: ShareStatus;
    expiresAt: Date | null;
    createdAt: Date;
  } | null;
};

const sessionOnly = (principal: Principal) =>
  assert(principal.via === "session", "api.browser_only", "Share pages in Octavo in your browser.");

type Context = {
  access: PageAccess;
  enabled: boolean;
  closings: Closings;
  blocked: ShareBlock | null;
  share: ShareRow | null;
};

async function contextOf(db: Database, principal: Principal, pageId: string): Promise<Context> {
  sessionOnly(principal);
  const access = await loadPage(db, principal, pageId);
  if (access.space.archivedAt) throw notFound("page");
  const [settings, closings, [share]] = await Promise.all([
    getSettings(db, principal.organizationId),
    closingsOf(db, [pageId]),
    db.select().from(pageShare).where(eq(pageShare.pageId, pageId)).limit(1),
  ]);
  const own = closings.get(pageId) ?? OPEN;
  const enabled = settings.publicLinksEnabled;
  const blocked: ShareBlock | null =
    access.space.kind !== "standard" || access.page.isMemory
      ? "private"
      : !canEditPage(access, principal)
        ? "not_allowed"
        : !enabled
          ? "off"
          : access.page.status !== "published"
            ? "draft"
            : fingerprint(access.space, own) && !canManageSpace(access.level, principal)
              ? "managers_only"
              : null;
  return { access, enabled, closings: own, blocked, share: share ?? null };
}

function stateOf(principal: Principal, context: Context): ShareState {
  const { access, enabled, closings, blocked, share } = context;
  return {
    enabled,
    canEnable: canManageWorkspace(principal),
    blocked,
    closed: fingerprint(access.space, closings) !== "",
    share: share && {
      url: canEditPage(access, principal) ? shareUrl(share.token) : null,
      status: statusOf({ share, page: access.page, space: access.space, enabled }, closings),
      expiresAt: share.expiresAt,
      createdAt: share.createdAt,
    },
  };
}

function assertUnblocked(blocked: ShareBlock | null) {
  switch (blocked) {
    case null:
      return;
    case "private":
      throw invalid("share.private_note", "Private notes cannot be shared by a public link.");
    case "not_allowed":
      throw forbidden("share.not_allowed", "Only people who can edit this page can share it publicly.");
    case "off":
      throw forbidden("share.off", "Public links are turned off for this workspace.");
    case "draft":
      throw invalid("share.draft", "Publish the page before you share it.");
    case "managers_only":
      throw forbidden(
        "share.managers_only",
        "Not everyone in the workspace can read this page, so only space managers can share it publicly.",
      );
  }
}

/** Whether a page has a public link, and what the caller may do about it. */
export async function getShare(db: Database, principal: Principal, pageId: string): Promise<ShareState> {
  return stateOf(principal, await contextOf(db, principal, pageId));
}

const expiryOf = (days: ShareDays) => (days === null ? null : new Date(Date.now() + days * DAY_MS));

async function audit(
  db: Database,
  principal: Principal,
  action: string,
  target: Pick<PageRow, "id" | "title">,
  metadata: Record<string, unknown>,
  meta?: RequestMeta,
) {
  // Never the token: whoever reads the log would hold the link.
  await appendAudit(
    db,
    principal,
    { action, target: { type: "page", id: target.id, label: target.title }, metadata },
    meta,
  );
}

async function writeLink(db: Database, principal: Principal, context: Context, expiresAt: Date | null) {
  const { access, closings } = context;
  // The database's clock, which also dates the restrictions this is compared with.
  const values = {
    token: newToken(fingerprint(access.space, closings)),
    expiresAt,
    createdBy: principal.userId,
    createdAt: sql`clock_timestamp()`,
  };
  await db
    .insert(pageShare)
    .values({ pageId: access.page.id, organizationId: principal.organizationId, ...values })
    .onConflictDoUpdate({ target: pageShare.pageId, set: values });
}

/** Creates the page's public link. A link that still works is kept as it is; any other is replaced. */
export async function createShare(
  db: Database,
  principal: Principal,
  pageId: string,
  input: { days: ShareDays },
  meta?: RequestMeta,
): Promise<ShareState> {
  const context = await contextOf(db, principal, pageId);
  assertUnblocked(context.blocked);
  const current = stateOf(principal, context);
  if (current.share?.status === "active") return current;
  const expiresAt = expiryOf(input.days);
  await writeLink(db, principal, context, expiresAt);
  await audit(db, principal, "page.share_create", context.access.page, { expiresAt }, meta);
  return getShare(db, principal, pageId);
}

/** Changes how long the link lasts, counted from now. The address stays the same. */
export async function setShareExpiry(
  db: Database,
  principal: Principal,
  pageId: string,
  input: { days: ShareDays },
  meta?: RequestMeta,
): Promise<ShareState> {
  const context = await contextOf(db, principal, pageId);
  assertUnblocked(context.blocked);
  if (!context.share) throw notFound("share");
  const expiresAt = expiryOf(input.days);
  await db.update(pageShare).set({ expiresAt }).where(eq(pageShare.pageId, pageId));
  await audit(db, principal, "page.share_update", context.access.page, { expiresAt }, meta);
  return getShare(db, principal, pageId);
}

/** Days a renewed link gets when the old one had already run out. */
const RENEWED_DAYS = 30;

/** Gives the page a new address; the old one stops working. The end date stays unless it has passed. */
export async function renewShare(
  db: Database,
  principal: Principal,
  pageId: string,
  meta?: RequestMeta,
): Promise<ShareState> {
  const context = await contextOf(db, principal, pageId);
  assertUnblocked(context.blocked);
  if (!context.share) throw notFound("share");
  const { expiresAt } = context.share;
  const kept = expiresAt && expiresAt.getTime() <= Date.now() ? expiryOf(RENEWED_DAYS) : expiresAt;
  await writeLink(db, principal, context, kept);
  await audit(db, principal, "page.share_renew", context.access.page, { expiresAt: kept }, meta);
  return getShare(db, principal, pageId);
}

/** Removes the link for good. People who can edit the page, and workspace admins for every page. */
export async function removeShare(
  db: Database,
  principal: Principal,
  pageId: string,
  meta?: RequestMeta,
): Promise<void> {
  sessionOnly(principal);
  if (!canManageWorkspace(principal)) {
    const access = await loadPage(db, principal, pageId);
    if (!canEditPage(access, principal)) assertUnblocked("not_allowed");
  }
  const [row] = await db
    .select({ id: page.id, title: page.title })
    .from(pageShare)
    .innerJoin(page, eq(page.id, pageShare.pageId))
    .where(and(eq(pageShare.pageId, pageId), eq(pageShare.organizationId, principal.organizationId)))
    .limit(1);
  if (!row) throw notFound("share");
  await db.delete(pageShare).where(eq(pageShare.pageId, pageId));
  await audit(db, principal, "page.share_remove", row, {}, meta);
}

export type ShareListItem = {
  pageId: string;
  /** Null for a page the admin cannot open: they may end its link, not read its title. */
  title: string | null;
  icon: string | null;
  spaceName: string | null;
  status: ShareStatus;
  expiresAt: Date | null;
  createdAt: Date;
  createdByName: string | null;
};

const MAX_LISTED = 500;

/** Every public link of the workspace, newest first (workspace admins). */
export async function listShares(db: Database, principal: Principal): Promise<ShareListItem[]> {
  assert(canManageWorkspace(principal), "access.admin_only", "Only workspace admins can list public links.");
  const [settings, rows] = await Promise.all([
    getSettings(db, principal.organizationId),
    db
      .select({
        share: pageShare,
        page: {
          title: page.title,
          icon: page.icon,
          status: page.status,
          deletedAt: page.deletedAt,
          isMemory: page.isMemory,
        },
        space: {
          id: space.id,
          name: space.name,
          kind: space.kind,
          defaultAccess: space.defaultAccess,
          archivedAt: space.archivedAt,
        },
        createdByName: user.name,
        readable: sql<boolean>`(${readablePageCondition(principal)})`,
      })
      .from(pageShare)
      .innerJoin(page, eq(page.id, pageShare.pageId))
      .innerJoin(space, eq(space.id, page.spaceId))
      .leftJoin(user, eq(user.id, pageShare.createdBy))
      .where(eq(pageShare.organizationId, principal.organizationId))
      .orderBy(desc(pageShare.createdAt))
      .limit(MAX_LISTED),
  ]);
  const closings = await closingsOf(
    db,
    rows.map((r) => r.share.pageId),
  );
  return rows.map((r) => ({
    pageId: r.share.pageId,
    title: r.readable ? r.page.title : null,
    icon: r.readable ? r.page.icon : null,
    spaceName: r.readable ? r.space.name : null,
    status: statusOf(
      { share: r.share, page: r.page, space: r.space, enabled: settings.publicLinksEnabled },
      closings.get(r.share.pageId) ?? OPEN,
    ),
    expiresAt: r.share.expiresAt,
    createdAt: r.share.createdAt,
    createdByName: r.createdByName,
  }));
}

// ---------------------------------------------------------------------------
// Opening a link (anyone who has it)
// ---------------------------------------------------------------------------

/** The page behind a token while its link works; null for every other case, without saying which. */
async function resolve(db: Database, token: string) {
  if (!TOKEN.test(token)) return null;
  const [row] = await db
    .select({
      share: pageShare,
      page,
      space: {
        id: space.id,
        kind: space.kind,
        defaultAccess: space.defaultAccess,
        archivedAt: space.archivedAt,
      },
      company: organization.name,
      enabled: workspaceSettings.publicLinksEnabled,
    })
    .from(pageShare)
    .innerJoin(page, eq(page.id, pageShare.pageId))
    .innerJoin(space, eq(space.id, page.spaceId))
    .innerJoin(organization, eq(organization.id, pageShare.organizationId))
    .leftJoin(workspaceSettings, eq(workspaceSettings.organizationId, pageShare.organizationId))
    .where(eq(pageShare.token, token))
    .limit(1);
  if (!row) return null;
  const closings = (await closingsOf(db, [row.page.id])).get(row.page.id) ?? OPEN;
  return statusOf(row, closings) === "active" ? row : null;
}

/** What an outsider gets to see. Nothing else about the page or the workspace leaves the server. */
export type SharedPage = {
  company: string;
  title: string;
  icon: string | null;
  content: TiptapNode;
  updatedAt: Date;
};

export async function sharedPage(db: Database, token: string): Promise<SharedPage> {
  const row = await resolve(db, token);
  if (!row) throw notFound("page");
  return {
    company: row.company,
    title: row.page.title,
    icon: row.page.icon,
    content: outsiderDoc(row.page.content, token),
    updatedAt: row.page.updatedAt,
  };
}

/** A file shown on a shared page; "not found" for every other file. */
export async function sharedFile(db: Database, token: string, fileId: string): Promise<FileRecord> {
  const shared = await resolve(db, token);
  if (!shared || !fileIdsOf(shared.page.content).has(fileId)) throw notFound("file");
  const [row] = await db
    .select()
    .from(file)
    .where(and(eq(file.id, fileId), eq(file.organizationId, shared.share.organizationId)))
    .limit(1);
  // Files of a template follow the template's readers, not the page's.
  if (!row || (!row.pageId && templateOfKey(row.storageKey))) throw notFound("file");
  // Content can name any file id. One that belongs to another page is shown only when every member can read
  // that page, so a link never opens a file its author had no access to.
  if (row.pageId && row.pageId !== shared.page.id) {
    const [home] = await db
      .select({ id: space.id, kind: space.kind, defaultAccess: space.defaultAccess })
      .from(page)
      .innerJoin(space, eq(space.id, page.spaceId))
      .where(eq(page.id, row.pageId))
      .limit(1);
    const closings = (await closingsOf(db, [row.pageId])).get(row.pageId) ?? OPEN;
    if (!home || home.kind !== "standard" || fingerprint(home, closings)) throw notFound("file");
  }
  return row;
}

const FILE_PATH = /^\/api\/files\/([A-Za-z0-9_-]{1,64})(?:[?#].*)?$/;

/** A link's path on this app (own origin or relative), or null for other sites. */
function ownPath(href: string): string | null {
  if (href.startsWith("/") && !href.startsWith("//")) return href;
  try {
    const url = new URL(href);
    return url.origin === new URL(env.APP_URL).origin ? url.pathname + url.search + url.hash : null;
  } catch {
    return null;
  }
}
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const fileIdOfUrl = (value: unknown) => FILE_PATH.exec(ownPath(text(value)) ?? "")?.[1] ?? null;
const fileIdOfNode = (node: TiptapNode) => text(node.attrs?.fileId) || fileIdOfUrl(node.attrs?.src);

/** Files a document shows or links to. */
export function fileIdsOf(doc: TiptapNode): Set<string> {
  const ids = new Set<string>();
  const visit = (node: TiptapNode) => {
    if (node.type === "image" || node.type === "attachment") {
      const id = fileIdOfNode(node);
      if (id) ids.add(id);
    }
    for (const mark of node.marks ?? []) {
      const id = mark.type === "link" ? fileIdOfUrl(mark.attrs?.href) : null;
      if (id) ids.add(id);
    }
    for (const child of node.content ?? []) visit(child);
  };
  visit(doc);
  return ids;
}

/** Links an outsider can follow: other sites, places on the page, other public links and the page's files. */
function outsiderHref(value: unknown, token: string): string | null {
  const href = text(value);
  if (href.startsWith("#")) return href;
  const path = ownPath(href);
  if (path !== null) {
    const id = FILE_PATH.exec(path)?.[1];
    return id ? `/api/files/${id}?share=${token}` : path.startsWith("/s/") ? path : null;
  }
  return /^(https?:\/\/|mailto:)/i.test(href) ? href : null;
}

const MARK_ATTRS: Record<string, string[]> = { textColor: ["color"], highlight: ["color"] };
/** What the reading page needs of each block; everything else an editor may have stored stays here. */
const NODE_ATTRS: Record<string, string[]> = {
  paragraph: ["textAlign"],
  heading: ["level", "textAlign"],
  orderedList: ["start"],
  taskItem: ["checked"],
  callout: ["kind"],
  codeBlock: ["language"],
  image: ["alt", "title", "width", "height", "size", "align"],
  attachment: ["name", "size"],
  tableHeader: ["colspan", "rowspan", "colwidth"],
  tableCell: ["colspan", "rowspan", "colwidth"],
};

const pick = (attrs: Record<string, unknown> | undefined, names: string[] = []) =>
  Object.fromEntries(names.filter((n) => attrs?.[n] != null).map((n) => [n, attrs?.[n]]));

/** The document without anything internal: links to pages, people and dates keep only their words. */
export function outsiderDoc(doc: TiptapNode, token: string): TiptapNode {
  const visit = (node: TiptapNode): TiptapNode => {
    const marks = (node.marks ?? []).flatMap((mark) => {
      if (mark.type !== "link") return [{ type: mark.type, attrs: pick(mark.attrs, MARK_ATTRS[mark.type]) }];
      const href = outsiderHref(mark.attrs?.href, token);
      return href ? [{ type: "link", attrs: { href } }] : [];
    });
    const attrs = pick(node.attrs, NODE_ATTRS[node.type]);
    if (node.type === "image" || node.type === "attachment") {
      const fileId = fileIdOfNode(node);
      if (fileId) attrs.fileId = fileId;
      else if (/^https:\/\//i.test(text(node.attrs?.src)) && ownPath(text(node.attrs?.src)) === null)
        attrs.src = text(node.attrs?.src);
    }
    return {
      type: node.type,
      ...(Object.keys(attrs).length ? { attrs } : {}),
      ...(marks.length ? { marks } : {}),
      ...(node.text !== undefined ? { text: node.text } : {}),
      ...(node.content ? { content: node.content.map(visit) } : {}),
    };
  };
  return visit(doc);
}
