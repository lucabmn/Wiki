import { McpServer } from "@modelcontextprotocol/server";
import { AI_WRITE_DENIED, aiWriteDenial } from "@octavo/core/access";
import { hasScope, type Principal, type WorkspacePolicy, workspacePolicy } from "@octavo/core/principal";
import { type Language, wikiLanguages } from "@octavo/core/search/index";
import type { ToolContext } from "./context.ts";
import { MESSAGES } from "./guard.ts";
import { registerMemoryTools } from "./tools/memory.ts";
import { registerReadTools } from "./tools/read.ts";
import { registerWriteTools } from "./tools/write.ts";

export const SERVER_NAME = "octavo";
export const SERVER_VERSION = "1.1.0";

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
    '- For "what changed lately" use recent_changes; to browse use list_spaces and list_pages.',
  );

  if (notes) {
    const memoryDenial = aiWriteDenial(principal, policy, "personal");
    lines.push(
      "",
      "Memory: the next conversation starts without this one, so your memory is how you avoid asking the same things again.",
      "- At the start of a conversation, call recall without a query. It lists what you remembered earlier (title and first line); fetch an entry when it matters for the task.",
      "- Use recall with a query to look for something specific in the memory and private notes only.",
    );
    if (memoryDenial) {
      lines.push(`- You cannot save or change memories right now: ${AI_WRITE_DENIED[memoryDenial]}`);
    } else {
      lines.push(
        "- When you learn something that will still matter in a later conversation, save it with remember on your own and mention it briefly: stable facts about their role and work, preferences (format, language, tools), decisions and why they were made, ongoing work and where it stands.",
        "- Do not remember passwords, keys or other secrets, one-off details, or what the wiki already says (link the page instead). Keep what you write about other people to the work context.",
        "- One topic per memory with a specific title. Update an entry (remember with its id) instead of adding a near-duplicate, and forget entries that turned out wrong or that the person wants gone.",
        "- Link related pages and memories with [[Page title]]; links become backlinks the person can follow in Octavo.",
      );
    }
  }

  const wikiDenial = aiWriteDenial(principal, policy, "standard");
  lines.push("", "Changing pages:");
  if (wikiDenial) {
    lines.push(`- You cannot change the shared wiki through this connection: ${AI_WRITE_DENIED[wikiDenial]}`);
  } else {
    lines.push(
      `- create_page and update_page change the shared wiki as ${person}, and colleagues see the result. Only do it when ${person} asks for it, and share the page URL afterwards.`,
    );
  }
  lines.push(
    "- Edit narrowly: update_page can add to or replace one section by its heading, which keeps everything else exactly as it was. Rewrite a whole page only when asked to.",
    "- Content is Markdown (headings, lists, tables, code blocks, `> [!NOTE]` callouts). Link other pages with [[Page title]].",
    `- Every change shows in the page history as made by ${person} via ${principal.client ?? "this connection"}.`,
  );
  return lines.join("\n");
}

/** One MCP server instance bound to one caller. Built per request: the HTTP endpoint is stateless. */
export async function createOctavoMcpServer(ctx: ToolContext): Promise<McpServer> {
  // Cached per principal, so the tool call that follows does not load it again.
  const policy = await workspacePolicy(ctx.db, ctx.principal);
  // Cached per workspace; only from pages every member can read.
  const languages =
    policy.aiAccessEnabled && hasScope(ctx.principal, "wiki:read")
      ? await wikiLanguages(ctx.db, ctx.principal.organizationId).catch(() => [])
      : [];
  const server = new McpServer(
    {
      name: SERVER_NAME,
      title: "Octavo",
      version: SERVER_VERSION,
      websiteUrl: ctx.baseUrl,
    },
    {
      capabilities: { tools: {} },
      instructions: serverInstructions(policy, ctx.principal, languages),
    },
  );
  registerReadTools(server, ctx);
  registerWriteTools(server, ctx);
  // Without the notes scope the private space does not exist for this caller, so neither do these tools.
  if (hasScope(ctx.principal, "notes")) registerMemoryTools(server, ctx);
  return server;
}
