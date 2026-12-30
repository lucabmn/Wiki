/// <reference types="node" />
/**
 * End-to-end check of /mcp with API keys, against a running Octavo.
 *
 *   node packages/mcp/scripts/e2e-api-key.ts <base-url> <writer-key> <viewer-key> [private-space-name]
 *
 * The writer key should have all three scopes (wiki:read, wiki:write, notes) so the memory tools are
 * exercised; the viewer key belongs to another member. Neither may ever see the writer's private notes.
 *
 * Uses the official MCP client over Streamable HTTP (2026-07-28, falling back as the client decides), then
 * replays the 2025-06-18 handshake by hand, the way most connectors still talk today.
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

type ToolResult = {
  isError?: boolean;
  content: Array<{ type: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
};

const [baseUrl, writerKey, viewerKey, privateSpace = "IT & Security"] = process.argv.slice(2);
if (!baseUrl || !writerKey || !viewerKey) {
  console.error("Usage: node e2e-api-key.ts <base-url> <writer-key> <viewer-key> [private-space-name]");
  process.exit(2);
}
const mcpUrl = new URL("/mcp", baseUrl);
let failures = 0;

function check(label: string, ok: boolean, detail = "") {
  if (!ok) failures++;
  console.info(`${ok ? "ok  " : "FAIL"} ${label}${detail ? `  (${detail})` : ""}`);
}

const textOf = (r: ToolResult) => r.content.map((c) => c.text ?? "").join("\n");

async function connect(key: string) {
  const client = new Client({ name: "octavo-e2e", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(mcpUrl, {
    requestInit: { headers: { Authorization: `Bearer ${key}` } },
  });
  await client.connect(transport);
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args })) as ToolResult;
  return { client, call };
}

async function settings(key: string) {
  const res = await fetch(new URL("/api/v1/integrations", baseUrl), {
    headers: { Authorization: `Bearer ${key}` },
  });
  return (await res.json()) as { aiWriteEnabled: boolean };
}

// Writer key: every tool.
const writer = await connect(writerKey);
check("protocol version negotiated", true, writer.client.getNegotiatedProtocolVersion?.() ?? "unknown");
const { tools } = await writer.client.listTools();
const hasNotes = tools.some((t) => t.name === "recall");
check(
  `lists ${hasNotes ? 13 : 10} tools`,
  tools.length === (hasNotes ? 13 : 10),
  tools.map((t) => t.name).join(", "),
);
check("instructions present", (writer.client.getInstructions() ?? "").includes("search"));

const spaces = await writer.call("list_spaces");
// The caller's own private space is listed first; the wiki checks below use shared spaces.
const spaceList = (
  (spaces.structuredContent?.spaces ?? []) as Array<{ id: string; name: string; private: boolean }>
).filter((s) => !s.private);
check("list_spaces", !spaces.isError && spaceList.length > 0, spaceList.map((s) => s.name).join(", "));
const privateRow = spaceList.find((s) => s.name === privateSpace);

const pages = await writer.call("list_pages", { space: spaceList[0]?.name ?? "" });
const pageList = (pages.structuredContent?.pages ?? []) as Array<{ id: string; title: string }>;
check("list_pages", !pages.isError && pageList.length > 0, `${pageList.length} pages`);

const search = await writer.call("search", { query: "how do I set up the VPN", limit: 3 });
const hits = (search.structuredContent?.results ?? []) as Array<{ id: string; title: string; url: string }>;
check("search", !search.isError, search.isError ? textOf(search) : hits.map((h) => h.title).join(" | "));

const target = hits[0]?.id ?? pageList[0]?.id ?? "";
const fetched = await writer.call("fetch", { id: target });
check(
  "fetch",
  !fetched.isError && String(fetched.structuredContent?.url).startsWith(baseUrl),
  String(fetched.structuredContent?.title),
);

const privatePages = privateRow ? await writer.call("list_pages", { space: privateRow.id }) : null;
const privatePageId = ((privatePages?.structuredContent?.pages ?? []) as Array<{ id: string }>)[0]?.id;

const { aiWriteEnabled } = await settings(writerKey);
const created = await writer.call("create_page", {
  space: spaceList[0]?.name ?? "",
  title: `MCP end-to-end check ${new Date().toISOString()}`,
  markdown: "Written by the **end-to-end** script.\n\n- one\n- two",
});
if (aiWriteEnabled) {
  check(
    "create_page",
    !created.isError,
    (created.structuredContent?.url as string | undefined) ?? textOf(created),
  );
  const id = (created.structuredContent?.id as string | undefined) ?? "";
  const updated = await writer.call("update_page", { id, markdown: "Appended line.", mode: "append" });
  check("update_page append", !updated.isError, textOf(updated).split("\n")[0]);
  const reread = await writer.call("fetch", { id });
  check("append visible in fetch", textOf(reread).includes("Appended line."));
} else {
  check(
    "create_page refused while AI writes are off",
    Boolean(created.isError) && /Allow AI to write/.test(textOf(created)),
  );
}

// Company AI: profile -> skill as tool, prompt and extension file -> gap.
const company = await writer.call("company_context");
const skills = (company.structuredContent?.skills ?? []) as Array<{ name: string }>;
check("company_context", !company.isError, `${skills.length} skills`);
const skillName = skills[0]?.name;
if (skillName) {
  const skill = await writer.call("use_skill", { name: skillName });
  check("use_skill", !skill.isError && String(skill.structuredContent?.instructions).length > 0, skillName);
  const { prompts } = await writer.client.listPrompts();
  check("skills are prompts too", prompts.length === skills.length);
  const prompt = await writer.client.getPrompt({ name: skillName, arguments: { request: "Test" } });
  check("prompt carries the skill", JSON.stringify(prompt.messages).includes(`name: \\\"${skillName}`));
  const uri = `skill://octavo/${skillName}/SKILL.md`;
  const file = await writer.client.readResource({ uri });
  check("skill file over the extension", JSON.stringify(file.contents).includes(skillName), uri);
}
const noSkill = await writer.call("use_skill", { name: "no-such-skill" });
check("unknown skill is refused", Boolean(noSkill.isError), textOf(noSkill).slice(0, 80));
const gap = await writer.call("report_gap", { question: "Who empties the end-to-end test bin?" });
check("report_gap", ["added", "counted"].includes(String(gap.structuredContent?.outcome)), textOf(gap));

// Memory: remember -> recall (index and search) -> scoped search -> update by id -> forget.
let memoryId = "";
let seededMemoryId = "";
if (hasNotes) {
  const before = await writer.call("recall");
  seededMemoryId = ((before.structuredContent?.memories ?? []) as Array<{ id: string }>)[0]?.id ?? "";
  check("recall index", !before.isError, `${String(before.structuredContent?.total)} entries`);
  const word = `zephyr${Date.now().toString(36)}`;
  const saved = await writer.call("remember", {
    title: `E2E memory ${word}`,
    content: `The person likes ${word} summaries. Related: [[Release process]].`,
  });
  memoryId = (saved.structuredContent?.id as string | undefined) ?? "";
  check(
    "remember",
    !saved.isError && saved.structuredContent?.outcome === "created",
    textOf(saved).split("\n")[0],
  );
  let found = false;
  // The search index is filled by a background worker; give it a few seconds.
  for (let i = 0; i < 20 && !found; i++) {
    const hit = await writer.call("recall", { query: `${word} summaries` });
    found = ((hit.structuredContent?.results ?? []) as Array<{ id: string }>).some((r) => r.id === memoryId);
    if (!found) await new Promise((r) => setTimeout(r, 500));
  }
  check("recall with a query finds the new memory", found);
  const scoped = await writer.call("search", { query: `${word} summaries`, scope: "memory" });
  const scopedHit = (
    (scoped.structuredContent?.results ?? []) as Array<{ id: string; memory: boolean; private: boolean }>
  ).find((r) => r.id === memoryId);
  check("search scope memory flags the hit", Boolean(scopedHit?.memory && scopedHit.private));
  const wikiOnly = await writer.call("search", { query: `${word} summaries`, scope: "wiki" });
  check(
    "search scope wiki leaves memory out",
    !((wikiOnly.structuredContent?.results ?? []) as Array<{ id: string }>).some((r) => r.id === memoryId),
  );
  const merged = await writer.call("remember", { title: `e2e MEMORY ${word}`, content: "Second fact." });
  check(
    "same title merges",
    merged.structuredContent?.outcome === "merged" && merged.structuredContent?.id === memoryId,
  );
  const section = await writer.call("update_page", {
    id: memoryId,
    mode: "prepend",
    markdown: "## Summary\n\nShort.\n\n## Details",
  });
  check("update_page on a memory", !section.isError, textOf(section).split("\n")[0]);
  const replaced = await writer.call("update_page", {
    id: memoryId,
    mode: "replace_section",
    section: "Summary",
    markdown: "Very short.",
  });
  check("update_page replace_section", !replaced.isError);
  const memoryText = textOf(await writer.call("fetch", { id: memoryId }));
  check(
    "section edit kept the rest",
    /## Summary\s+Very short\.\s+## Details[\s\S]*Second fact\./.test(memoryText) &&
      !/\nShort\./.test(memoryText),
  );
}
await writer.client.close();

// Viewer key: cannot see the private space, cannot write.
const viewer = await connect(viewerKey);
const viewerSpaces = await viewer.call("list_spaces");
const viewerNames = (
  (viewerSpaces.structuredContent?.spaces ?? []) as Array<{ name: string; private: boolean }>
)
  .filter((s) => !s.private)
  .map((s) => s.name);
check("viewer does not see the private space", !viewerNames.includes(privateSpace), viewerNames.join(", "));
if (privatePageId) {
  const leak = await viewer.call("fetch", { id: privatePageId });
  const missing = await viewer.call("fetch", { id: "doesnotexist0" });
  check(
    "viewer gets 'not found' for a private page, same as a missing one",
    Boolean(leak.isError) &&
      textOf(leak).replace(privatePageId, "X") === textOf(missing).replace("doesnotexist0", "X"),
  );
}
const viewerWrite = await viewer.call("create_page", {
  space: viewerNames[0] ?? "",
  title: "x",
  markdown: "x",
});
check(
  "viewer key cannot write to the shared wiki",
  Boolean(viewerWrite.isError),
  textOf(viewerWrite).slice(0, 80),
);
for (const [label, id] of [
  ["new memory", memoryId],
  ["seeded memory", seededMemoryId],
] as const) {
  if (!id) continue;
  const leak = await viewer.call("fetch", { id });
  const missing = await viewer.call("fetch", { id: "doesnotexist0" });
  check(
    `another member gets 'not found' for the writer's ${label}`,
    Boolean(leak.isError) && textOf(leak).replace(id, "X") === textOf(missing).replace("doesnotexist0", "X"),
  );
  const leakSearch = await viewer.call("search", { query: "summaries memory preferences" });
  check(`another member's search never returns the ${label}`, !JSON.stringify(leakSearch).includes(id));
  const leakForget = await viewer.call("forget", { id });
  check(`another member cannot forget the ${label}`, Boolean(leakForget.isError));
}
await viewer.client.close();

if (memoryId) {
  const cleanup = await connect(writerKey);
  const gone = await cleanup.call("forget", { id: memoryId });
  check("forget", !gone.isError, textOf(gone));
  const after = await cleanup.call("recall");
  check(
    "forgotten memory left the index",
    !((after.structuredContent?.memories ?? []) as Array<{ id: string }>).some((m) => m.id === memoryId),
  );
  await cleanup.client.close();
}

// 2025-era handshake by hand (what Claude and Langdock send today).
async function rpc(body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(mcpUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${writerKey}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...headers,
    },
    body: JSON.stringify(body),
  });
  const raw = await res.text();
  const json = raw.startsWith("{")
    ? raw
    : (raw
        .split("\n")
        .find((l) => l.startsWith("data: "))
        ?.slice(6) ?? "{}");
  return {
    status: res.status,
    body: JSON.parse(json) as { result?: Record<string, unknown>; error?: unknown },
  };
}
const init = await rpc({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "legacy", version: "1" } },
});
check(
  "2025-06-18 initialize",
  init.status === 200 && init.body.result?.protocolVersion === "2025-06-18",
  JSON.stringify(init.body.result?.serverInfo),
);
const v = { "MCP-Protocol-Version": "2025-06-18" };
const note = await fetch(mcpUrl, {
  method: "POST",
  headers: {
    Authorization: `Bearer ${writerKey}`,
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    ...v,
  },
  body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
});
check("initialized notification accepted", note.status === 202, String(note.status));
const legacyList = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" }, v);
check("2025 tools/list", ((legacyList.body.result?.tools as unknown[]) ?? []).length === tools.length);
const legacyCall = await rpc(
  { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "list_spaces", arguments: {} } },
  v,
);
check(
  "2025 tools/call",
  legacyCall.body.result?.isError !== true && Boolean(legacyCall.body.result?.structuredContent),
);

const unauth = await fetch(mcpUrl, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: "{}",
});
check(
  "no credential -> 401 with resource_metadata",
  unauth.status === 401 && /resource_metadata=/.test(unauth.headers.get("www-authenticate") ?? ""),
);

console.info(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
