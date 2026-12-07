import { m } from "@octavo/i18n/messages";
import { cx } from "@octavo/ui/cx";
import { Logo } from "@octavo/ui/logo";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "@octavo/ui/menu";
import { toast } from "@octavo/ui/toast";
import { CaretUpDown, Check, GearSix, Plus } from "@phosphor-icons/react";
import { queryOptions, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { authErrorMessage } from "#/features/auth/auth-call.ts";
import { authClient } from "#/lib/auth-client.ts";
import { orpc } from "#/lib/orpc.ts";

const workspacesQuery = queryOptions({
  queryKey: ["workspaces"],
  queryFn: async () => {
    const { data, error } = await authClient.organization.list();
    if (error) throw new Error(authErrorMessage(error, m.shell_workspaces_load_failed()));
    return data;
  },
  staleTime: 60_000,
});

function WorkspaceMark({ name, size = 28 }: { name: string; size?: number }) {
  return (
    <span
      aria-hidden
      className="flex shrink-0 items-center justify-center rounded-md border border-line bg-panel"
      style={{ width: size, height: size }}
    >
      <Logo size={Math.round(size * 0.64)} />
      <span className="sr-only">{name}</span>
    </span>
  );
}

/** Logo tile + workspace name; opens the list of the user's workspaces. */
export function WorkspaceSwitcher({ compact }: { compact?: boolean }) {
  const navigate = useNavigate();
  const { data: workspace } = useSuspenseQuery(orpc.workspace.get.queryOptions());
  // Loaded when the menu is first opened; the trigger only needs the current workspace.
  const { data: workspaces, isPending, refetch } = useQuery({ ...workspacesQuery, enabled: false });

  async function switchTo(organizationId: string) {
    if (organizationId === workspace.id) return;
    const { error } = await authClient.organization.setActive({ organizationId });
    if (error) {
      toast.add({
        title: m.shell_workspace_switch_failed(),
        description: authErrorMessage(error),
        type: "error",
      });
      return;
    }
    // Every cached query belongs to the old workspace: start clean.
    window.location.assign("/home");
  }

  const canAdmin = workspace.role === "owner" || workspace.role === "admin";

  return (
    <Menu
      align="start"
      className="w-64"
      trigger={
        <button
          type="button"
          onPointerEnter={() => void refetch()}
          onFocus={() => void refetch()}
          aria-label={m.shell_workspace_switch_aria({ name: workspace.name })}
          className={cx(
            "flex h-10 min-w-0 items-center gap-2.5 rounded-md text-left hover:bg-hover",
            compact ? "w-10 justify-center" : "flex-1 px-2",
          )}
        >
          <WorkspaceMark name={workspace.name} />
          {compact ? null : (
            <>
              <span className="min-w-0 flex-1 truncate text-sm font-semibold tracking-tight text-fg">
                {workspace.name}
              </span>
              <CaretUpDown size={14} className="shrink-0 text-subtle" />
            </>
          )}
        </button>
      }
    >
      <MenuLabel>{m.shell_workspaces()}</MenuLabel>
      {isPending && !workspaces ? (
        <MenuItem disabled>{m.common_loading()}</MenuItem>
      ) : (
        (workspaces ?? []).map((org) => (
          <MenuItem key={org.id} onClick={() => void switchTo(org.id)}>
            <span className="flex size-5 items-center justify-center rounded-xs bg-active text-[11px] font-semibold text-muted">
              {org.name.slice(0, 1).toUpperCase()}
            </span>
            <span className="min-w-0 flex-1 truncate">{org.name}</span>
            {org.id === workspace.id ? <Check size={14} weight="bold" className="text-fg" /> : null}
          </MenuItem>
        ))
      )}
      <MenuSeparator />
      {canAdmin ? (
        <MenuItem icon={<GearSix size={16} />} onClick={() => void navigate({ to: "/settings/workspace" })}>
          {m.shell_workspace_settings()}
        </MenuItem>
      ) : null}
      <MenuItem icon={<Plus size={16} />} onClick={() => void navigate({ to: "/onboarding" })}>
        {m.shell_workspace_create()}
      </MenuItem>
    </Menu>
  );
}
