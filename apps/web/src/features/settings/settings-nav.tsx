import { m } from "@octavo/i18n/messages";
import { Select } from "@octavo/ui/select";
import {
  Buildings,
  ClockCounterClockwise,
  type Icon,
  Key,
  MagnifyingGlass,
  PaintBrush,
  Plugs,
  ShieldCheck,
  SignIn,
  UserCircle,
  UsersFour,
  UsersThree,
} from "@phosphor-icons/react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { createElement } from "react";
import { orpc } from "#/lib/orpc.ts";

type SettingsPath =
  | "/settings/profile"
  | "/settings/appearance"
  | "/settings/security"
  | "/settings/workspace"
  | "/settings/members"
  | "/settings/groups"
  | "/settings/sso"
  | "/settings/audit-log"
  | "/settings/integrations"
  | "/settings/api-keys"
  | "/settings/search";

// Labels are message functions: this table is built once, the text is resolved when it is rendered.
type Item = { to: SettingsPath; label: () => string; icon: Icon; adminOnly?: boolean };
type Group = { id: string; label: () => string; items: ReadonlyArray<Item> };

export const SETTINGS_GROUPS: ReadonlyArray<Group> = [
  {
    id: "account",
    label: m.settings_nav_group_account,
    items: [
      { to: "/settings/profile", label: m.settings_nav_profile, icon: UserCircle },
      { to: "/settings/appearance", label: m.settings_nav_appearance, icon: PaintBrush },
      { to: "/settings/security", label: m.common_security, icon: ShieldCheck },
    ],
  },
  {
    id: "workspace",
    label: m.settings_nav_group_workspace,
    items: [
      { to: "/settings/workspace", label: m.settings_nav_general, icon: Buildings, adminOnly: true },
      { to: "/settings/members", label: m.settings_nav_members, icon: UsersThree, adminOnly: true },
      { to: "/settings/groups", label: m.settings_nav_groups, icon: UsersFour },
      { to: "/settings/sso", label: m.common_sso, icon: SignIn, adminOnly: true },
      {
        to: "/settings/audit-log",
        label: m.settings_nav_audit_log,
        icon: ClockCounterClockwise,
        adminOnly: true,
      },
    ],
  },
  {
    id: "ai",
    label: m.settings_nav_group_ai,
    items: [
      { to: "/settings/integrations", label: m.settings_nav_integrations, icon: Plugs, adminOnly: true },
      { to: "/settings/api-keys", label: m.settings_nav_api_keys, icon: Key },
      { to: "/settings/search", label: m.settings_nav_search, icon: MagnifyingGlass, adminOnly: true },
    ],
  },
];

export function useSettingsGroups() {
  const { data: workspace } = useSuspenseQuery(orpc.workspace.get.queryOptions());
  const admin = workspace.role === "owner" || workspace.role === "admin";
  return SETTINGS_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => admin || !item.adminOnly),
  })).filter((group) => group.items.length);
}

export function useCurrentSettingsItem(): Item | undefined {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  return SETTINGS_GROUPS.flatMap((g) => g.items).find((item) => pathname.startsWith(item.to));
}

/** Section list on wide screens, a select on narrow ones. */
export function SettingsNav() {
  const navigate = useNavigate();
  const groups = useSettingsGroups();
  const current = useCurrentSettingsItem();

  return (
    <>
      <div className="px-5 pt-5 md:hidden">
        <Select
          aria-label={m.settings_nav_section_aria()}
          value={current?.to ?? "/settings/profile"}
          onValueChange={(to) => void navigate({ to })}
          options={groups.flatMap((g) =>
            g.items.map((item) => ({ value: item.to, label: `${g.label()}: ${item.label()}` })),
          )}
        />
      </div>
      <nav aria-label={m.nav_settings()} className="hidden w-56 shrink-0 flex-col gap-6 px-3 py-8 md:flex">
        {groups.map((group) => (
          <div key={group.id}>
            <h2 className="px-2 pb-1.5 text-xs font-medium text-subtle">{group.label()}</h2>
            <ul className="flex flex-col gap-px">
              {group.items.map((item) => (
                <li key={item.to}>
                  <Link
                    to={item.to}
                    className="group relative flex h-8 items-center gap-2.5 rounded-md px-2 text-sm text-muted transition-colors duration-(--dur-fast) hover:bg-hover hover:text-fg data-[status=active]:bg-hover data-[status=active]:text-fg"
                  >
                    {({ isActive }) => (
                      <>
                        {isActive ? (
                          <span
                            aria-hidden
                            className="absolute top-2 bottom-2 -left-3 w-[3px] rounded-r-sm bg-mark"
                          />
                        ) : null}
                        {createElement(item.icon, { size: 16, weight: isActive ? "fill" : "regular" })}
                        <span className="truncate">{item.label()}</span>
                      </>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
    </>
  );
}
