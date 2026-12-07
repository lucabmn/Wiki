import { m } from "@octavo/i18n/messages";
import { createFileRoute, Outlet } from "@tanstack/react-router";
import { TopBar } from "#/components/shell/top-bar.tsx";
import { SettingsNav, useCurrentSettingsItem } from "#/features/settings/settings-nav.tsx";

/** Settings frame: section navigation on the left (a select on phones), the screen on the right. */
export const Route = createFileRoute("/_app/settings")({
  component: function SettingsLayout() {
    const current = useCurrentSettingsItem();
    return (
      <>
        <TopBar
          crumbs={[
            { label: m.nav_settings(), link: { to: "/settings/profile" } },
            ...(current ? [{ label: current.label() }] : []),
          ]}
        />
        <div className="flex flex-1 flex-col md:flex-row">
          <SettingsNav />
          <div className="min-w-0 flex-1 md:border-l md:border-line">
            <Outlet />
          </div>
        </div>
      </>
    );
  },
});
