import { m } from "@octavo/i18n/messages";
import { WarningCircle } from "@phosphor-icons/react";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { ImportDialog } from "#/features/import/import-dialog.tsx";
import { ConnectGuides } from "#/features/integrations/connect-guides.tsx";
import { CopyButton } from "#/features/integrations/copy.tsx";
import { Connections } from "#/features/integrations/integrations-settings.tsx";
import { orpc } from "#/lib/orpc.ts";
import { overviewQuery } from "./queries.ts";
import { SetupSteps } from "./setup.tsx";

/** How everyone connects the AI they already use, with the open setup steps above for admins. */
export function ConnectScreen() {
  const { data: status } = useSuspenseQuery(orpc.integration.status.queryOptions());
  const { data: overview } = useSuspenseQuery(overviewQuery);
  const { data: connections } = useQuery(orpc.integration.connections.queryOptions());
  const [importing, setImporting] = useState(false);
  const mine = connections?.some((c) => c.mine);
  return (
    <div className="flex flex-col gap-12">
      <SetupSteps overview={overview} onImport={() => setImporting(true)} />
      <ImportDialog open={importing} onOpenChange={setImporting} />

      <section id="connect" aria-labelledby="ai-connect" className="scroll-mt-16">
        <h2 id="ai-connect" className="text-md font-semibold text-fg">
          {m.ai_connect_title()}
        </h2>
        {status.aiAccessEnabled ? null : (
          <p className="mt-4 flex items-center gap-2 rounded-md border border-line bg-raised px-3 py-2.5 text-sm text-muted">
            <WarningCircle size={16} className="shrink-0 text-fg" aria-hidden />
            {status.canManage ? (
              <Link to="/settings/integrations" className="text-fg underline underline-offset-2">
                {m.integrations_access_off_manage()}
              </Link>
            ) : (
              m.integrations_access_off_ask()
            )}
          </p>
        )}
        <div className="mt-3">
          <ConnectGuides
            mcpUrl={status.mcpUrl}
            openApiUrl={status.openApiUrl}
            oauth={status.oauthAvailable}
          />
        </div>
      </section>

      <section aria-labelledby="ai-try">
        <h2 id="ai-try" className="text-md font-semibold text-fg">
          {m.ai_try_title()}
        </h2>
        <ul className="mt-4 divide-y divide-line border-y border-line">
          {[m.ai_try_company(), m.ai_try_skills(), m.ai_try_vacation()].map((question) => (
            <li key={question} className="flex items-center justify-between gap-4 py-2 text-sm text-fg">
              {question}
              <CopyButton value={question} label={m.integrations_copy_named({ label: question })} />
            </li>
          ))}
        </ul>
      </section>

      {mine ? (
        <section aria-labelledby="ai-connected">
          <div className="mb-4 flex items-baseline justify-between gap-4">
            <h2 id="ai-connected" className="text-md font-semibold text-fg">
              {m.ai_connected_title()}
            </h2>
            {status.canManage ? (
              <Link
                to="/settings/integrations"
                className="text-sm text-muted underline-offset-2 hover:text-fg hover:underline"
              >
                {m.ai_connect_settings()}
              </Link>
            ) : null}
          </div>
          <Connections showOwner={false} />
        </section>
      ) : null}
    </div>
  );
}
