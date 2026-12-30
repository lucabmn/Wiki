import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { Dialog } from "@octavo/ui/dialog";
import { IconButton } from "@octavo/ui/icon-button";
import { Menu, MenuItem } from "@octavo/ui/menu";
import { Select } from "@octavo/ui/select";
import { ArrowCounterClockwise, Check, DotsThree, X } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { timeAgo } from "#/lib/format.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { failed, type Gap, type GapStatus, gapsQuery, useRefreshAi } from "./queries.ts";

/** Creates the page that answers the question and opens it. */
function WriteDialog({ gap, onClose }: { gap: Gap; onClose: () => void }) {
  const { data: spaces } = useSuspenseQuery(orpc.space.list.queryOptions());
  const editable = spaces.filter((s) => s.kind === "standard" && s.canEdit);
  const [spaceId, setSpaceId] = useState(editable[0]?.id ?? "");
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const refresh = useRefreshAi();
  const write = useMutation({
    mutationFn: async () => {
      const page = await client.page.create({ spaceId, title: gap.question.slice(0, 200) });
      await client.companyAi.decideGap({ id: gap.id, status: "resolved", pageId: page.id });
      return page;
    },
    onSuccess: async (page) => {
      void refresh();
      void queryClient.invalidateQueries({ queryKey: orpc.space.key() });
      void queryClient.invalidateQueries({ queryKey: orpc.page.tree.key() });
      await navigate({ to: "/pages/$pageId", params: { pageId: page.id }, search: { edit: 1 } });
    },
    onError: failed(m.ai_gaps_failed()),
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={m.ai_gaps_write()}
      description={gap.question}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {m.common_cancel()}
          </Button>
          <Button variant="primary" disabled={!spaceId || write.isPending} onClick={() => write.mutate()}>
            {m.ai_skills_create()}
          </Button>
        </>
      }
    >
      <p className="mb-2 text-sm font-medium text-fg">{m.ai_gaps_write_in()}</p>
      <Select
        aria-label={m.ai_gaps_write_in()}
        value={spaceId}
        options={editable.map((s) => ({ value: s.id, label: s.name }))}
        onValueChange={setSpaceId}
      />
    </Dialog>
  );
}

function GapRow({ gap, onWrite }: { gap: Gap; onWrite: () => void }) {
  const refresh = useRefreshAi();
  const decide = useMutation({
    mutationFn: (status: GapStatus) => client.companyAi.decideGap({ id: gap.id, status }),
    onSuccess: () => refresh(),
    onError: failed(m.ai_gaps_failed()),
  });
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <div className="min-w-0 flex-1 basis-64">
        <p className="text-sm font-medium break-words text-fg">{gap.question}</p>
        <p className="mt-0.5 text-xs text-subtle">
          {m.ai_gaps_count({ count: gap.count })} · {timeAgo(gap.lastAskedAt)}
          {gap.pageId ? (
            <>
              {" · "}
              <Link
                to="/pages/$pageId"
                params={{ pageId: gap.pageId }}
                className="text-muted underline underline-offset-2 hover:text-fg"
              >
                {gap.pageTitle || m.common_untitled()}
              </Link>
            </>
          ) : null}
        </p>
      </div>
      {gap.status === "open" ? (
        <div className="flex items-center gap-1">
          <Button size="sm" onClick={onWrite}>
            {m.ai_gaps_write()}
          </Button>
          <Menu
            align="end"
            trigger={
              <IconButton label={m.ai_gaps_more({ question: gap.question })} size="sm">
                <DotsThree size={18} weight="bold" />
              </IconButton>
            }
          >
            <MenuItem icon={<Check size={16} />} onClick={() => decide.mutate("resolved")}>
              {m.ai_gaps_done()}
            </MenuItem>
            <MenuItem icon={<X size={16} />} onClick={() => decide.mutate("dismissed")}>
              {m.ai_gaps_dismiss()}
            </MenuItem>
          </Menu>
        </div>
      ) : (
        <Button size="sm" variant="ghost" disabled={decide.isPending} onClick={() => decide.mutate("open")}>
          <ArrowCounterClockwise size={14} /> {m.ai_gaps_reopen()}
        </Button>
      )}
    </li>
  );
}

/** Questions the wiki had no answer to, the ones asked most first. Admins only. */
export function GapsSection() {
  const [status, setStatus] = useState<GapStatus>("open");
  const { data: gaps } = useQuery(gapsQuery(status));
  const [writing, setWriting] = useState<Gap | null>(null);
  return (
    <section aria-labelledby="ai-gaps">
      <div className="flex items-center justify-between gap-4 border-b border-line pb-3">
        <h2 id="ai-gaps" className="text-md font-semibold text-fg">
          {m.ai_tab_gaps()}
        </h2>
        <div className="w-36 shrink-0">
          <Select
            aria-label={m.ai_gaps_filter_aria()}
            value={status}
            options={[
              { value: "open", label: m.ai_gaps_open() },
              { value: "resolved", label: m.ai_gaps_resolved() },
              { value: "dismissed", label: m.ai_gaps_dismissed() },
            ]}
            onValueChange={setStatus}
          />
        </div>
      </div>
      {!gaps ? (
        <p className="py-4 text-sm text-muted">{m.common_loading()}</p>
      ) : gaps.length ? (
        <ul className="divide-y divide-line border-b border-line">
          {gaps.map((gap) => (
            <GapRow key={gap.id} gap={gap} onWrite={() => setWriting(gap)} />
          ))}
        </ul>
      ) : (
        <p className="py-4 text-sm text-muted">
          {status === "open" ? m.ai_gaps_empty_open_text() : m.ai_gaps_empty_other()}
        </p>
      )}
      {writing ? <WriteDialog gap={writing} onClose={() => setWriting(null)} /> : null}
    </section>
  );
}
