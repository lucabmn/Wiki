import type { AppOutputs } from "@octavo/api";
import { m } from "@octavo/i18n/messages";
import { Badge } from "@octavo/ui/badge";
import { Button } from "@octavo/ui/button";
import { Skeleton } from "@octavo/ui/skeleton";
import { Switch } from "@octavo/ui/switch";
import { toast } from "@octavo/ui/toast";
import { FileText } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { SettingsSection } from "#/features/settings/settings-page.tsx";
import { dateTimeFormat } from "#/lib/format.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { notChanged, usePublicLinksSwitch } from "./public-link.tsx";

type Item = AppOutputs["share"]["list"][number];

const PAUSED: Record<Exclude<Item["status"], "active">, () => string> = {
  expired: m.share_state_expired,
  off: m.share_state_off,
  draft: m.share_state_draft,
  restricted: m.share_state_restricted,
  trashed: m.share_state_trashed,
};

function Row({ item, onRemove, removing }: { item: Item; onRemove: () => void; removing: boolean }) {
  const title = item.title === null ? m.share_settings_hidden() : item.title || m.common_untitled();
  const details = [
    item.spaceName,
    item.createdByName ? m.share_settings_by({ name: item.createdByName }) : null,
    item.expiresAt
      ? m.share_expiry_until({ date: dateTimeFormat({ dateStyle: "medium" }).format(item.expiresAt) })
      : m.share_state_active_never(),
  ].filter(Boolean);
  return (
    <li className="flex items-center gap-3 py-2.5">
      <span className="flex w-5 shrink-0 justify-center text-subtle" aria-hidden>
        {item.icon ?? <FileText size={16} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-2">
          {item.title === null || item.status === "trashed" ? (
            <span className="truncate text-sm text-muted">{title}</span>
          ) : (
            <Link
              to="/pages/$pageId"
              params={{ pageId: item.pageId }}
              className="truncate text-sm font-medium text-fg underline-offset-2 hover:underline"
            >
              {title}
            </Link>
          )}
          {item.status === "active" ? null : <Badge>{PAUSED[item.status]()}</Badge>}
        </span>
        <span className="block truncate text-xs text-subtle">{details.join(" · ")}</span>
      </span>
      <Button
        size="sm"
        className="pointer-coarse:h-10"
        aria-label={m.share_settings_remove_named({ title })}
        disabled={removing}
        onClick={onRemove}
      >
        {m.share_settings_remove()}
      </Button>
    </li>
  );
}

/** Workspace settings for admins: whether pages can be public, and which ones are. */
export function PublicLinksSettings() {
  const queryClient = useQueryClient();
  const { data: workspace } = useSuspenseQuery(orpc.workspace.get.queryOptions());
  const { data: shares } = useQuery(orpc.share.list.queryOptions());
  const change = usePublicLinksSwitch();
  const remove = useMutation({
    mutationFn: (pageId: string) => client.share.remove({ id: pageId }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: orpc.share.key() });
      toast.add({ title: m.share_toast_removed() });
    },
    onError: notChanged,
  });
  const enabled = workspace.publicLinksEnabled;
  return (
    <SettingsSection title={m.share_settings_title()}>
      <div className="flex min-h-9 items-center justify-between gap-4">
        <span id="public-links-switch" className="text-sm text-fg">
          {m.share_settings_switch()}
        </span>
        <Switch
          aria-labelledby="public-links-switch"
          checked={enabled}
          disabled={change.isPending}
          onCheckedChange={(on) => change.mutate(on)}
        />
      </div>
      {!shares ? (
        <Skeleton className="mt-4 h-10 w-full" />
      ) : shares.length ? (
        <>
          <h3 className="mt-5 text-sm font-medium text-fg">{m.share_settings_list()}</h3>
          <ul className="mt-2 divide-y divide-line border-y border-line">
            {shares.map((item) => (
              <Row
                key={item.pageId}
                item={item}
                removing={remove.isPending && remove.variables === item.pageId}
                onRemove={() => remove.mutate(item.pageId)}
              />
            ))}
          </ul>
        </>
      ) : enabled ? (
        <p className="mt-3 text-sm text-muted">{m.share_settings_empty()}</p>
      ) : null}
    </SettingsSection>
  );
}
