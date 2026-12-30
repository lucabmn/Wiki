import type { AppOutputs } from "@octavo/api";
import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { Input } from "@octavo/ui/input";
import { Select } from "@octavo/ui/select";
import { Skeleton } from "@octavo/ui/skeleton";
import { Switch } from "@octavo/ui/switch";
import { toast } from "@octavo/ui/toast";
import { ArrowsClockwise, ArrowSquareOut, Copy } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { copyText } from "#/lib/clipboard.ts";
import { errorMessage } from "#/lib/errors.ts";
import { dateTimeFormat } from "#/lib/format.ts";
import { client, orpc } from "#/lib/orpc.ts";

type State = AppOutputs["share"]["get"];
type Share = NonNullable<State["share"]>;

const DAYS = [7, 30, 90] as const;
type Expiry = "current" | "never" | `${(typeof DAYS)[number]}`;
const daysOf = (value: Exclude<Expiry, "current">) =>
  value === "never" ? null : (DAYS.find((d) => String(d) === value) ?? null);

const day = (date: Date) => dateTimeFormat({ dateStyle: "medium" }).format(date);

export const notChanged = (error: unknown) =>
  toast.add({ type: "error", title: m.share_toast_failed(), description: errorMessage(error) });

/** Turns public links on or off for the whole workspace. */
export function usePublicLinksSwitch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (publicLinksEnabled: boolean) => client.workspace.update({ publicLinksEnabled }),
    onSuccess: async (_saved, on) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: orpc.workspace.key() }),
        queryClient.invalidateQueries({ queryKey: orpc.share.key() }),
      ]);
      toast.add({ title: on ? m.share_toast_enabled() : m.share_toast_disabled() });
    },
    onError: notChanged,
  });
}

/** What the reader of the dialog has to know about this link; nothing when it simply works. */
function statusText({ closed, blocked }: State, share: Share): string | null {
  switch (share.status) {
    case "active":
      return closed ? m.share_closed_hint() : null;
    case "expired":
      return share.expiresAt ? m.share_status_expired({ date: day(share.expiresAt) }) : null;
    case "restricted":
      return blocked ? m.share_status_restricted_wait() : m.share_status_restricted();
    case "draft":
      return m.share_status_draft();
    default:
      return null;
  }
}

function blockedText(state: State): string | null {
  switch (state.blocked) {
    case "off":
      return state.share ? m.share_status_off() : m.share_blocked_off();
    case "draft":
      return state.share ? null : m.share_blocked_draft();
    case "managers_only":
      return m.share_blocked_managers();
    case "not_allowed":
      return m.share_blocked_edit();
    default:
      return null;
  }
}

function LinkControls({ share, canChange, pageId }: { share: Share; canChange: boolean; pageId: string }) {
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState(false);
  const store = (next: State) => {
    queryClient.setQueryData(orpc.share.get.queryKey({ input: { id: pageId } }), next);
    void queryClient.invalidateQueries({ queryKey: orpc.share.list.key() });
  };
  const expiry = useMutation({
    mutationFn: (value: Exclude<Expiry, "current">) =>
      client.share.setExpiry({ id: pageId, days: daysOf(value) }),
    onSuccess: (next) => {
      store(next);
      toast.add({ title: m.share_toast_expiry() });
    },
    onError: notChanged,
  });
  const renew = useMutation({
    mutationFn: () => client.share.renew({ id: pageId }),
    onSuccess: (next) => {
      store(next);
      setAsking(false);
      toast.add({ title: m.share_toast_renewed() });
    },
    onError: notChanged,
  });
  const { url, expiresAt } = share;
  if (!url) return null;
  return (
    <div className="mt-4 flex flex-col gap-3">
      <div className="flex gap-2">
        <Input
          readOnly
          value={url}
          aria-label={m.share_public_url()}
          onFocus={(e) => e.currentTarget.select()}
          className="min-w-0 flex-1 text-muted"
        />
        <Button
          className="pointer-coarse:h-10"
          onClick={() => void copyText(url, m.page_toast_link_copied())}
        >
          <Copy size={16} />
          {m.share_public_copy()}
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted">{m.share_expiry()}</span>
        <div className="w-44">
          <Select<Expiry>
            aria-label={m.share_expiry()}
            value={expiresAt ? "current" : "never"}
            disabled={!canChange || expiry.isPending}
            onValueChange={(value) => {
              if (value !== "current" && !(value === "never" && !expiresAt)) expiry.mutate(value);
            }}
            options={[
              ...(expiresAt
                ? [{ value: "current" as const, label: m.share_expiry_until({ date: day(expiresAt) }) }]
                : []),
              { value: "never", label: m.share_expiry_never() },
              ...DAYS.map((days) => ({
                value: String(days) as Expiry,
                label: m.share_expiry_days({ count: days }),
              })),
            ]}
          />
        </div>
        <span className="flex-1" />
        {share.status === "active" ? (
          <a
            href={url}
            target="_blank"
            rel="noopener"
            className="inline-flex h-9 items-center gap-2 rounded-md px-2.5 text-sm font-medium text-muted hover:bg-hover hover:text-fg pointer-coarse:h-10"
          >
            <ArrowSquareOut size={16} />
            {m.share_public_open()}
          </a>
        ) : null}
        {canChange && !asking ? (
          <Button variant="ghost" className="pointer-coarse:h-10" onClick={() => setAsking(true)}>
            <ArrowsClockwise size={16} />
            {m.share_renew()}
          </Button>
        ) : null}
      </div>
      {asking ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-raised py-2 pr-2 pl-3">
          <p className="text-sm text-fg">{m.share_renew_question()}</p>
          <div className="flex gap-2">
            <Button variant="ghost" size="sm" onClick={() => setAsking(false)}>
              {m.common_cancel()}
            </Button>
            <Button
              // oxlint-disable-next-line jsx-a11y/no-autofocus -- the question replaces the button that had focus
              autoFocus
              variant="primary"
              size="sm"
              disabled={renew.isPending}
              onClick={() => renew.mutate()}
            >
              {m.share_renew_confirm()}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Frame({ control, children }: { control?: ReactNode; children?: ReactNode }) {
  return (
    <section aria-labelledby="share-public" className="mt-6 border-t border-line pt-5">
      <div className="flex min-h-7 items-center justify-between gap-3">
        <h3 id="share-public" className="text-md font-semibold text-fg">
          {m.share_public()}
        </h3>
        {control}
      </div>
      {children}
    </section>
  );
}

/** The public link of a page: switch, address, duration and a new address. */
export function PublicLink({ pageId }: { pageId: string }) {
  const queryClient = useQueryClient();
  const { data: state, isError } = useQuery({
    ...orpc.share.get.queryOptions({ input: { id: pageId } }),
    staleTime: 0,
  });
  const enable = usePublicLinksSwitch();
  const toggle = useMutation({
    mutationFn: async (on: boolean) => {
      if (on) await client.share.create({ id: pageId, days: null });
      else await client.share.remove({ id: pageId });
    },
    onSuccess: async (_result, on) => {
      await queryClient.invalidateQueries({ queryKey: orpc.share.key() });
      toast.add({ title: on ? m.share_toast_created() : m.share_toast_removed() });
    },
    onError: notChanged,
  });

  if (isError)
    return (
      <Frame>
        <p className="mt-2 text-sm text-danger">{m.share_error_load()}</p>
      </Frame>
    );
  if (!state)
    return (
      <Frame>
        <Skeleton className="mt-3 h-9 w-full" />
      </Frame>
    );
  const { share, blocked } = state;
  if (blocked === "private" || (blocked === "not_allowed" && !share)) return null;

  const status = share && statusText(state, share);
  const reason = blockedText(state);
  const canEdit = blocked !== "not_allowed";
  return (
    <Frame
      control={
        <Switch
          aria-labelledby="share-public"
          checked={Boolean(share)}
          // Whoever can edit the page may always end its link, also while it could not be created.
          disabled={toggle.isPending || !canEdit || (!share && blocked !== null)}
          onCheckedChange={(on) => toggle.mutate(on)}
        />
      }
    >
      {reason || status ? null : (
        <p className="mt-1 max-w-prose text-sm text-muted">{m.share_public_hint()}</p>
      )}
      {status ? <p className="mt-1 max-w-prose text-sm text-fg">{status}</p> : null}
      {reason ? (
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted">{reason}</p>
          {blocked === "off" && state.canEnable ? (
            <Button size="sm" disabled={enable.isPending} onClick={() => enable.mutate(true)}>
              {m.share_enable()}
            </Button>
          ) : null}
        </div>
      ) : null}
      {share ? (
        <LinkControls key={share.url} share={share} canChange={blocked === null} pageId={pageId} />
      ) : null}
    </Frame>
  );
}
