import { REVIEW_INTERVALS } from "@octavo/core/company-ai-options";
import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { Dialog } from "@octavo/ui/dialog";
import { Select } from "@octavo/ui/select";
import { toast } from "@octavo/ui/toast";
import { useMutation, useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { workspaceMembersQuery } from "#/features/access/subjects.ts";
import { dateTimeFormat, timeAgo } from "#/lib/format.ts";
import { client } from "#/lib/orpc.ts";
import { sessionQuery } from "#/lib/session.ts";
import { failed, type Review, useRefreshAi } from "./queries.ts";

const NEVER = "never";
const DEFAULT_MONTHS = 6;

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-sm font-medium text-fg">{label}</span>
      <div className="w-52 shrink-0">{children}</div>
    </div>
  );
}

/** Confirms that a page is right, or takes the check back. Readers see who checked it and when. */
export function ReviewDialog({
  page,
  review,
  canReview,
  onClose,
}: {
  page: { id: string; title: string; version: number };
  review: Review | null;
  canReview: boolean;
  onClose: () => void;
}) {
  const refresh = useRefreshAi();
  const { data: session } = useQuery(sessionQuery);
  const { data: people } = useQuery({ ...workspaceMembersQuery, enabled: canReview });
  const [months, setMonths] = useState<string>(
    review ? String(review.intervalMonths ?? NEVER) : String(DEFAULT_MONTHS),
  );
  const [chosen, setChosen] = useState<string | null>(null);
  const owner = chosen ?? review?.ownerId ?? session?.user.id ?? "";

  const verify = useMutation({
    mutationFn: () =>
      client.companyAi.verify({
        pageId: page.id,
        version: page.version,
        intervalMonths: months === NEVER ? null : Number(months),
        ...(owner ? { ownerId: owner } : {}),
      }),
    onSuccess: () => {
      toast.add({ title: m.ai_review_saved() });
      void refresh();
      onClose();
    },
    onError: failed(m.ai_review_failed()),
  });
  const remove = useMutation({
    mutationFn: () => client.companyAi.removeReview({ pageId: page.id }),
    onSuccess: () => {
      toast.add({ title: m.ai_review_removed() });
      void refresh();
      onClose();
    },
    onError: failed(m.ai_review_failed()),
  });
  const busy = verify.isPending || remove.isPending;
  const status = review
    ? [
        review.verifiedByName
          ? m.ai_review_by({ name: review.verifiedByName, when: timeAgo(review.verifiedAt) })
          : timeAgo(review.verifiedAt),
        review.dueAt
          ? m.ai_review_next({ date: dateTimeFormat({ dateStyle: "long" }).format(new Date(review.dueAt)) })
          : null,
      ].filter((line) => line !== null)
    : [];

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={canReview ? m.ai_review_title() : m.ai_review_verified()}
      footer={
        canReview ? (
          <>
            {review ? (
              <Button variant="ghost" disabled={busy} onClick={() => remove.mutate()} className="mr-auto">
                {m.ai_review_remove()}
              </Button>
            ) : (
              <Button variant="ghost" onClick={onClose}>
                {m.common_cancel()}
              </Button>
            )}
            <Button variant="primary" disabled={busy} onClick={() => verify.mutate()}>
              {m.ai_review_confirm()}
            </Button>
          </>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-4">
        {status.length ? (
          <div className="flex flex-col gap-0.5 text-sm text-muted">
            {status.map((line) => (
              <p key={line}>{line}</p>
            ))}
            {!canReview && review?.ownerName ? (
              <p>
                {m.ai_review_owner()}: {review.ownerName}
              </p>
            ) : null}
          </div>
        ) : null}
        {canReview ? (
          <>
            <Row label={m.ai_review_owner()}>
              <Select
                aria-label={m.ai_review_owner()}
                value={owner}
                disabled={!people}
                options={(people ?? []).map((p) => ({ value: p.id, label: p.name }))}
                onValueChange={setChosen}
              />
            </Row>
            <Row label={m.ai_review_interval()}>
              <Select
                aria-label={m.ai_review_interval()}
                value={months}
                options={[
                  ...REVIEW_INTERVALS.map((n) => ({
                    value: String(n),
                    label: m.ai_review_interval_months({ count: n }),
                  })),
                  { value: NEVER, label: m.ai_review_interval_never() },
                ]}
                onValueChange={setMonths}
              />
            </Row>
          </>
        ) : null}
      </div>
    </Dialog>
  );
}
