import type { TiptapNode } from "@octavo/db/schema";
import {
  ACCESS_LEVELS,
  DEFAULT_ACCESS,
  SPACE_AI_ACCESS,
  SPACE_COLORS,
  SUBJECT_TYPES,
} from "@octavo/db/schema";
import { z } from "zod";

export const MarkSchema = z.object({ type: z.string(), attrs: z.record(z.string(), z.unknown()).optional() });

export const TiptapNodeSchema: z.ZodType<TiptapNode> = z.object({
  type: z.string(),
  attrs: z.record(z.string(), z.unknown()).optional(),
  get content() {
    return z.array(TiptapNodeSchema).optional();
  },
  marks: z.array(MarkSchema).optional(),
  text: z.string().optional(),
});

export const SpaceColorSchema = z.enum(SPACE_COLORS);
/** Role names of the first API version; `AccessLevelSchema` is canonical. */
export const SpaceRoleSchema = z.enum(["viewer", "editor", "manager"]);
/** What a person may do in a space: read < comment < edit < manage. */
export const AccessLevelSchema = z.enum(ACCESS_LEVELS);
/** What every workspace member may do in a space; `none`: grants only. */
export const DefaultAccessSchema = z.enum(DEFAULT_ACCESS);
/** What AI clients may do in a space, within the workspace settings. */
export const SpaceAiAccessSchema = z.enum(SPACE_AI_ACCESS);
export const SubjectTypeSchema = z.enum(SUBJECT_TYPES);
/** A person (`user`, a user id) or a group (`group`, a group id). */
export const SubjectRefSchema = z.object({ type: SubjectTypeSchema, id: z.string().min(1).max(64) });
/** A person or group with what a picker shows. */
export const SubjectSchema = SubjectRefSchema.extend({
  name: z.string(),
  email: z.string().nullable(),
  image: z.string().nullable(),
  /** Groups only. */
  memberCount: z.number().nullable(),
});
export const SpaceKindSchema = z.enum(["standard", "personal"]);
export const ScopeSchema = z.enum(["wiki:read", "wiki:write", "notes"]);
/** all: shared wiki and private notes; wiki: shared only; private: private notes incl. memory; memory: memory only. */
export const SearchAreaSchema = z.enum(["all", "wiki", "private", "memory"]);
/** The client that wrote something ("Claude", an API key's name); null when written in the app. */
const ViaSchema = z.string().nullable();
export const WorkspaceRoleSchema = z.enum(["owner", "admin", "editor", "viewer"]);
export const IdSchema = z.string().min(1).max(64);

export const SpaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  description: z.string().nullable(),
  icon: z.string(),
  color: SpaceColorSchema,
  /** First API version: `private` when `defaultAccess` is `none`. */
  visibility: z.enum(["workspace", "private"]),
  /** `personal`: the caller's own private space (notes and AI memory); nobody else can see it. */
  kind: SpaceKindSchema,
  defaultAccess: DefaultAccessSchema,
  aiAccess: SpaceAiAccessSchema,
  /** The caller's level in this space. */
  access: AccessLevelSchema,
  /** First API version name of `access`. */
  role: SpaceRoleSchema,
  canComment: z.boolean(),
  canEdit: z.boolean(),
  /** Settings, access and page restrictions. */
  canManage: z.boolean(),
  /** Pages the caller can see. */
  pageCount: z.number(),
  createdAt: z.date(),
  updatedAt: z.date(),
  archivedAt: z.date().nullable(),
});

export const PageSummarySchema = z.object({
  id: z.string(),
  spaceId: z.string(),
  parentId: z.string().nullable(),
  title: z.string(),
  icon: z.string().nullable(),
  position: z.string(),
  status: z.enum(["draft", "published"]),
  /** An AI memory entry (only in a private space). */
  isMemory: z.boolean(),
  updatedAt: z.date(),
  /** The page has view or edit restrictions of its own; its subpages inherit them. */
  restricted: z.boolean(),
});

export const PageListItemSchema = PageSummarySchema.extend({
  excerpt: z.string(),
  deletedAt: z.date().nullable(),
  spaceName: z.string(),
  spaceSlug: z.string(),
  spaceIcon: z.string(),
  spaceColor: SpaceColorSchema,
  /** In the caller's private space. */
  isPrivate: z.boolean(),
  createdVia: ViaSchema,
  updatedVia: ViaSchema,
  /** The last AI client that wrote the page; kept when people edit it later (AI Act Art. 50). */
  aiEditedVia: ViaSchema,
  updatedByName: z.string().nullable(),
});

const UserRefSchema = z.object({ id: z.string(), name: z.string(), image: z.string().nullable() });

export const PageRecordSchema = z.object({
  id: z.string(),
  spaceId: z.string(),
  parentId: z.string().nullable(),
  title: z.string(),
  slug: z.string(),
  icon: z.string().nullable(),
  content: TiptapNodeSchema,
  contentMarkdown: z.string(),
  excerpt: z.string(),
  position: z.string(),
  status: z.enum(["draft", "published"]),
  version: z.number().int(),
  isMemory: z.boolean(),
  createdVia: ViaSchema,
  updatedVia: ViaSchema,
  /** The last AI client that wrote the page and when; kept when people edit it later (AI Act Art. 50). */
  aiEditedVia: ViaSchema,
  aiEditedAt: z.date().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
  publishedAt: z.date().nullable(),
});

/** A `[[Title]]` from Markdown input and the page it now links to (null: no readable page has that title). */
export const WikiLinkSchema = z.object({ title: z.string(), pageId: z.string().nullable() });

/** Page writes that accept Markdown also report how `[[…]]` links were resolved. */
export const PageWriteSchema = PageRecordSchema.extend({ wikiLinks: z.array(WikiLinkSchema) });

export const PageSchema = PageRecordSchema.extend({
  space: z.object({
    id: z.string(),
    name: z.string(),
    slug: z.string(),
    icon: z.string(),
    color: SpaceColorSchema,
    visibility: z.enum(["workspace", "private"]),
    defaultAccess: DefaultAccessSchema,
    aiAccess: SpaceAiAccessSchema,
    kind: SpaceKindSchema,
  }),
  isPrivate: z.boolean(),
  /** Parents, root first. `hidden`: a parent the caller may not see (no title). */
  breadcrumb: z.array(z.object({ id: z.string(), title: z.string(), hidden: z.boolean() })),
  /** The caller's level in the page's space. */
  access: AccessLevelSchema,
  role: SpaceRoleSchema,
  canComment: z.boolean(),
  /** Space level, scopes and edit restrictions together. */
  canEdit: z.boolean(),
  canManage: z.boolean(),
  /** Whether the caller may change this page's restrictions. */
  canRestrict: z.boolean(),
  /** View or edit restrictions on this page or a page above it. */
  restricted: z.boolean(),
  isFavorite: z.boolean(),
  createdByUser: UserRefSchema.nullable(),
  updatedByUser: UserRefSchema.nullable(),
});

export const LinkedPageSchema = z.object({
  id: z.string(),
  title: z.string(),
  icon: z.string().nullable(),
  spaceId: z.string(),
  spaceName: z.string(),
  spaceSlug: z.string(),
  spaceColor: SpaceColorSchema,
  spaceIcon: z.string(),
  isPrivate: z.boolean(),
  isMemory: z.boolean(),
  updatedAt: z.date(),
});

export const PageLinksSchema = z.object({
  outgoing: z.array(LinkedPageSchema),
  backlinks: z.array(LinkedPageSchema),
});

/** A boolean that also accepts "true" / "false" from REST query strings. */
export const QueryBooleanSchema = z.preprocess(
  (value) => (value === "true" ? true : value === "false" ? false : value),
  z.boolean(),
);
