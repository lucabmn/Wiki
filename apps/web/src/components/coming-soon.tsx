import { m } from "@octavo/i18n/messages";
import { EmptyState } from "@octavo/ui/empty-state";
import { TopBar } from "#/components/shell/top-bar.tsx";

/** Placeholder for screens that another workstream fills in. */
export function ComingSoon({ name }: { name: string }) {
  return (
    <>
      <TopBar crumbs={[{ label: name }]} />
      <EmptyState title={m.shell_coming_soon({ name })} />
    </>
  );
}
