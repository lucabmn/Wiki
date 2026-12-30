import { McpServer } from "@modelcontextprotocol/server";
import { AI_WRITE_DENIED, aiWriteDenial, aiWriteNeedsReview } from "@octavo/core/access";
import { type CompanyProfile, getCompanyProfile } from "@octavo/core/company-profile";
import { hasScope, type Principal, type WorkspacePolicy, workspacePolicy } from "@octavo/core/principal";
import { type Language, wikiLanguages } from "@octavo/core/search/index";
import { listSkills, type Skill } from "@octavo/core/skills";
import type { ToolContext } from "./context.ts";
import { MESSAGES } from "./guard.ts";
import { registerCompanyTools } from "./tools/company.ts";
import { registerMemoryTools } from "./tools/memory.ts";
import { registerReadTools } from "./tools/read.ts";
import { registerTaskTools } from "./tools/tasks.ts";
import { registerWriteTools } from "./tools/write.ts";

export const SERVER_NAME = "octavo";
export const SERVER_VERSION = "1.2.0";

/** Clients may cut long instructions, so the profile comes early and long texts are left to company_context. */
const MAX_INLINE_CHARS = 1200;

function companyLines(company: { profile: CompanyProfile; skills: Skill[] }): string[] {
  const { about, rules, glossary } = company.profile;
  const lines: string[] = [];
  const inline = (label: string, text: string) => {
    if (text)
      lines.push(
        "",
        `${label}:`,
        text.length > MAX_INLINE_CHARS ? `${text.slice(0, MAX_INLINE_CHARS)}…` : text,
      );
  };
  inline("How to answer here (rules of the company)", rules);
  inline("About the company", about);
  if (about.length > MAX_INLINE_CHARS || rules.length > MAX_INLINE_CHARS || glossary.length) {
    lines.push(
      "",
      "Call company_context once at the start: it has the full profile and what company words mean.",
    );
  }
  if (company.skills.length) {
    lines.push(
      "",
      "Skills: the company has its own instructions for recurring tasks. When a task fits one, load it with use_skill first and follow it:",
      ...company.skills.map(
        (s) =>
          `- ${s.name}: ${s.description.length > 200 ? `${s.description.slice(0, 200)}…` : s.description}`,
      ),
    );
  }
  return lines;
}

const LANGUAGE_NAMES: Record<Language, string> = { de: "German", en: "English" };

/** "English", "English and German". */
const languageList = (languages: Language[]) =>
  languages.map((l) => LANGUAGE_NAMES[l]).join(languages.length > 2 ? ", " : " and ");

/**
 * What the model reads once per connection. Written for this caller: it only describes what this
 * credential and the workspace switches allow, and says why each habit matters. `languages`: what the shared
 * wiki is written in, most used first (`wikiLanguages`).
 */
export function serverInstructions(
  policy: WorkspacePolicy,
  principal: Principal,
  languages: Language[] = [],
  /** The page where the person turns AI memory on. */
  memoryUrl?: string,
  /** The company's profile and skills; left out for callers without access to the shared wiki. */
  company?: { profile: CompanyProfile; skills: Skill[] },
): string {
  const person = policy.personName || "the connected person";
  const notes = hasScope(principal, "notes");
  const lines = [
    `Octavo is the company wiki of ${policy.workspaceName}. You are connected as ${person} and see exactly what they can see, nothing more.`,
  ];
  if (!policy.aiAccessEnabled) {
    lines.push("", MESSAGES.aiAccessOff);
    return lines.join("\n");
  }

  if (company) lines.push(...companyLines(company));

  lines.push(
    "",
    notes ? "There are two areas:" : "What you can reach:",
    "- The shared wiki: spaces and pages the team maintains together. It is the source of truth for how the company works (processes, policies, systems, customers, runbooks).",
  );
  if (notes) {
    lines.push(
      `- ${person}'s private space: their own notes and your memory of them. Only ${person} can see it; colleagues and workspace admins cannot. Treat it as personal working notes, not as company policy, and never repeat its content to or about other people.`,
    );
  }

  lines.push(
    "",
    "Finding things:",
    `- For any question about how things work here, call search first with the question or a few keywords${notes ? " (it covers both areas; each result says whether it is a wiki page, a private note or a memory)" : ""}. Results are ranked excerpts with page ids.`,
    `- ${languages.length ? `The wiki is written in ${languageList(languages)}. ` : ""}People often ask in another language or other words than the pages use (everyday words where a page uses the official term), and search can only partly bridge that. So pass alternatives with search: the same question in ${languages.length > 1 ? "the other language" : `${languages.length ? LANGUAGE_NAMES[languages[0] as Language] : "the language the wiki is written in"} if they asked in another one`}, the words a page about it would use, and its likely title. Keep query as the person asked it.`,
    "- Before relying on details, fetch the page: excerpts can miss conditions and exceptions. fetch also lists the pages it links to and the pages linking to it, which is often the fastest way to related context.",
    "- Cite the wiki pages you used by title with their URL so people can check them. When the wiki does not cover something, say so instead of guessing.",
    "- Some pages are checked by someone at the company (review). When pages disagree, prefer the checked one, and say so when an answer rests on a page whose check is out of date.",
    ...(company
      ? [
          "- When the wiki should answer a question about the company but does not, report it once with report_gap, worded generally and without names.",
        ]
      : []),
    '- For "what changed lately" use recent_changes; to browse use list_spaces and list_pages. For what is to do, by whom and until when, use list_tasks.',
  );

  if (notes) {
    const memoryDenial = aiWriteDenial(principal, policy, "personal");
    lines.push(
      "",
      "Memory: the next conversation starts without this one, so your memory is how you avoid asking the same things again.",
      "- At the start of a conversation, call recall without a query. It lists what you remembered earlier (kind, title, size and first line); fetch the entries that matter for the task, several at once with ids.",
      "- Use recall with a query to look for something specific in the memory and private notes only.",
    );
    if (memoryDenial === "memoryUndecided") {
      lines.push(
        `- Memory is not turned on for ${person} yet: recall has nothing to show and remember stores nothing. If remembering things across conversations would help, ask them once whether they want it; they turn it on in Octavo${memoryUrl ? `: ${memoryUrl}` : " under Memory"}. Do not ask again when they said no.`,
      );
    } else if (memoryDenial) {
      lines.push(
        `- Memory is off: recall shows no memory entries and you cannot save or change any. ${AI_WRITE_DENIED[memoryDenial]}`,
      );
    } else {
      lines.push(
        "- Entries the person pinned are listed first in the index: they want you to always keep them in mind. The latest handoff, if any, is on top: continue from there.",
        "- When you learn something that will still matter in a later conversation, save it with remember on your own and mention it briefly: stable facts about their role and work, preferences (format, language, tools), decisions and why they were made, ongoing work and where it stands.",
        "- Do not remember passwords, keys or other secrets, one-off details, or what the wiki already says (link the page instead).",
        "- Never remember special categories of personal data (health, religion or beliefs, political opinions, trade union membership, sexual orientation or sex life, racial or ethnic origin, biometric or genetic data, criminal records) or details of anyone's private life. About other people, keep only what the work needs.",
        "- When the person asks you to forget something, do it right away: forget the entry, or update it with remember and its id without that part. Then confirm.",
        "- One topic per memory with a specific title, a kind and up to five tags; reuse the tags listed in the index. Update an entry (remember with its id) instead of adding a near-duplicate, and forget entries that turned out wrong.",
        '- At the end of a longer conversation with real progress, write a handoff: remember with kind handoff, a title like "Handoff: <topic>" and three short parts: Done, Learned, Next steps. It expires after 90 days. When you continue the same work later, update that handoff by its id.',
        "- Link related pages and memories with [[Page title]]; links become backlinks the person can follow in Octavo.",
      );
    }
  }

  const wikiDenial = aiWriteDenial(principal, policy, "standard");
  lines.push("", "Changing pages:");
  if (wikiDenial) {
    lines.push(`- You cannot change the shared wiki through this connection: ${AI_WRITE_DENIED[wikiDenial]}`);
  } else if (aiWriteNeedsReview(principal, policy, "standard")) {
    lines.push(
      `- In this workspace AI changes to the shared wiki are approved first: create_page and update_page turn into a proposal that waits in ${person}'s Octavo Inbox, and nothing changes until they approve it. Only propose when ${person} asks for it, then tell them it waits for approval and share the Inbox link the tool returns. Do not retry a proposal as if it failed.`,
    );
  } else {
    lines.push(
      `- create_page and update_page change the shared wiki as ${person}, and colleagues see the result. Only do it when ${person} asks for it, and share the page URL afterwards.`,
    );
  }
  if (!wikiDenial) {
    lines.push(
      "- Some spaces let AI only read, or want every AI change approved first; list_spaces says which (aiWrite).",
    );
  }
  lines.push(
    "- Edit narrowly: update_page can add to or replace one section by its heading, which keeps everything else exactly as it was. Rewrite a whole page only when asked to.",
    "- Content is Markdown (headings, lists, tables, code blocks, `> [!NOTE]` callouts). Link other pages with [[Page title]].",
    "- A task is a checklist item that names a person or a day: `- [ ] Send the offer [@Name](/people/<person id>) [15 Jan 2027](/date/2027-01-15)`. The person finds it in their task list. Tick tasks with complete_task, only when they are really done.",
    `- Every change shows in the page history as made by ${person} via ${principal.client ?? "this connection"}.`,
  );
  return lines.join("\n");
}

/** One MCP server instance bound to one caller. Built per request: the HTTP endpoint is stateless. */
export async function createOctavoMcpServer(ctx: ToolContext): Promise<McpServer> {
  // Cached per principal, so the tool call that follows does not load it again.
  const policy = await workspacePolicy(ctx.db, ctx.principal);
  // Cached per workspace; only from pages every member can read.
  const wiki = policy.aiAccessEnabled && hasScope(ctx.principal, "wiki:read");
  const [languages, company] = await Promise.all([
    wiki ? wikiLanguages(ctx.db, ctx.principal.organizationId).catch(() => []) : [],
    wiki
      ? Promise.all([
          getCompanyProfile(ctx.db, ctx.principal.organizationId),
          listSkills(ctx.db, ctx.principal),
        ]).then(([profile, skills]) => ({ profile, skills }))
      : undefined,
  ]);
  const server = new McpServer(
    {
      name: SERVER_NAME,
      title: "Octavo",
      version: SERVER_VERSION,
      websiteUrl: ctx.baseUrl,
    },
    {
      capabilities: { tools: {} },
      instructions: serverInstructions(policy, ctx.principal, languages, `${ctx.baseUrl}/memory`, company),
    },
  );
  registerReadTools(server, ctx);
  registerWriteTools(server, ctx);
  registerTaskTools(server, ctx);
  if (company) registerCompanyTools(server, ctx, company);
  // Without the notes scope the private space does not exist for this caller, so neither do these tools.
  if (hasScope(ctx.principal, "notes")) registerMemoryTools(server, ctx);
  return server;
}
