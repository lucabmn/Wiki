import {
  createShare,
  getShare,
  listShares,
  removeShare,
  renewShare,
  setShareExpiry,
  SHARE_DAYS,
} from "@octavo/core/share";
import { z } from "zod";
import { adminProcedure, sessionProcedure } from "../procedures.ts";
import { IdSchema } from "../schemas.ts";

const Id = z.object({ id: IdSchema });
/** Days the link lasts, counted from now; null: until it is removed. */
const Days = z.union(SHARE_DAYS.map((days) => z.literal(days))).nullable();
const StatusSchema = z.enum(["active", "expired", "off", "draft", "restricted", "trashed"]);

const ShareStateSchema = z.object({
  /** The workspace allows public links. */
  enabled: z.boolean(),
  /** The caller may switch them on for the workspace. */
  canEnable: z.boolean(),
  /** Why the caller cannot share the page; null when they can. */
  blocked: z.enum(["private", "not_allowed", "off", "draft", "managers_only"]).nullable(),
  /** Not every member of the workspace can read the page. */
  closed: z.boolean(),
  share: z
    .object({
      /** Only for people who can edit the page. */
      url: z.string().nullable(),
      /** Everything except `active` means the link does not open right now. */
      status: StatusSchema,
      expiresAt: z.date().nullable(),
      createdAt: z.date(),
    })
    .nullable(),
});

const browserOnly = "Browser sessions only. The link shows this one page, read-only, to anyone who has it.";

/** Public links to single pages. Opening one is a page of its own (`/s/<token>`), not an API call. */
export const shareRouter = {
  get: sessionProcedure
    .route({
      method: "GET",
      path: "/pages/{id}/share",
      summary: "A page's public link",
      description: browserOnly,
      tags: ["Sharing"],
    })
    .input(Id)
    .output(ShareStateSchema)
    .handler(({ context, input }) => getShare(context.db, context.principal, input.id)),

  create: sessionProcedure
    .route({
      method: "POST",
      path: "/pages/{id}/share",
      summary: "Create a page's public link",
      description: browserOnly,
      tags: ["Sharing"],
    })
    .input(Id.extend({ days: Days }))
    .output(ShareStateSchema)
    .handler(({ context, input: { id, ...rest } }) =>
      createShare(context.db, context.principal, id, rest, context.meta),
    ),

  setExpiry: sessionProcedure
    .route({
      method: "PATCH",
      path: "/pages/{id}/share",
      summary: "Change how long a public link lasts",
      description: browserOnly,
      tags: ["Sharing"],
    })
    .input(Id.extend({ days: Days }))
    .output(ShareStateSchema)
    .handler(({ context, input: { id, ...rest } }) =>
      setShareExpiry(context.db, context.principal, id, rest, context.meta),
    ),

  renew: sessionProcedure
    .route({
      method: "POST",
      path: "/pages/{id}/share/renew",
      summary: "Give a public link a new address; the old one stops working",
      description: browserOnly,
      tags: ["Sharing"],
    })
    .input(Id)
    .output(ShareStateSchema)
    .handler(({ context, input }) => renewShare(context.db, context.principal, input.id, context.meta)),

  remove: sessionProcedure
    .route({
      method: "DELETE",
      path: "/pages/{id}/share",
      summary: "Remove a page's public link",
      description:
        "Browser sessions only. People who can edit the page, and workspace admins for every page.",
      tags: ["Sharing"],
    })
    .input(Id)
    .handler(({ context, input }) => removeShare(context.db, context.principal, input.id, context.meta)),

  list: adminProcedure
    .route({
      method: "GET",
      path: "/shares",
      summary: "All public links of the workspace",
      tags: ["Sharing"],
    })
    .output(
      z.array(
        z.object({
          pageId: z.string(),
          /** Null when the admin cannot open the page. */
          title: z.string().nullable(),
          icon: z.string().nullable(),
          spaceName: z.string().nullable(),
          status: StatusSchema,
          expiresAt: z.date().nullable(),
          createdAt: z.date(),
          createdByName: z.string().nullable(),
        }),
      ),
    )
    .handler(({ context }) => listShares(context.db, context.principal)),
};
