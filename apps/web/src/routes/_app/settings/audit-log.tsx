import { m } from "@octavo/i18n/messages";
import { createFileRoute } from "@tanstack/react-router";
import { AuditLog } from "#/features/audit/audit-log.tsx";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/_app/settings/audit-log")({
  head: () => ({ meta: [{ title: pageTitle(m.settings_nav_audit_log()) }] }),
  component: AuditLog,
});
