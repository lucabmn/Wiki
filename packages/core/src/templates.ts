import type { Database } from "@octavo/db";
import { file, type SpaceColor, pageTemplate, space, type TiptapNode, user } from "@octavo/db/schema";
import { createId } from "@paralleldrive/cuid2";
import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import {
  assert,
  assertAiMayWrite,
  canEditPage,
  canEditPages,
  canManageWorkspace,
  effectiveSpaceAccess,
  grantLevelSql,
  spaceAccessFor,
} from "./access.ts";
import { appendAudit, type RequestMeta } from "./audit.ts";
import { dayOfHref, personOfHref } from "./chips.ts";
import { invalid, notFound } from "./errors.ts";
import { queueBlobDeletion } from "./files/cleanup.ts";
import { copyFiles } from "./files/copy.ts";
import type { StorageDriver } from "./files/storage.ts";
import { createPage, loadPage, type WrittenPage } from "./pages.ts";
import type { Principal } from "./principal.ts";
import { readableTemplateCondition, templateFilePrefix, templateOfKey } from "./template-access.ts";

/*
 * Page templates: an outline saved from a page, offered in one shared space or everywhere. A template is a
 * copy with files of its own, so it neither changes with its page nor needs access to it. Templates never
 * come from private notes.
 */

export const TEMPLATE_NAME_MAX = 80;
export const MAX_TEMPLATES = 300;

export type TemplateSummary = {
  id: string;
  name: string;
  icon: string | null;
  /** Null: offered everywhere. */
  space: { id: string; name: string; icon: string; color: SpaceColor } | null;
  createdByName: string | null;
  updatedAt: Date;
  /** Whether the caller may rename and delete it. */
  canManage: boolean;
};
export type Template = TemplateSummary & { content: TiptapNode };

/** The content as an outline: nothing ticked, nobody named, no dates. */
export function templateContent(node: TiptapNode): TiptapNode {
  const isChip = (child: TiptapNode) =>
    child.marks?.some(
      (mark) =>
        mark.type === "link" &&
        (personOfHref(mark.attrs?.href) !== null || dayOfHref(mark.attrs?.href) !== null),
    );
  const content: TiptapNode[] = [];
  for (const child of node.content ?? []) {
    if (isChip(child)) continue;
    const last = content.at(-1);
    // "Owner: @Mara until 5 May" loses its chips, not leaving two spaces behind.
    if (child.text !== undefined && last?.text?.endsWith(" ") && child.text.startsWith(" ")) {
      const text = child.text.trimStart();
      if (text) content.push({ ...child, text });
      continue;
    }
    content.push(templateContent(child));
  }
  return {
    ...node,
    ...(node.type === "taskItem" ? { attrs: { ...node.attrs, checked: false } } : {}),
    ...(node.content ? { content } : {}),
  };
}
const cleanName = (name: string) => {
  const clean = name.replace(/\s+/g, " ").trim();
  if (!clean) throw invalid("template.name_missing", "A template needs a name.");
  if (clean.length > TEMPLATE_NAME_MAX) {
    throw invalid(
      "template.name_too_long",
      `Template names can be at most ${TEMPLATE_NAME_MAX} characters.`,
      { max: TEMPLATE_NAME_MAX },
    );
  }
  return clean;
};

const columns = (principal: Principal) => ({
  id: pageTemplate.id,
  name: pageTemplate.name,
  icon: pageTemplate.icon,
  space,
  grant: grantLevelSql(principal),
  createdByName: user.name,
  updatedAt: pageTemplate.updatedAt,
});

type Row = {
  id: string;
  name: string;
  icon: string | null;
  space: typeof space.$inferSelect | null;
  grant: Parameters<typeof effectiveSpaceAccess>[2];
  createdByName: string | null;
  updatedAt: Date;
};

const viewOf = (principal: Principal, { grant, space: where, ...row }: Row): TemplateSummary => ({
  ...row,
  space: where && { id: where.id, name: where.name, icon: where.icon, color: where.color },
  canManage: where
    ? canEditPages(effectiveSpaceAccess(principal, where, grant), principal)
    : canManageWorkspace(principal),
});

/** Templates the caller can see, by name. With `spaceId`: those offered in that space. */
export async function listTemplates(
  db: Database,
  principal: Principal,
  input: { spaceId?: string } = {},
): Promise<TemplateSummary[]> {
  const rows = await db
    .select(columns(principal))
    .from(pageTemplate)
    .leftJoin(space, eq(space.id, pageTemplate.spaceId))
    .leftJoin(user, eq(user.id, pageTemplate.createdBy))
    .where(
      and(
        readableTemplateCondition(principal),
        input.spaceId ? or(isNull(pageTemplate.spaceId), eq(pageTemplate.spaceId, input.spaceId)) : undefined,
      ),
    )
    .orderBy(asc(sql`lower(${pageTemplate.name})`), asc(pageTemplate.id))
    .limit(MAX_TEMPLATES);
  return rows.map((row) => viewOf(principal, row));
}

export async function getTemplate(db: Database, principal: Principal, id: string): Promise<Template> {
  const [row] = await db
    .select({ ...columns(principal), content: pageTemplate.content })
    .from(pageTemplate)
    .leftJoin(space, eq(space.id, pageTemplate.spaceId))
    .leftJoin(user, eq(user.id, pageTemplate.createdBy))
    .where(and(eq(pageTemplate.id, id), readableTemplateCondition(principal)))
    .limit(1);
  if (!row) throw notFound("template");
  const { content, ...rest } = row;
  return { ...viewOf(principal, rest), content };
}

/** Templates of a space need edit rights there; those offered everywhere are the admins'. */
async function assertMayManage(db: Database, principal: Principal, spaceId: string | null) {
  if (!spaceId) {
    assert(
      canManageWorkspace(principal),
      "access.admin_only",
      "Only workspace owners and admins manage templates that are offered everywhere.",
    );
    return;
  }
  const access = await spaceAccessFor(db, principal, spaceId);
  if (!access?.level || access.space.archivedAt) throw notFound("space");
  if (access.space.kind !== "standard") throw sharedOnly();
  await assertAiMayWrite(db, principal, access.space);
  assert(
    canEditPages(access.level, principal),
    "template.not_allowed",
    "You need edit rights in this space to change its templates.",
  );
}

const sharedOnly = () =>
  invalid("template.shared_only", "Templates are made from pages in shared spaces, not from private notes.");

/** Saves a page as a template for one space, or for the whole workspace (`spaceId: null`). */
export async function createTemplate(
  db: Database,
  storage: StorageDriver,
  principal: Principal,
  input: { pageId: string; name: string; spaceId: string | null },
  meta?: RequestMeta,
): Promise<TemplateSummary> {
  const { page: source, space: from } = await loadPage(db, principal, input.pageId);
  if (from.kind !== "standard") throw sharedOnly();
  await assertMayManage(db, principal, input.spaceId);
  const name = cleanName(input.name);
  const existing = await db.$count(pageTemplate, eq(pageTemplate.organizationId, principal.organizationId));
  if (existing >= MAX_TEMPLATES) {
    throw invalid("template.too_many", `A workspace can have at most ${MAX_TEMPLATES} templates.`, {
      max: MAX_TEMPLATES,
    });
  }
  const id = createId();
  const files = copyFiles(db, storage, principal);
  try {
    const { content, attach } = await files.copy(templateContent(source.content), {
      prefix: templateFilePrefix(id),
    });
    await db.transaction(async (txn) => {
      const tx = txn as unknown as Database;
      await tx.insert(pageTemplate).values({
        id,
        organizationId: principal.organizationId,
        spaceId: input.spaceId,
        name,
        icon: source.icon,
        content,
        createdBy: principal.userId,
      });
      await attach(tx, null);
    });
  } catch (error) {
    await files.discard();
    throw error;
  }
  await appendAudit(
    db,
    principal,
    {
      action: "template.create",
      target: { type: "template", id, label: name },
      metadata: { pageId: source.id, spaceId: input.spaceId },
    },
    meta,
  );
  const { content: _content, ...created } = await getTemplate(db, principal, id);
  return created;
}

async function manageable(db: Database, principal: Principal, id: string) {
  const template = await getTemplate(db, principal, id);
  await assertMayManage(db, principal, template.space?.id ?? null);
  return template;
}

export async function renameTemplate(
  db: Database,
  principal: Principal,
  id: string,
  input: { name: string },
  meta?: RequestMeta,
): Promise<TemplateSummary> {
  const { content: _content, ...template } = await manageable(db, principal, id);
  const name = cleanName(input.name);
  if (name === template.name) return template;
  const updatedAt = new Date();
  await db.update(pageTemplate).set({ name, updatedAt }).where(eq(pageTemplate.id, id));
  await appendAudit(
    db,
    principal,
    {
      action: "template.rename",
      target: { type: "template", id, label: name },
      metadata: { from: template.name },
    },
    meta,
  );
  return { ...template, name, updatedAt };
}

export async function deleteTemplate(
  db: Database,
  principal: Principal,
  id: string,
  meta?: RequestMeta,
): Promise<void> {
  const template = await manageable(db, principal, id);
  const blobs = await db.transaction(async (tx) => {
    const files = await tx
      .delete(file)
      .where(
        and(
          eq(file.organizationId, principal.organizationId),
          isNull(file.pageId),
          sql`starts_with(${file.storageKey}, ${templateFilePrefix(id)})`,
        ),
      )
      .returning({ key: file.storageKey });
    await tx.delete(pageTemplate).where(eq(pageTemplate.id, id));
    return files.map((f) => f.key);
  });
  if (blobs.length) await queueBlobDeletion(db, principal.organizationId, blobs);
  await appendAudit(
    db,
    principal,
    { action: "template.delete", target: { type: "template", id, label: template.name } },
    meta,
  );
}

const isTemplateFile = (f: { pageId: string | null; storageKey: string }) =>
  !f.pageId && templateOfKey(f.storageKey) !== null;

/** Creates a page from a template, titled like it unless `title` says otherwise. */
export async function createPageFromTemplate(
  db: Database,
  storage: StorageDriver,
  principal: Principal,
  id: string,
  input: { spaceId: string; parentId?: string | null; afterId?: string | null; title?: string },
  meta?: RequestMeta,
): Promise<WrittenPage> {
  const template = await getTemplate(db, principal, id);
  const files = copyFiles(db, storage, principal);
  try {
    const { content, attach } = await files.copy(template.content, { only: isTemplateFile });
    return await db.transaction(async (txn) => {
      const tx = txn as unknown as Database;
      const created = await createPage(
        tx,
        principal,
        { ...input, title: input.title ?? template.name, icon: template.icon, content },
        meta,
        { silent: true, audit: { templateId: id } },
      );
      await attach(tx, created.id);
      return created;
    });
  } catch (error) {
    await files.discard();
    throw error;
  }
}

/** The template's content for a page being written, with files that belong to that page. */
export async function templateContentForPage(
  db: Database,
  storage: StorageDriver,
  principal: Principal,
  id: string,
  pageId: string,
): Promise<{ content: TiptapNode }> {
  const template = await getTemplate(db, principal, id);
  const access = await loadPage(db, principal, pageId);
  await assertAiMayWrite(db, principal, access.space);
  assert(canEditPage(access, principal), "page.edit_not_allowed", "You cannot edit this page.");
  const files = copyFiles(db, storage, principal);
  try {
    const { content, attach } = await files.copy(template.content, { only: isTemplateFile });
    await attach(db, pageId);
    return { content };
  } catch (error) {
    await files.discard();
    throw error;
  }
}
