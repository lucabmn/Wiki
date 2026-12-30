import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { m } from "@octavo/i18n/messages";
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

// Markup of the guide messages: `ui` is a label in the other product, `link` goes to the API keys.
const ui = ({ children }: { children?: ReactNode }) => <span className="font-medium">{children}</span>;

const link = ({ children }: { children?: ReactNode }) => (
  <Link to="/settings/api-keys" className="text-fg underline underline-offset-2">
    {children}
  </Link>
);

const createKey = () => <ParaglideMessage message={m.integrations_guide_key_create} markup={{ link }} />;

const urlField = (mcpUrl: string) => (
  <CopyField label={m.integrations_guide_url_label()} value={mcpUrl} hideLabel />
);

function ClaudeGuide({ mcpUrl, oauth }: GuideProps) {
  return (
    <>
      <Steps>
        <Step>
          <ParaglideMessage message={m.integrations_guide_claude_step_open} markup={{ ui }} />
        </Step>
        <Step extra={urlField(mcpUrl)}>{m.integrations_guide_claude_step_url()}</Step>
        <Step>
          <ParaglideMessage message={m.integrations_guide_claude_step_connect} markup={{ ui }} />
        </Step>
        <Step>{m.integrations_guide_claude_step_enable()}</Step>
      </Steps>
      {oauth ? null : (
        <div className="mt-4">
          <Warning>{m.integrations_guide_no_oauth()}</Warning>
        </div>
      )}
      <More summary={m.integrations_guide_claude_more()}>
        <Detail title={m.integrations_guide_claude_team_title()}>
          <p>
            <ParaglideMessage message={m.integrations_guide_claude_team_body} markup={{ ui }} />
          </p>
        </Detail>
        <Detail title="Claude Code">
          <CodeSnippet
            label={m.integrations_guide_terminal()}
            code={`claude mcp add --transport http octavo ${mcpUrl}`}
          />
          <p>
            <ParaglideMessage
              message={m.integrations_guide_claude_code_run}
              inputs={{ command: "/mcp" }}
              markup={{
                code: ({ children }) => <code className="font-mono text-[0.92em] text-fg">{children}</code>,
              }}
            />
          </p>
        </Detail>
        <Detail title={m.integrations_guide_claude_code_key_title()}>
          <CodeSnippet
            label={m.integrations_guide_terminal_api_key()}
            code={`claude mcp add --transport http octavo ${mcpUrl} \\\n  --header "Authorization: Bearer oct_your_key"`}
          />
          <p>{createKey()}</p>
        </Detail>
      </More>
    </>
  );
}

/** Most assistants call the server from their own cloud, so a local or plain-HTTP address cannot work. */
function reachableFromInternet(url: string) {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "https:" && !/^(localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(hostname);
  } catch {
    return false;
  }
}

const publicWarning = (mcpUrl: string, client: string) =>
  reachableFromInternet(mcpUrl) ? null : (
    <div className="mt-4">
      <Warning>{m.ai_guide_public({ client })}</Warning>
    </div>
  );

function ChatGptGuide({ mcpUrl }: GuideProps) {
  return (
    <>
      <Steps>
        <Step>
          <ParaglideMessage message={m.ai_guide_chatgpt_step_open} markup={{ ui }} />
        </Step>
        <Step extra={urlField(mcpUrl)}>{m.ai_guide_name_url()}</Step>
        <Step>
          <ParaglideMessage message={m.ai_guide_chatgpt_step_auth} markup={{ ui }} />
        </Step>
        <Step>{m.ai_guide_chatgpt_step_use()}</Step>
      </Steps>
      {publicWarning(mcpUrl, "ChatGPT")}
      <More summary={m.ai_guide_missing_title()}>
        <p>{m.ai_guide_chatgpt_missing()}</p>
      </More>
    </>
  );
}

function CopilotGuide({ mcpUrl }: GuideProps) {
  return (
    <>
      <Steps>
        <Step>
          <ParaglideMessage message={m.ai_guide_copilot_step_open} markup={{ ui }} />
        </Step>
        <Step extra={urlField(mcpUrl)}>{m.ai_guide_name_url()}</Step>
        <Step>
          <ParaglideMessage message={m.ai_guide_copilot_step_auth} markup={{ ui }} />
        </Step>
        <Step>{m.ai_guide_copilot_step_publish()}</Step>
      </Steps>
      {publicWarning(mcpUrl, "Copilot Studio")}
    </>
  );
}

function MistralGuide({ mcpUrl }: GuideProps) {
  return (
    <>
      <Steps>
        <Step>
          <ParaglideMessage message={m.ai_guide_mistral_step_open} markup={{ ui }} />
        </Step>
        <Step extra={urlField(mcpUrl)}>{m.ai_guide_name_url()}</Step>
        <Step>
          <ParaglideMessage message={m.ai_guide_mistral_step_connect} markup={{ ui }} />
        </Step>
      </Steps>
      {publicWarning(mcpUrl, "Le Chat")}
      <More summary={m.ai_guide_missing_title()}>
        <p>{m.ai_guide_mistral_missing()}</p>
      </More>
    </>
  );
}

function LangdockGuide({ mcpUrl, oauth }: GuideProps) {
  return (
    <>
      <Steps>
        <Step>
          <ParaglideMessage message={m.integrations_guide_langdock_step_open} markup={{ ui }} />
        </Step>
        <Step extra={urlField(mcpUrl)}>
          <ParaglideMessage message={m.integrations_guide_langdock_step_url} markup={{ ui }} />
        </Step>
        {oauth ? (
          <Step>
            <ParaglideMessage message={m.integrations_guide_langdock_step_oauth} markup={{ ui }} />
          </Step>
        ) : (
          <Step>
            <ParaglideMessage message={m.integrations_guide_langdock_step_key} markup={{ ui, link }} />
          </Step>
        )}
        <Step>
          <ParaglideMessage message={m.integrations_guide_langdock_step_tools} markup={{ ui }} />
        </Step>
      </Steps>
      {publicWarning(mcpUrl, "Langdock")}
      <More
        summary={oauth ? m.integrations_guide_langdock_more_keys() : m.integrations_guide_langdock_more()}
      >
        <Detail title={m.integrations_guide_langdock_permission_title()}>
          <p>{m.integrations_guide_langdock_permission_body()}</p>
        </Detail>
        {oauth ? (
          <Detail title={m.integrations_guide_langdock_key_title()}>
            <p>
              <ParaglideMessage message={m.integrations_guide_langdock_key_body} markup={{ ui, link }} />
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
          <ParaglideMessage message={m.integrations_guide_other_step_url} markup={{ ui }} />
        </Step>
        <Step>{m.integrations_guide_other_step_sign_in()}</Step>
      </Steps>
      <More summary={m.integrations_guide_other_more()}>
        <Detail title="Gemini CLI">
          <CodeSnippet
            label="settings.json"
            code={JSON.stringify({ mcpServers: { octavo: { httpUrl: mcpUrl } } }, null, 2)}
          />
        </Detail>
        <Detail title="VS Code">
          <p>
            <ParaglideMessage message={m.ai_guide_vscode} markup={{ ui }} />
          </p>
        </Detail>
        <Detail title={m.integrations_guide_other_config_title({ file: "mcp.json" })}>
          <CodeSnippet label="mcp.json" code={config} />
          <p>{createKey()}</p>
        </Detail>
        <Detail title={m.integrations_guide_other_rest_title()}>
          <CopyField label={m.integrations_guide_other_openapi_label()} value={openApiUrl} hideLabel />
          <p>{m.integrations_guide_other_rest_body()}</p>
        </Detail>
      </More>
    </>
  );
}

type GuideProps = { mcpUrl: string; openApiUrl: string; oauth: boolean };

export function ConnectGuides(props: GuideProps) {
  return (
    <Tabs
      variant="pills"
      items={[
        { value: "claude", label: "Claude", content: <ClaudeGuide {...props} /> },
        { value: "chatgpt", label: "ChatGPT", content: <ChatGptGuide {...props} /> },
        { value: "copilot", label: "Copilot", content: <CopilotGuide {...props} /> },
        { value: "mistral", label: "Le Chat", content: <MistralGuide {...props} /> },
        { value: "langdock", label: "Langdock", content: <LangdockGuide {...props} /> },
        { value: "other", label: m.integrations_guide_tab_other(), content: <OtherGuide {...props} /> },
      ]}
    />
  );
}
