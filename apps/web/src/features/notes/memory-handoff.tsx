import { m } from "@octavo/i18n/messages";
import { cx } from "@octavo/ui/cx";
import { ArrowRight } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { TimeAgo } from "#/components/shell/time-ago.tsx";
import { aiProvenance } from "./marks.tsx";
import { KindMarker } from "./memory-kinds.tsx";
import { lastHandoffQuery } from "./memory-params.ts";
import { expiryText, Meta, MetaLine } from "./memory-timeline.tsx";

/**
 * The latest handoff of the last two weeks: where the last longer conversation with an AI left off. It opens
 * the entry; the entry also stays in the timeline.
 */
export function LastConversation({ className }: { className?: string }) {
  const [today] = useState(() => new Date().toISOString().slice(0, 10));
  const { data } = useQuery(lastHandoffQuery(today));
  const handoff = data?.items[0];
  if (!handoff || handoff.expired) return null;
  const provenance = aiProvenance(handoff);
  const client = handoff.updatedVia ?? handoff.createdVia;
  const expiry = expiryText(handoff);
  return (
    <Link
      to="/pages/$pageId"
      params={{ pageId: handoff.id }}
      className={cx(
        "group flex gap-3 rounded-xl border border-line bg-raised px-4 py-3.5 transition-colors duration-(--dur-fast) hover:border-line-strong",
        className,
      )}
    >
      <KindMarker kind="handoff" className="mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1">
        <MetaLine>
          <Meta>
            <span className="font-medium text-muted">{m.notes_handoff_label()}</span>
          </Meta>
          {provenance || client ? (
            <Meta>
              {provenance ? (
                <span>
                  <span aria-hidden>{provenance.text}</span>
                  <span className="sr-only">{provenance.label}</span>
                </span>
              ) : client ? (
                <span>{m.notes_via({ client })}</span>
              ) : null}
            </Meta>
          ) : null}
          <Meta>
            <TimeAgo date={handoff.updatedAt} />
          </Meta>
          {expiry ? <Meta>{expiry}</Meta> : null}
        </MetaLine>
        <p className="mt-1 line-clamp-1 text-base font-medium text-fg">
          {handoff.title || m.common_untitled()}
        </p>
        {handoff.firstLine && handoff.firstLine !== handoff.title ? (
          <p className="mt-0.5 line-clamp-2 text-sm text-muted">{handoff.firstLine}</p>
        ) : null}
      </div>
      <ArrowRight
        size={16}
        aria-hidden
        className="mt-1 shrink-0 self-center text-subtle transition-transform duration-(--dur-fast) group-hover:translate-x-0.5 group-hover:text-fg"
      />
    </Link>
  );
}
