import { cx } from "@octavo/ui/cx";
import { IconButton } from "@octavo/ui/icon-button";
import { Kbd } from "@octavo/ui/kbd";
import { SpaceTile } from "@octavo/ui/space-tile";
import { Tooltip } from "@octavo/ui/tooltip";
import {
  Brain,
  GearSix,
  House,
  LockKey,
  MagnifyingGlass,
  Plus,
  Pulse,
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
import { MEMORY_NAME, NOTES_NAME } from "#/features/notes/marks.tsx";
import { SpaceDialog } from "#/features/space/space-dialog.tsx";
import { orpc } from "#/lib/orpc.ts";
import { sessionQuery } from "#/lib/session.ts";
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
      <Tooltip content="Search (Ctrl K)" side="right">
        <IconButton label="Search" className="size-10" onClick={openCommandPalette}>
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
      <span className="flex-1 text-left">Search</span>
      <Kbd>Ctrl K</Kbd>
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
      label="Inbox"
      link={{ to: "/inbox" }}
      compact={compact}
      count={(data?.pending ?? 0) + (notices?.count ?? 0)}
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

  return (
    <aside
      aria-label="Sidebar"
      className={cx(
        "flex shrink-0 flex-col gap-3 py-2",
        compact ? "w-[60px] items-center px-2" : "w-[264px] px-2",
        className,
      )}
    >
      <div className={cx("flex items-center gap-1", compact ? "flex-col" : "pr-0.5")}>
        <WorkspaceSwitcher compact={compact} />
        {variant === "drawer" ? (
          <IconButton label="Close navigation" onClick={() => setNavOpen(false)} autoFocus>
            <X size={16} />
          </IconButton>
        ) : (
          <Tooltip content={compact ? "Expand sidebar (Ctrl \\)" : "Collapse sidebar (Ctrl \\)"} side="right">
            <IconButton
              label={compact ? "Expand sidebar" : "Collapse sidebar"}
              aria-keyshortcuts="Control+Backslash"
              onClick={toggleCollapsed}
            >
              <SidebarSimple size={16} />
            </IconButton>
          </Tooltip>
        )}
      </div>

      <SearchTrigger compact={compact} />

      <nav aria-label="Main" className="flex flex-col gap-px">
        <NavItem icon={House} label="Home" link={{ to: "/home" }} exact compact={compact} />
        <InboxItem compact={compact} />
        <NavItem icon={Star} label="Favorites" link={{ to: "/favorites" }} compact={compact} />
        <NavItem icon={Pulse} label="Activity" link={{ to: "/activity" }} compact={compact} />
      </nav>

      {compact ? (
        <div className="flex min-h-0 flex-1 flex-col items-center gap-px overflow-y-auto border-t border-line pt-2">
          <NavItem icon={LockKey} label={NOTES_NAME} link={{ to: "/notes" }} compact />
          <NavItem icon={Brain} label={MEMORY_NAME} link={{ to: "/memory" }} compact />
          <div className="my-1.5 h-px w-6 shrink-0 bg-line" aria-hidden />
          <RailSpaces />
        </div>
      ) : (
        <div className="-mx-2 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-2 pb-2">
          <NotesSection />
          <section aria-labelledby={headingId} className="flex flex-col">
            <div className="group/spaces flex h-7 items-center justify-between pl-2">
              <Link
                to="/spaces"
                id={headingId}
                className="rounded-sm text-xs font-medium text-subtle hover:text-fg"
              >
                Spaces
              </Link>
              {canCreateSpace ? (
                <IconButton
                  label="Create space"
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
        <NavItem icon={Trash} label="Trash" link={{ to: "/trash" }} compact={compact} />
        <NavItem icon={GearSix} label="Settings" link={{ to: "/settings" }} compact={compact} />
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
