import { Tabs } from "@octavo/ui/tabs";
import { CaretRight, WarningCircle } from "@phosphor-icons/react";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { CodeSnippet, CopyField } from "./copy.tsx";

function Steps({ children }: { children: ReactNode }) {
  return <ol className="flex list-none flex-col gap-3 [counter-reset:step]">{children}</ol>;
}

function Step({ children, extra }: { children: ReactNode; extra?: ReactNode }) {
  return (
    <li className="flex min-w-0 gap-3 [counter-increment:step] before:flex before:size-6 before:shrink-0 before:items-center before:justify-center before:rounded-pill before:border before:border-line before:text-xs before:font-medium before:text-muted before:content-[counter(step)]">
      <div className="flex min-w-0 flex-1 flex-col gap-2 pt-0.5 text-sm text-fg">
        <p>{children}</p>
        {extra}
      </div>
    </li>
  );
}

/** Detail most people never need, folded away under one line. */
function More({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <details className="group mt-5 border-t border-line pt-3">
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-sm text-sm text-muted hover:text-fg [&::-webkit-details-marker]:hidden">
        <CaretRight
          size={14}
          aria-hidden
          className="transition-transform duration-(--dur-fast) group-open:rotate-90 motion-reduce:transition-none"
        />
        {summary}
      </summary>
      <div className="mt-4 flex flex-col gap-5 text-sm text-muted">{children}</div>
    </details>
  );
}

function Detail({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <h4 className="font-medium text-fg">{title}</h4>
      {children}
    </section>
  );
}

function Warning({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-center gap-2 text-sm text-muted">
      <WarningCircle size={16} className="shrink-0 text-fg" aria-hidden />
      {children}
    </p>
  );
}

const Ui = ({ children }: { children: ReactNode }) => <span className="font-medium">{children}</span>;

const keyLink = (
  <Link to="/settings/api-keys" className="text-fg underline underline-offset-2">
    API keys
  </Link>
);

const urlField = (mcpUrl: string) => <CopyField label="Remote MCP server URL" value={mcpUrl} hideLabel />;

const noOAuth = <Warning>Sign-in is not set up on this server. Use an API key.</Warning>;

function ClaudeGuide({ mcpUrl, oauth }: GuideProps) {
  return (
    <>
      <Steps>
        <Step>
          Open <Ui>Customize › Connectors › Add custom connector</Ui>
        </Step>
        <Step extra={urlField(mcpUrl)}>Name it Octavo, paste the URL</Step>
        <Step>
          Choose <Ui>Add</Ui>, then <Ui>Connect</Ui> and <Ui>Allow</Ui>
        </Step>
        <Step>Turn Octavo on in a chat’s tools menu</Step>
      </Steps>
      {oauth ? null : <div className="mt-4">{noOAuth}</div>}
      <More summary="Team plans and Claude Code">
        <Detail title="Team and Enterprise">
          <p>
            An owner adds it once under <Ui>Organization settings › Connectors</Ui>. Everyone then connects
            their own account.
          </p>
        </Detail>
        <Detail title="Claude Code">
          <CodeSnippet label="Terminal" code={`claude mcp add --transport http octavo ${mcpUrl}`} />
          <p>
            Then run <code className="font-mono text-[0.92em] text-fg">/mcp</code>, pick octavo and sign in.
          </p>
        </Detail>
        <Detail title="Claude Code with an API key">
          <CodeSnippet
            label="Terminal, with an API key"
            code={`claude mcp add --transport http octavo ${mcpUrl} \\\n  --header "Authorization: Bearer oct_your_key"`}
          />
          <p>Create the key in {keyLink}.</p>
        </Detail>
      </More>
    </>
  );
}

/** Langdock calls the server from its own cloud, so a local or plain-HTTP address cannot work. */
function reachableFromInternet(url: string) {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "https:" && !/^(localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(hostname);
  } catch {
    return false;
  }
}

function LangdockGuide({ mcpUrl, oauth }: GuideProps) {
  return (
    <>
      <Steps>
        <Step>
          Open <Ui>Integrations › Create › Integration › Connect remote MCP</Ui>
        </Step>
        <Step extra={urlField(mcpUrl)}>
          Paste the URL, keep <Ui>Streamable HTTP</Ui>
        </Step>
        {oauth ? (
          <Step>
            Choose <Ui>OAuth 2.0 (Dynamic Client Registration)</Ui>, then <Ui>Connect</Ui> and <Ui>Allow</Ui>
          </Step>
        ) : (
          <Step>
            Choose <Ui>API Key</Ui>, header <Ui>Authorization: Bearer</Ui>, paste a key from {keyLink}
          </Step>
        )}
        <Step>
          Choose <Ui>List Server Features</Ui>, pick tools, <Ui>Save</Ui>
        </Step>
      </Steps>
      {reachableFromInternet(mcpUrl) ? null : (
        <div className="mt-4">
          <Warning>Langdock needs a public HTTPS address.</Warning>
        </div>
      )}
      <More summary={oauth ? "Permissions and API keys" : "Permissions"}>
        <Detail title="Permission">
          <p>You need “Create integrations” in Langdock.</p>
        </Detail>
        {oauth ? (
          <Detail title="API key instead of sign-in">
            <p>
              Choose <Ui>API Key</Ui> with header <Ui>Authorization: Bearer</Ui> and paste a key from{" "}
              {keyLink}. Everyone using the integration then acts as the person who made the key.
            </p>
          </Detail>
        ) : null}
      </More>
    </>
  );
}

function OtherGuide({ mcpUrl, openApiUrl }: GuideProps) {
  const config = JSON.stringify(
    {
      mcpServers: {
        octavo: { type: "http", url: mcpUrl, headers: { Authorization: "Bearer oct_your_key" } },
      },
    },
    null,
    2,
  );
  return (
    <>
      <Steps>
        <Step extra={urlField(mcpUrl)}>
          Add the URL as a <Ui>Streamable HTTP</Ui> server
        </Step>
        <Step>Sign in with OAuth, or use an API key</Step>
      </Steps>
      <More summary="API key config and REST API">
        <Detail title="mcp.json with an API key">
          <CodeSnippet label="mcp.json" code={config} />
          <p>Create the key in {keyLink}.</p>
        </Detail>
        <Detail title="REST API">
          <CopyField label="OpenAPI document" value={openApiUrl} hideLabel />
          <p>Same API keys, for scripts and tools without MCP.</p>
        </Detail>
      </More>
    </>
  );
}

type GuideProps = { mcpUrl: string; openApiUrl: string; oauth: boolean };

export function ConnectGuides(props: GuideProps) {
  return (
    <Tabs
      items={[
        { value: "claude", label: "Claude", content: <ClaudeGuide {...props} /> },
        { value: "langdock", label: "Langdock", content: <LangdockGuide {...props} /> },
        { value: "other", label: "Other clients", content: <OtherGuide {...props} /> },
      ]}
    />
  );
}
