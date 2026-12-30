import { createHash } from "node:crypto";
import type { GetPromptResult, McpServer } from "@modelcontextprotocol/server";
import { SkillsExtension } from "@modelcontextprotocol/server/ext/skills";
import { appendAudit } from "@octavo/core/audit";
import { personToken } from "@octavo/core/chips";
import { MAX_GAP_QUESTION, MAX_SKILL_NAME } from "@octavo/core/company-ai-options";
import type { CompanyProfile } from "@octavo/core/company-profile";
import { DomainError } from "@octavo/core/errors";
import { reportGap } from "@octavo/core/gaps";
import { listPeople } from "@octavo/core/people";
import { workspacePolicy } from "@octavo/core/principal";
import { absoluteLinks, type Skill, type SkillDetail, skillDetails, skillFile } from "@octavo/core/skills";
import { z } from "zod";
import { pageUrl, type ToolContext } from "../context.ts";
import { runTool } from "../guard.ts";

const readOnly = { readOnlyHint: true, openWorldHint: false, idempotentHint: true } as const;

const MAX_PEOPLE = 50;

const contextOutput = z.object({
  company: z.string(),
  about: z.string().describe("Who the company is."),
  rules: z.string().describe("How to answer here; set by the company's admins."),
  glossary: z.array(z.object({ term: z.string(), meaning: z.string() })),
  skills: z.array(
    z.object({ name: z.string(), title: z.string(), description: z.string(), url: z.string() }),
  ),
  people: z
    .array(z.object({ id: z.string(), name: z.string() }))
    .describe(`Colleagues to name on pages and give tasks to, at most ${MAX_PEOPLE}.`),
});

const skillOutput = z.object({
  name: z.string(),
  title: z.string(),
  description: z.string(),
  url: z.string(),
  instructions: z.string().describe("What to do, as Markdown."),
});

const skillLine = (s: Skill) => `- ${s.name}: ${s.description}`;

const skillNotFound = (name: string, skills: Skill[]) =>
  new DomainError(
    "NOT_FOUND",
    skills.length
      ? `There is no skill "${name}". Available: ${skills.map((s) => s.name).join(", ")}.`
      : "This company has no skills you can use yet.",
    undefined,
    "not_found.skill",
  );

export function registerCompanyTools(
  server: McpServer,
  ctx: ToolContext,
  company: { profile: CompanyProfile; skills: Skill[] },
) {
  const { profile, skills } = company;

  server.registerTool(
    "company_context",
    {
      title: "About the company",
      description:
        "Who this company is, how it wants AI to answer, what its own words and abbreviations mean, and which " +
        "skills (ready-made instructions for recurring tasks) it offers. Also the names and ids of the people " +
        "here, to mention them or give them a task. Call it once at the start of a conversation about the " +
        "company or before writing anything in its name.",
      inputSchema: z.object({
        person: z
          .string()
          .trim()
          .min(1)
          .max(100)
          .optional()
          .describe("Only list people whose name matches, when you look for someone's id."),
      }),
      outputSchema: contextOutput,
      annotations: { ...readOnly, title: "About the company" },
    },
    ({ person }) =>
      runTool(ctx, { action: "ai.company_context", access: "read", request: {} }, async () => {
        const { workspaceName } = await workspacePolicy(ctx.db, ctx.principal);
        const people = await listPeople(ctx.db, ctx.principal, {
          limit: MAX_PEOPLE + 1,
          ...(person ? { q: person } : {}),
        });
        const more = people.length > MAX_PEOPLE;
        const shown = people.slice(0, MAX_PEOPLE).map(({ id, name }) => ({ id, name }));
        const text = [
          `# ${workspaceName}`,
          profile.about || "(No company profile yet.)",
          ...(profile.rules ? ["## How to answer here", profile.rules] : []),
          ...(profile.glossary.length
            ? ["## Company words", profile.glossary.map((g) => `- ${g.term}: ${g.meaning}`).join("\n")]
            : []),
          ...(skills.length
            ? ["## Skills (load one with use_skill before doing the task)", skills.map(skillLine).join("\n")]
            : []),
          "## People (write them like this in Markdown)",
          shown.map((p) => `- ${personToken(p)}`).join("\n") || `Nobody here is called "${person}".`,
          ...(more ? ["There are more people: pass `person` with a name to find someone."] : []),
        ].join("\n\n");
        return {
          text,
          structured: {
            company: workspaceName,
            about: profile.about,
            rules: profile.rules,
            glossary: profile.glossary,
            skills: skills.map((s) => ({
              name: s.name,
              title: s.title,
              description: s.description,
              url: pageUrl(ctx, s.pageId),
            })),
            people: shown,
          },
          metadata: { resultCount: skills.length },
        };
      }),
  );

  server.registerTool(
    "use_skill",
    {
      title: "Use a company skill",
      description:
        "Load the company's own instructions for a recurring task, such as writing a quote or answering a " +
        "complaint, and follow them. Call it before doing a task one of these skills covers." +
        (skills.length ? `\n\nSkills:\n${skills.map(skillLine).join("\n")}` : " There are none yet."),
      inputSchema: z.object({
        name: z.string().trim().min(1).max(MAX_SKILL_NAME).describe("The skill's name from the list."),
      }),
      outputSchema: skillOutput,
      annotations: { ...readOnly, title: "Use a company skill" },
    },
    ({ name }) =>
      runTool(ctx, { action: "ai.use_skill", access: "read", request: {} }, async () => {
        const [skill] = await skillDetails(ctx.db, ctx.principal, name.toLowerCase());
        if (!skill) throw skillNotFound(name, skills);
        const instructions = absoluteLinks(skill.markdown, ctx.baseUrl);
        const url = pageUrl(ctx, skill.pageId);
        return {
          text: `# Skill: ${skill.title}\n\nFollow these instructions of the company. Linked wiki pages can be read with fetch.\nSource: ${url}\n\n---\n\n${instructions || "(This skill has no instructions yet.)"}`,
          structured: {
            name: skill.name,
            title: skill.title,
            description: skill.description,
            url,
            instructions,
          },
          target: { type: "page", id: skill.pageId, label: skill.title },
          metadata: { skill: skill.name },
        };
      }),
  );

  server.registerTool(
    "report_gap",
    {
      title: "Report missing knowledge",
      description:
        "Tell the company that its wiki does not answer a question it should answer, so someone can write the " +
        "page. Call it once when search (also with other words) found nothing that answers a question about how " +
        "the company works. Not for general knowledge, personal matters or questions about individual people. " +
        "Admins see the question, not who asked.",
      inputSchema: z.object({
        question: z
          .string()
          .trim()
          .min(3)
          .max(MAX_GAP_QUESTION)
          .describe(
            "The missing knowledge as one general question in the wiki's language, without names of people or " +
              'customers and without confidential details, e.g. "Wie lange ist die Kündigungsfrist im Wartungsvertrag?"',
          ),
      }),
      outputSchema: z.object({ outcome: z.enum(["added", "counted", "full"]) }),
      annotations: {
        title: "Report missing knowledge",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    ({ question }) =>
      // The question stays out of the audit log: next to the person's name it would say who asked.
      runTool(ctx, { action: "ai.report_gap", access: "read", request: {} }, async () => {
        const { outcome } = await reportGap(ctx.db, ctx.principal, { question });
        const text = {
          added: "Noted: the company's admins see that the wiki is missing this.",
          counted: "This was already known to be missing; it now counts as asked once more.",
          full: "Not stored: the list of missing knowledge is full.",
        }[outcome];
        return { text, structured: { outcome }, metadata: { outcome_kind: outcome } };
      }),
  );

  registerSkillPrompts(server, ctx, skills);
  attachSkills(server, ctx);
}

async function auditSkillUse(ctx: ToolContext, skill: SkillDetail, how: "prompt" | "extension") {
  await appendAudit(
    ctx.db,
    ctx.principal,
    {
      action: "ai.use_skill",
      target: { type: "page", id: skill.pageId, label: skill.title },
      metadata: {
        skill: skill.name,
        how,
        outcome: "ok",
        ...(ctx.clientId ? { clientId: ctx.clientId } : {}),
        ...(ctx.principal.client ? { client: ctx.principal.client } : {}),
      },
    },
    ctx.meta,
  );
}

/** Every skill also as a prompt: many clients list prompts in their "/" menu, so people can pick one. */
function registerSkillPrompts(server: McpServer, ctx: ToolContext, skills: Skill[]) {
  for (const { name, title, description } of skills) {
    server.registerPrompt(
      name,
      {
        title: title || name,
        description,
        argsSchema: z.object({ request: z.string().max(10_000).optional().describe("What it is about.") }),
      },
      async ({ request }): Promise<GetPromptResult> => {
        const [skill] = await skillDetails(ctx.db, ctx.principal, name);
        if (!skill) throw skillNotFound(name, []);
        await auditSkillUse(ctx, skill, "prompt");
        const { text } = skillFile(skill, ctx.baseUrl);
        return {
          description,
          messages: [
            {
              role: "user",
              content: {
                type: "text",
                text: `Follow this skill of the company.\n\n${text}${request ? `\n---\n\n${request}` : ""}`,
              },
            },
          ],
        };
      },
    );
  }
}

const SKILL_ROOT = "skill://octavo/";
const skillUri = (name: string) => `${SKILL_ROOT}${name}/SKILL.md`;
const nameFromUri = (uri: string) =>
  uri.startsWith(SKILL_ROOT) && uri.endsWith("/SKILL.md")
    ? uri.slice(SKILL_ROOT.length, -"/SKILL.md".length)
    : null;

/**
 * The same skills through the MCP Skills extension (SEP-2640), for clients that load skills on their own.
 * Read per request with the caller's rights; nothing is cached across people.
 */
function attachSkills(server: McpServer, ctx: ToolContext) {
  const entry = (skill: SkillDetail) => {
    const { frontmatter, text } = skillFile(skill, ctx.baseUrl);
    const bytes = Buffer.from(text, "utf8");
    const uri = skillUri(skill.name);
    const digest = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
    return { uri, frontmatter, resources: [{ uri, digest, size: bytes.byteLength }] };
  };
  const one = async (uri: string) => {
    const name = nameFromUri(uri);
    return name ? (await skillDetails(ctx.db, ctx.principal, name))[0] : undefined;
  };
  new SkillsExtension({
    baseUri: SKILL_ROOT,
    source: {
      list: async () => ({ skills: (await skillDetails(ctx.db, ctx.principal)).map(entry) }),
      get: async (uri) => {
        const skill = await one(uri);
        return skill && entry(skill);
      },
      read: async (uri) => {
        const skill = await one(uri);
        if (!skill) return undefined;
        await auditSkillUse(ctx, skill, "extension");
        return { text: skillFile(skill, ctx.baseUrl).text, mimeType: "text/markdown" };
      },
      listResources: async () =>
        (await skillDetails(ctx.db, ctx.principal)).map((skill) => ({
          uri: skillUri(skill.name),
          name: skill.name,
          title: skill.title,
          description: skill.description,
          mimeType: "text/markdown",
        })),
    },
  }).attach(server);
}
