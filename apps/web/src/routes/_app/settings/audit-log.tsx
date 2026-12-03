import { createFileRoute } from "@tanstack/react-router";
import { AuditLog } from "#/features/audit/audit-log.tsx";

export const Route = createFileRoute("/_app/settings/audit-log")({
  head: () => ({ meta: [{ title: "Audit log · Octavo" }] }),
  component: AuditLog,
});
