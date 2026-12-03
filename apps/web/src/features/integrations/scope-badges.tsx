import { Badge } from "@octavo/ui/badge";
import { Tooltip } from "@octavo/ui/tooltip";
import { LockKey } from "@phosphor-icons/react";
import { NOTES_NAME } from "#/features/notes/marks.tsx";

/** On a connection or API key that may read the owner's private notes and AI memory. */
export function NotesScopeBadge() {
  return (
    <Tooltip content="Can read private notes and AI memory">
      <span className="inline-flex">
        <Badge className="gap-1">
          <LockKey size={11} weight="bold" className="text-[var(--space-plum)]" aria-hidden />
          {NOTES_NAME}
        </Badge>
      </span>
    </Tooltip>
  );
}
