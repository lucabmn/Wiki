/// <reference types="node" />
/**
 * The full OAuth path an MCP connector takes, against a running Octavo, driven like a real client:
 * 401 challenge -> protected-resource metadata -> authorization-server metadata -> dynamic client
 * registration -> authorization code + PKCE through the real /login and /oauth/consent pages (Edge via
 * Playwright) -> token -> MCP tool calls, including the memory tools of the `notes` scope -> refresh ->
 * revoke in Settings › Integrations -> calls fail.
 *
 *   node packages/mcp/scripts/e2e-oauth.ts <base-url> [email] [password] [screenshot-dir]
 *
 * The registered redirect URI is Claude's hosted callback; the browser never leaves Octavo because the
 * script intercepts that navigation and reads the code from it.
 */
import { createHash, randomBytes } from "node:crypto";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { chromium } from "playwright-core";

const [
  baseUrl = "http://localhost:3000",
  email = "mara@fernhill.example",
  password = "octavo-demo-2026",
  shots,
] = process.argv.slice(2);
const mcpUrl = new URL("/mcp", baseUrl).toString();
const redirectUri = "https://claude.ai/api/mcp/auth_callback";
let failures = 0;

function check(label: string, ok: boolean, detail = "") {
  if (!ok) failures++;
  console.info(`${ok ? "ok  " : "FAIL"} ${label}${detail ? `  (${detail})` : ""}`);
}

const b64url = (buf: Buffer) => buf.toString("base64url");
const json = async (res: Response) => (await res.json()) as Record<string, unknown>;

// 1. Discovery, starting from an unauthenticated call like a connector does.
const challenge = await fetch(mcpUrl, {
  method: "POST",
  headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
});
const wwwAuth = challenge.headers.get("www-authenticate") ?? "";
const prmUrl = /resource_metadata="([^"]+)"/.exec(wwwAuth)?.[1] ?? "";
check("401 with WWW-Authenticate resource_metadata", challenge.status === 401 && Boolean(prmUrl), wwwAuth);

const prm = await json(await fetch(prmUrl));
check("protected resource metadata names /mcp", prm.resource === mcpUrl, String(prm.resource));
const issuer = String((prm.authorization_servers as string[])[0]);
const issuerUrl = new URL(issuer);
const asMetaUrl = `${issuerUrl.origin}/.well-known/oauth-authorization-server${issuerUrl.pathname.replace(/\/$/, "")}`;
const as = await json(await fetch(asMetaUrl));
check("authorization server metadata (RFC 8414 path)", as.issuer === issuer, asMetaUrl);
check("PKCE S256 advertised", (as.code_challenge_methods_supported as string[]).includes("S256"));
check("DCR endpoint advertised", typeof as.registration_endpoint === "string");
check(
  "CIMD advertised with public clients",
  as.client_id_metadata_document_supported === true &&
    (as.token_endpoint_auth_methods_supported as string[]).includes("none"),
);

// 2. Dynamic client registration, as claude.ai does it.
const registration = await fetch(String(as.registration_endpoint), {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    client_name: "Claude",
    redirect_uris: [redirectUri],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  }),
});
const client = await json(registration);
const clientId = String(client.client_id);
check("dynamic client registration", registration.status === 201 || registration.status === 200, clientId);

// 3. Authorization code + PKCE through the real pages.
const verifier = b64url(randomBytes(32));
const authorize = new URL(String(as.authorization_endpoint));
for (const [k, v] of Object.entries({
  response_type: "code",
  client_id: clientId,
  redirect_uri: redirectUri,
  scope: "wiki:read wiki:write notes offline_access",
  state: b64url(randomBytes(12)),
  code_challenge: b64url(createHash("sha256").update(verifier).digest()),
  code_challenge_method: "S256",
  resource: mcpUrl,
}))
  authorize.searchParams.set(k, v);

const browser = await chromium.launch({ channel: "msedge", headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
let callback: URL | null = null;
await page.route("https://claude.ai/**", async (route) => {
  callback = new URL(route.request().url());
  await route.fulfill({ status: 200, contentType: "text/plain", body: "callback captured" });
});

page.on("pageerror", (error) => console.error(`page error: ${error.message}`));

await page.goto(authorize.toString());
// Match on host and path: the encoded redirect_uri puts "claude.ai" into every query string.
const at = (path: string) => (url: URL) => url.origin === new URL(baseUrl).origin && url.pathname === path;
const atClaude = (url: URL) => url.hostname === "claude.ai";
await page.waitForURL(at("/login"));
check("signed-out browser lands on /login", at("/login")(new URL(page.url())));
const loginUrl = page.url();
// In dev, a hot reload can land between hydration and the click; the form then submits natively. Retry.
for (let attempt = 1; attempt <= 3; attempt++) {
  if (attempt > 1) await page.goto(loginUrl);
  // Let React hydrate the form, or the click submits it natively.
  await page.waitForFunction(() => {
    const form = document.querySelector("form");
    return Boolean(form && Object.keys(form).some((k) => k.startsWith("__reactProps")));
  });
  await page.waitForTimeout(500);
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', password);
  const signedIn = page
    .waitForResponse((r) => r.url().includes("/api/auth/sign-in/email"), { timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  await page.click('button[type="submit"]');
  if (await signedIn) break;
}
const settled = (u: URL) => atClaude(u) || at("/oauth/consent")(u) || at("/home")(u);
if (!settled(new URL(page.url())))
  await page
    .waitForURL((u) => atClaude(u) || at("/oauth/consent")(u) || at("/home")(u), {
      timeout: 30_000,
      waitUntil: "commit",
    })
    .catch(async () => {
      if (settled(new URL(page.url()))) return; // got there; only the load event never came
      if (shots) await page.screenshot({ path: `${shots}/oauth-login-stuck.png` });
      console.error(`after sign-in the browser stayed on ${page.url()}`);
    });
const continued = at("/oauth/consent")(new URL(page.url()));
check("sign-in continues to /oauth/consent", continued, new URL(page.url()).pathname);
if (!continued) {
  // Signed in now; restarting the authorization reaches consent directly.
  await page.goto(authorize.toString());
  await page.waitForURL(at("/oauth/consent"));
}
await page.getByRole("button", { name: "Allow" }).waitFor();
check("consent names the client", (await page.textContent("h1"))?.includes("Claude") ?? false);
check("consent shows the redirect host", (await page.content()).includes("claude.ai"));
if (shots) await page.screenshot({ path: `${shots}/oauth-consent-e2e.png` });
await page.getByRole("button", { name: "Allow" }).click();
for (let i = 0; i < 60 && !callback; i++) await new Promise((r) => setTimeout(r, 500));
const code = (callback as URL | null)?.searchParams.get("code") ?? "";
check("authorization code returned to the redirect URI", Boolean(code));
check("iss returned (RFC 9207)", (callback as URL | null)?.searchParams.get("iss") === issuer);

// 4. Token exchange (form-encoded, as connectors send it).
const tokenRes = await fetch(String(as.token_endpoint), {
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    client_id: clientId,
    code_verifier: verifier,
    resource: mcpUrl,
  }),
});
const tokens = await json(tokenRes);
const accessToken = (tokens.access_token as string | undefined) ?? "";
check("token exchange", tokenRes.ok && accessToken.split(".").length === 3, `scope=${String(tokens.scope)}`);
check("notes scope granted", String(tokens.scope).split(" ").includes("notes"), String(tokens.scope));
check("refresh token issued", typeof tokens.refresh_token === "string");

// 5. MCP over Streamable HTTP with the access token.
async function mcp(token: string) {
  const c = new Client({ name: "octavo-oauth-e2e", version: "1.0.0" });
  await c.connect(
    new StreamableHTTPClientTransport(new URL(mcpUrl), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  return c;
}
const session = await mcp(accessToken);
const tools = await session.listTools();
check(
  "tools/list with OAuth token (memory tools included)",
  tools.tools.length === 10 && tools.tools.some((t) => t.name === "recall"),
  tools.tools.map((t) => t.name).join(", "),
);
check(
  "instructions ask to recall first",
  /call recall without a query/.test(session.getInstructions() ?? ""),
);
const spaces = (await session.callTool({ name: "list_spaces", arguments: {} })) as { isError?: boolean };
check("list_spaces with OAuth token", !spaces.isError);
const search = (await session.callTool({ name: "search", arguments: { query: "on-call rota" } })) as {
  isError?: boolean;
  structuredContent?: { results?: Array<{ title: string }> };
};
check(
  "search with OAuth token",
  !search.isError,
  search.structuredContent?.results?.map((r) => r.title).join(" | "),
);
type Result = {
  isError?: boolean;
  content: Array<{ text?: string }>;
  structuredContent?: Record<string, unknown>;
};
const tool = async (name: string, args: Record<string, unknown> = {}) =>
  (await session.callTool({ name, arguments: args })) as Result;
const index = await tool("recall");
const memories = (index.structuredContent?.memories ?? []) as Array<{
  id: string;
  title: string;
  updatedVia: string | null;
}>;
check(
  "recall lists the memory index",
  !index.isError && memories.length > 0,
  memories.map((m) => `${m.title} via ${m.updatedVia}`).join(" | "),
);
const remembered = await tool("remember", {
  title: `OAuth e2e ${new Date().toISOString()}`,
  content: "Prefers the [[Release process]] summary as a table.",
});
const memoryId = (remembered.structuredContent?.id as string | undefined) ?? "";
check(
  "remember over OAuth",
  !remembered.isError && remembered.structuredContent?.outcome === "created",
  remembered.content[0]?.text,
);
const memoryPage = await tool("fetch", { id: memoryId });
check(
  "memory recorded as written via Claude, linked to the wiki page",
  (memoryPage.structuredContent?.metadata as { updatedVia?: string; memory?: boolean } | undefined)
    ?.updatedVia === "Claude" &&
    (
      (memoryPage.structuredContent?.links as { outgoing?: Array<{ title: string }> } | undefined)
        ?.outgoing ?? []
    ).some((l) => l.title === "Release process"),
);
const forgotten = await tool("forget", { id: memoryId });
check("forget over OAuth", !forgotten.isError, forgotten.content[0]?.text);
await session.close();

const refreshed = await json(
  await fetch(String(as.token_endpoint), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: String(tokens.refresh_token),
      client_id: clientId,
      resource: mcpUrl,
    }),
  }),
);
check("refresh grant", typeof refreshed.access_token === "string");

// 6. Revoke in Settings › Integrations, then the old tokens stop working.
await page.goto(new URL("/settings/integrations", baseUrl).toString());
const row = page
  .getByRole("listitem")
  .filter({ hasText: "Claude", has: page.getByRole("button", { name: /^Disconnect/ }) })
  .first();
if (shots) {
  await row.waitFor();
  await page.screenshot({ path: `${shots}/integrations-connected-e2e.png`, fullPage: true });
}
await row.getByRole("button", { name: /Disconnect/ }).click();
await page.getByRole("dialog").getByRole("button", { name: "Disconnect" }).click();
await row.waitFor({ state: "detached", timeout: 15_000 });
check("disconnected in Settings › Integrations", true);

const after = await fetch(mcpUrl, {
  method: "POST",
  headers: {
    Authorization: `Bearer ${(refreshed.access_token as string | undefined) ?? accessToken}`,
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  },
  body: JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } },
  }),
});
check("revoked access token -> 401", after.status === 401, after.headers.get("www-authenticate") ?? "");
const refreshAfter = await fetch(String(as.token_endpoint), {
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: String(refreshed.refresh_token ?? tokens.refresh_token),
    client_id: clientId,
  }),
});
check("revoked refresh token -> invalid_grant", (await json(refreshAfter)).error === "invalid_grant");

await browser.close();
console.info(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
