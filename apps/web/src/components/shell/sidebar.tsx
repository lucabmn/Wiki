import { m } from "@octavo/i18n/messages";
import { cx } from "@octavo/ui/cx";
import { IconButton } from "@octavo/ui/icon-button";
import { Kbd } from "@octavo/ui/kbd";
import { SpaceTile } from "@octavo/ui/space-tile";
import { Tooltip } from "@octavo/ui/tooltip";
import {
  Brain,
  CheckSquare,
  GearSix,
  House,
  LockKey,
  MagnifyingGlass,
  PlugsConnected,
  Plus,
  SidebarSimple,
  Star,
  Trash,
  Tray,
  X,
} from "@phosphor-icons/react";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { openCommandPalette } from "#/features/command/command-palette.tsx";
import { SpaceDialog } from "#/features/space/space-dialog.tsx";
import { openTasksQuery } from "#/features/tasks/queries.ts";
import { orpc } from "#/lib/orpc.ts";
import { sessionQuery } from "#/lib/session.ts";
import { FavoritesSection } from "./favorites-section.tsx";
import { NavItem } from "./nav-item.tsx";
import { NotesSection } from "./notes-section.tsx";
import { useShell } from "./shell-context.tsx";
import { SpaceList } from "./space-tree.tsx";
import { UserMenu } from "./user-menu.tsx";
import { WorkspaceSwitcher } from "./workspace-switcher.tsx";

export type SidebarVariant = "full" | "rail" | "drawer";

function SearchTrigger({ compact }: { compact: boolean }) {
  if (compact) {
    return (
      <Tooltip
        content={m.common_with_shortcut({ label: m.nav_search(), keys: m.shell_search_shortcut() })}
        side="right"
      >
        <IconButton label={m.nav_search()} className="size-10" onClick={openCommandPalette}>
          <MagnifyingGlass size={18} />
        </IconButton>
      </Tooltip>
    );
  }
  return (
    <button
      type="button"
      onClick={openCommandPalette}
      aria-keyshortcuts="Control+K Meta+K"
      className="flex h-9 items-center gap-2.5 rounded-md border border-line bg-panel px-2.5 text-sm text-subtle transition-colors duration-(--dur-fast) hover:border-line-strong hover:text-muted"
    >
      <MagnifyingGlass size={16} />
      <span className="flex-1 text-left">{m.nav_search()}</span>
      <Kbd>{m.shell_search_shortcut()}</Kbd>
    </button>
  );
}

function RailSpaces() {
  const { data: spaces } = useSuspenseQuery(orpc.space.list.queryOptions());
  return (
    <ul className="flex flex-col items-center gap-1">
      {spaces
        .filter((space) => space.kind === "standard")
        .map((space) => (
          <li key={space.id}>
            <Tooltip content={space.name} side="right">
              <Link
                to="/spaces/$spaceSlug"
                params={{ spaceSlug: space.slug }}
                aria-label={space.name}
                className="flex size-10 items-center justify-center rounded-md hover:bg-hover data-[status=active]:bg-hover"
              >
                <SpaceTile color={space.color} icon={space.icon} size={22} />
              </Link>
            </Tooltip>
          </li>
        ))}
    </ul>
  );
}

/** Inbox with proposals waiting and unread notices; loads after the shell, never blocks it. */
function InboxItem({ compact }: { compact: boolean }) {
  const { data } = useQuery({
    ...orpc.proposals.count.queryOptions(),
    refetchInterval: 60_000,
  });
  const { data: notices } = useQuery({ ...orpc.inbox.unreadCount.queryOptions(), refetchInterval: 60_000 });
  return (
    <NavItem
      icon={Tray}
      label={m.nav_inbox()}
      link={{ to: "/inbox" }}
      compact={compact}
      count={(data?.pending ?? 0) + (notices?.count ?? 0)}
    />
  );
}

/** Open tasks of the signed-in person. */
function TasksItem({ compact }: { compact: boolean }) {
  const { data } = useQuery({ ...openTasksQuery, refetchInterval: 60_000 });
  return (
    <NavItem
      icon={CheckSquare}
      label={m.tasks_title()}
      link={{ to: "/tasks" }}
      compact={compact}
      count={data?.open ?? 0}
    />
  );
}

export function Sidebar({ variant, className }: { variant: SidebarVariant; className?: string }) {
  const { data: workspace } = useSuspenseQuery(orpc.workspace.get.queryOptions());
  const { data: session } = useSuspenseQuery(sessionQuery);
  const { toggleCollapsed, setNavOpen } = useShell();
  const [creating, setCreating] = useState(false);
  const headingId = useId();
  const compact = variant === "rail";
  const canCreateSpace = workspace.role !== "viewer";
  const toggleLabel = compact ? m.shell_sidebar_expand() : m.shell_sidebar_collapse();

  return (
    <aside
      aria-label={m.shell_sidebar_aria()}
      className={cx(
        "flex shrink-0 flex-col gap-3 py-2",
        compact ? "w-[60px] items-center px-2" : "w-[264px] px-2",
        className,
      )}
    >
      <div className={cx("flex items-center gap-1", compact ? "flex-col" : "pr-0.5")}>
        <WorkspaceSwitcher compact={compact} />
        {variant === "drawer" ? (
          <IconButton label={m.shell_navigation_close()} onClick={() => setNavOpen(false)} autoFocus>
            <X size={16} />
          </IconButton>
        ) : (
          <Tooltip
            content={m.common_with_shortcut({ label: toggleLabel, keys: m.shell_sidebar_shortcut() })}
            side="right"
          >
            <IconButton label={toggleLabel} aria-keyshortcuts="Control+Backslash" onClick={toggleCollapsed}>
              <SidebarSimple size={16} />
            </IconButton>
          </Tooltip>
        )}
      </div>

      <SearchTrigger compact={compact} />

      <nav aria-label={m.shell_main_nav_aria()} className="flex flex-col gap-px">
        <NavItem icon={House} label={m.nav_home()} link={{ to: "/home" }} exact compact={compact} />
        <InboxItem compact={compact} />
        <TasksItem compact={compact} />
        <NavItem icon={PlugsConnected} label={m.nav_ai()} link={{ to: "/ai" }} compact={compact} />
      </nav>

      {compact ? (
        <div className="flex min-h-0 flex-1 flex-col items-center gap-px overflow-y-auto border-t border-line pt-2">
          <NavItem icon={Star} label={m.nav_favorites()} link={{ to: "/favorites" }} compact />
          <NavItem icon={LockKey} label={m.nav_notes()} link={{ to: "/notes" }} compact />
          <NavItem icon={Brain} label={m.nav_memory()} link={{ to: "/memory" }} compact />
          <div className="my-1.5 h-px w-6 shrink-0 bg-line" aria-hidden />
          <RailSpaces />
        </div>
      ) : (
        <div className="-mx-2 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-2 pb-2">
          <FavoritesSection />
          <NotesSection />
          <section aria-labelledby={headingId} className="flex flex-col">
            <div className="group/spaces flex h-7 items-center justify-between pl-2">
              <Link
                to="/spaces"
                id={headingId}
                className="rounded-sm text-xs font-medium text-subtle hover:text-fg"
              >
                {m.nav_spaces()}
              </Link>
              {canCreateSpace ? (
                <IconButton
                  label={m.shell_space_create()}
                  size="sm"
                  className="size-6"
                  onClick={() => setCreating(true)}
                >
                  <Plus size={14} />
                </IconButton>
              ) : null}
            </div>
            <SpaceList />
          </section>
        </div>
      )}

      <div
        className={cx(
          "flex flex-col gap-px border-t border-line pt-2",
          compact && "items-center self-stretch",
        )}
      >
        <NavItem icon={Trash} label={m.nav_trash()} link={{ to: "/trash" }} compact={compact} />
        <NavItem icon={GearSix} label={m.nav_settings()} link={{ to: "/settings" }} compact={compact} />
        {session ? (
          <UserMenu
            name={session.user.name}
            email={session.user.email}
            image={session.user.image}
            compact={compact}
          />
        ) : null}
      </div>

      {creating ? <SpaceDialog open onOpenChange={setCreating} /> : null}
    </aside>
  );
}
