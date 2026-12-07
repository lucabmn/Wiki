import { m } from "@octavo/i18n/messages";
import { Badge } from "@octavo/ui/badge";
import { Tooltip } from "@octavo/ui/tooltip";
import { LockKey } from "@phosphor-icons/react";

/** On a connection or API key that may read the owner's private notes and AI memory. */
export function NotesScopeBadge() {
  return (
    <Tooltip content={m.integrations_scope_notes_tooltip()}>
      <span className="inline-flex">
        <Badge className="gap-1">
          <LockKey size={11} weight="bold" className="text-[var(--space-plum)]" aria-hidden />
          {m.nav_notes()}
        </Badge>
      </span>
    </Tooltip>
  );
}
