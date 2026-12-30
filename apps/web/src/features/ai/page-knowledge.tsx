import type { AppOutputs } from "@octavo/api";
import { m } from "@octavo/i18n/messages";
import { cx } from "@octavo/ui/cx";
import { MenuItem, MenuSeparator } from "@octavo/ui/menu";
import { ArrowsClockwise, Lightning, SealCheck, Warning } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { orpc } from "#/lib/orpc.ts";
import type { PageKnowledge, Review } from "./queries.ts";
import { ReviewDialog } from "./review-dialog.tsx";
import { SkillDialog } from "./skill-dialog.tsx";

type Page = Pick<AppOutputs["page"]["get"], "id" | "title" | "version">;

export const pageKnowledgeQuery = (pageId: string) => orpc.companyAi.page.queryOptions({ input: { pageId } });

/** State shared by the page's meta line, its menu and the two dialogs. */
export function usePageKnowledge(page: Page) {
  const { data } = useQuery(pageKnowledgeQuery(page.id));
  const [open, setOpen] = useState<"skill" | "review" | null>(null);
  return { page, data, open, setOpen };
}
type Knowledge = ReturnType<typeof usePageKnowledge>;

const markClass = "inline-flex h-5 items-center gap-1 rounded-pill px-2 text-xs font-medium";

const REVIEW_MARKS: Record<Review["state"], { label: () => string; icon: ReactNode; className: string }> = {
  verified: {
    label: m.ai_review_verified,
    icon: <SealCheck size={13} weight="fill" aria-hidden />,
    className: "bg-success-soft text-success",
  },
  changed: {
    label: m.ai_review_changed,
    icon: <ArrowsClockwise size={13} aria-hidden />,
    className: "bg-active text-muted",
  },
  due: {
    label: m.ai_review_due,
    icon: <Warning size={13} weight="fill" aria-hidden />,
    className: "bg-mark-soft text-fg",
  },
};

export function ReviewMark({ state }: { state: Review["state"] }) {
  const mark = REVIEW_MARKS[state];
  return (
    <span className={cx(markClass, mark.className)}>
      {mark.icon}
      {mark.label()}
    </span>
  );
}

const skillLabel = (skill: NonNullable<PageKnowledge["skill"]>) =>
  skill.enabled ? m.ai_skill_badge() : m.ai_skill_badge_off();

/** Check state and skill mark in the meta line; both open their dialog. */
export function KnowledgeMarks({ knowledge }: { knowledge: Knowledge }) {
  const { data, setOpen } = knowledge;
  if (!data) return null;
  const button = "rounded-pill transition-opacity duration-(--dur-fast) hover:opacity-80";
  return (
    <>
      {data.review ? (
        <button type="button" className={button} onClick={() => setOpen("review")}>
          <ReviewMark state={data.review.state} />
        </button>
      ) : null}
      {data.skill ? (
        data.canManageSkill ? (
          <button type="button" className={button} onClick={() => setOpen("skill")}>
            <span className={cx(markClass, "bg-active text-muted")}>
              <Lightning size={13} weight="fill" aria-hidden />
              {skillLabel(data.skill)}
            </span>
          </button>
        ) : (
          <span className={cx(markClass, "bg-active text-muted")}>
            <Lightning size={13} weight="fill" aria-hidden />
            {skillLabel(data.skill)}
          </span>
        )
      ) : null}
    </>
  );
}

export function KnowledgeMenuItems({ knowledge }: { knowledge: Knowledge }) {
  const { data, setOpen } = knowledge;
  if (!data?.canReview && !data?.canManageSkill) return null;
  return (
    <>
      {data.canReview ? (
        <MenuItem icon={<SealCheck size={16} />} onClick={() => setOpen("review")}>
          {m.ai_review_menu()}
        </MenuItem>
      ) : null}
      {data.canManageSkill ? (
        <MenuItem icon={<Lightning size={16} />} onClick={() => setOpen("skill")}>
          {data.skill ? m.ai_skill_menu_edit() : m.ai_skill_menu_add()}
        </MenuItem>
      ) : null}
      <MenuSeparator />
    </>
  );
}

export function KnowledgeDialogs({ knowledge }: { knowledge: Knowledge }) {
  const { page, data, open, setOpen } = knowledge;
  const close = () => setOpen(null);
  if (!data || !open) return null;
  return open === "review" ? (
    <ReviewDialog page={page} review={data.review} canReview={data.canReview} onClose={close} />
  ) : (
    <SkillDialog pageId={page.id} pageTitle={page.title} current={data.skill} onClose={close} />
  );
}
