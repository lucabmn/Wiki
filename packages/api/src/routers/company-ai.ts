import { companyAiOverview, pageKnowledge } from "@octavo/core/company-ai";
import {
  MAX_ABOUT_CHARS,
  MAX_GAP_QUESTION,
  MAX_GLOSSARY,
  MAX_MEANING_CHARS,
  MAX_RULES_CHARS,
  MAX_SKILL_DESCRIPTION,
  MAX_SKILL_NAME,
  MAX_TERM_CHARS,
} from "@octavo/core/company-ai-options";
import { getCompanyProfile, updateCompanyProfile } from "@octavo/core/company-profile";
import { decideGap, listGaps, reportGap } from "@octavo/core/gaps";
import { REVIEW_STATES } from "@octavo/core/review-state";
import { listReviews, listUnchecked, removeReview, verifyPage } from "@octavo/core/reviews";
import { listSkills, removeSkill, setSkill, skillDetails, skillFile, skillUses } from "@octavo/core/skills";
import { notFound } from "@octavo/core/errors";
import { listSpaces } from "@octavo/core/spaces";
import { GAP_STATUSES } from "@octavo/db/schema";
import { z } from "zod";
import { adminProcedure, authedProcedure, sessionProcedure } from "../procedures.ts";
import { IdSchema, QueryBooleanSchema } from "../schemas.ts";

const tags = ["Company AI"];
const DAY = 86_400_000;
/** Uses of a skill are counted over this many days. */
const USE_DAYS = 30;

const ProfileSchema = z.object({
  about: z.string(),
  rules: z.string(),
  glossary: z.array(z.object({ term: z.string(), meaning: z.string() })),
  updatedAt: z.date().nullable(),
  updatedByName: z.string().nullable(),
});

const SkillStateSchema = z.object({ name: z.string(), description: z.string(), enabled: z.boolean() });

const SkillSchema = SkillStateSchema.extend({
  pageId: z.string(),
  title: z.string(),
  icon: z.string().nullable(),
  spaceId: z.string(),
  spaceName: z.string(),
  spaceSlug: z.string(),
  updatedAt: z.date(),
});

const ReviewStateSchema = z.enum(REVIEW_STATES);

const ReviewSchema = z.object({
  /** verified: checked and unchanged; changed: edited since; due: to be checked again. */
  state: ReviewStateSchema,
  verifiedAt: z.date(),
  verifiedByName: z.string().nullable(),
  ownerId: z.string().nullable(),
  ownerName: z.string().nullable(),
  intervalMonths: z.number().nullable(),
  dueAt: z.date().nullable(),
});

const GapSchema = z.object({
  id: z.string(),
  question: z.string(),
  /** How often it came up. */
  count: z.number(),
  status: z.enum(GAP_STATUSES),
  pageId: z.string().nullable(),
  pageTitle: z.string().nullable(),
  lastAskedAt: z.date(),
  createdAt: z.date(),
});

const PageId = z.object({ pageId: IdSchema });

/** What turns any connected AI into the company's own: profile, skills, checked pages and knowledge gaps. */
export const companyAiRouter = {
  overview: authedProcedure
    .route({ method: "GET", path: "/company-ai", summary: "Where the company AI setup stands", tags })
    .output(
      z.object({
        canManage: z.boolean(),
        hasProfile: z.boolean(),
        skills: z.number(),
        reviews: z.object({
          pages: z.number(),
          verified: z.number(),
          /** Changed since the check, or due again. */
          attention: z.number(),
          /** Of these, the ones the caller looks after. */
          mine: z.number(),
        }),
        connections: z.number(),
        members: z.number(),
        openGaps: z.number().nullable(),
      }),
    )
    .handler(({ context }) => companyAiOverview(context.db, context.principal)),

  profile: authedProcedure
    .route({
      method: "GET",
      path: "/company-profile",
      summary: "The company profile every connected AI gets",
      description: "Who the company is, how AI should answer, and what company words mean.",
      tags,
    })
    .output(ProfileSchema)
    .handler(({ context }) => getCompanyProfile(context.db, context.principal.organizationId)),

  updateProfile: adminProcedure
    .route({ method: "PATCH", path: "/company-profile", summary: "Change the company profile", tags })
    .input(
      z.object({
        about: z.string().max(MAX_ABOUT_CHARS).optional(),
        rules: z.string().max(MAX_RULES_CHARS).optional(),
        glossary: z
          .array(
            z.object({ term: z.string().max(MAX_TERM_CHARS), meaning: z.string().max(MAX_MEANING_CHARS) }),
          )
          .max(MAX_GLOSSARY)
          .optional(),
      }),
    )
    .output(ProfileSchema)
    .handler(({ context, input }) =>
      updateCompanyProfile(context.db, context.principal, input, context.meta),
    ),

  skills: authedProcedure
    .route({
      method: "GET",
      path: "/skills",
      summary: "Skills: wiki pages that tell AI how the company does something",
      tags,
    })
    .input(
      z
        .object({
          /** Also the ones switched off. */
          all: QueryBooleanSchema.optional(),
        })
        .optional(),
    )
    .output(z.array(SkillSchema.extend({ uses: z.number(), canManage: z.boolean() })))
    .handler(async ({ context, input }) => {
      const all = context.principal.via === "session" && input?.all === true;
      const skills = await listSkills(context.db, context.principal, { all });
      const uses = await skillUses(
        context.db,
        context.principal,
        skills.map((s) => s.pageId),
        new Date(Date.now() - USE_DAYS * DAY),
      );
      const admin = context.principal.role === "owner" || context.principal.role === "admin";
      const managed = new Set(
        context.principal.via === "session"
          ? (await listSpaces(context.db, context.principal))
              .filter((s) => s.canManage || (admin && s.canEdit))
              .map((s) => s.id)
          : [],
      );
      return skills.map(({ version: _v, ...skill }) => ({
        ...skill,
        uses: uses.get(skill.pageId) ?? 0,
        canManage: managed.has(skill.spaceId),
      }));
    }),

  skill: authedProcedure
    .route({
      method: "GET",
      path: "/skills/{name}",
      summary: "One skill as an Agent Skills SKILL.md file",
      tags,
    })
    .input(z.object({ name: z.string().min(1).max(MAX_SKILL_NAME) }))
    .output(SkillStateSchema.omit({ enabled: true }).extend({ pageId: z.string(), file: z.string() }))
    .handler(async ({ context, input }) => {
      const [skill] = await skillDetails(context.db, context.principal, input.name);
      if (!skill) throw notFound("skill");
      return {
        name: skill.name,
        description: skill.description,
        pageId: skill.pageId,
        file: skillFile(skill).text,
      };
    }),

  setSkill: sessionProcedure
    .route({
      method: "PUT",
      path: "/pages/{pageId}/skill",
      summary: "Make a page a skill, or change its name, description or switch",
      tags,
    })
    .input(
      PageId.extend({
        name: z.string().trim().max(MAX_SKILL_NAME).optional(),
        description: z.string().trim().max(MAX_SKILL_DESCRIPTION),
        enabled: z.boolean().optional(),
      }),
    )
    .output(SkillStateSchema)
    .handler(({ context, input: { pageId, ...rest } }) =>
      setSkill(context.db, context.principal, pageId, rest, context.meta),
    ),

  removeSkill: sessionProcedure
    .route({
      method: "DELETE",
      path: "/pages/{pageId}/skill",
      summary: "Stop using a page as a skill (the page stays)",
      tags,
    })
    .input(PageId)
    .output(z.object({ ok: z.literal(true) }))
    .handler(async ({ context, input }) => {
      await removeSkill(context.db, context.principal, input.pageId, context.meta);
      return { ok: true as const };
    }),

  page: authedProcedure
    .route({
      method: "GET",
      path: "/pages/{pageId}/knowledge",
      summary: "Whether a page is checked, and whether it is a skill",
      tags,
    })
    .input(PageId)
    .output(
      z.object({
        skill: SkillStateSchema.nullable(),
        review: ReviewSchema.nullable(),
        canManageSkill: z.boolean(),
        canReview: z.boolean(),
      }),
    )
    .handler(({ context, input }) => pageKnowledge(context.db, context.principal, input.pageId)),

  reviews: authedProcedure
    .route({ method: "GET", path: "/reviews", summary: "Checked pages, the ones to check again first", tags })
    .input(
      z
        .object({
          /** Only pages the caller looks after. */
          mine: QueryBooleanSchema.optional(),
          /** Only pages that changed since their check or are due. */
          attention: QueryBooleanSchema.optional(),
          limit: z.coerce.number().int().min(1).max(200).default(100),
        })
        .optional(),
    )
    .output(
      z.array(
        z.object({
          id: z.string(),
          title: z.string(),
          icon: z.string().nullable(),
          spaceName: z.string(),
          state: ReviewStateSchema,
          verifiedAt: z.date(),
          dueAt: z.date().nullable(),
          ownerId: z.string().nullable(),
          ownerName: z.string().nullable(),
        }),
      ),
    )
    .handler(({ context, input }) => listReviews(context.db, context.principal, input)),

  unchecked: authedProcedure
    .route({
      method: "GET",
      path: "/reviews/unchecked",
      summary: "Pages nobody checked yet, the ones AI reads most first",
      tags,
    })
    .input(z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }).optional())
    .output(
      z.array(
        z.object({
          id: z.string(),
          title: z.string(),
          icon: z.string().nullable(),
          spaceName: z.string(),
          aiReads: z.number(),
          updatedAt: z.date(),
        }),
      ),
    )
    .handler(({ context, input }) => listUnchecked(context.db, context.principal, input)),

  verify: sessionProcedure
    .route({
      method: "PUT",
      path: "/pages/{pageId}/review",
      summary: "Confirm that a page is right (people only)",
      tags,
    })
    .input(
      PageId.extend({
        version: z.number().int().positive(),
        /** Check again after this many months; null: no date. */
        intervalMonths: z.number().int().positive().nullable(),
        ownerId: IdSchema.optional(),
      }),
    )
    .output(ReviewSchema)
    .handler(({ context, input: { pageId, ...rest } }) =>
      verifyPage(context.db, context.principal, pageId, rest, context.meta),
    ),

  removeReview: sessionProcedure
    .route({ method: "DELETE", path: "/pages/{pageId}/review", summary: "Take a page's check back", tags })
    .input(PageId)
    .output(z.object({ ok: z.literal(true) }))
    .handler(async ({ context, input }) => {
      await removeReview(context.db, context.principal, input.pageId, context.meta);
      return { ok: true as const };
    }),

  gaps: adminProcedure
    .route({ method: "GET", path: "/gaps", summary: "Questions the wiki could not answer", tags })
    .input(
      z
        .object({
          status: z.enum(GAP_STATUSES).default("open"),
          limit: z.coerce.number().int().min(1).max(500).default(100),
        })
        .optional(),
    )
    .output(z.array(GapSchema))
    .handler(({ context, input }) => listGaps(context.db, context.principal, input)),

  reportGap: authedProcedure
    .route({
      method: "POST",
      path: "/gaps",
      summary: "Report a question the wiki does not answer",
      description:
        "Workspace admins see the question and how often it came up, never who asked. Word it generally: no " +
        "names of people or customers and no confidential details.",
      tags,
    })
    .input(z.object({ question: z.string().trim().min(3).max(MAX_GAP_QUESTION) }))
    .output(z.object({ outcome: z.enum(["added", "counted", "full"]) }))
    .handler(({ context, input }) => reportGap(context.db, context.principal, input)),

  decideGap: adminProcedure
    .route({ method: "PATCH", path: "/gaps/{id}", summary: "Resolve, dismiss or reopen a gap", tags })
    .input(
      z.object({
        id: IdSchema,
        status: z.enum(GAP_STATUSES),
        /** The page that answers it now. */
        pageId: IdSchema.nullable().optional(),
      }),
    )
    .output(z.object({ ok: z.literal(true) }))
    .handler(async ({ context, input: { id, ...rest } }) => {
      await decideGap(context.db, context.principal, id, rest, context.meta);
      return { ok: true as const };
    }),
};
