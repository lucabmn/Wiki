import { MAX_GAP_QUESTION } from "@octavo/core/company-ai-options";
import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { Check, Question } from "@phosphor-icons/react";
import { useMutation } from "@tanstack/react-query";
import { client } from "#/lib/orpc.ts";
import { failed, useRefreshAi } from "./queries.ts";

/** Tells the admins that the wiki has no answer to this search. Key it by the question. */
export function ReportMissing({ question }: { question: string }) {
  const refresh = useRefreshAi();
  const report = useMutation({
    mutationFn: () => client.companyAi.reportGap({ question: question.slice(0, MAX_GAP_QUESTION) }),
    onSuccess: () => void refresh(),
    onError: failed(m.ai_gaps_failed()),
  });
  if (question.length < 3) return null;
  if (report.isSuccess)
    return (
      <p role="status" className="flex h-9 items-center gap-2 text-sm text-muted">
        <Check size={16} className="text-success" aria-hidden />
        {m.ai_gaps_reported()}
      </p>
    );
  return (
    <Button disabled={report.isPending} onClick={() => report.mutate()}>
      <Question size={16} aria-hidden />
      {m.ai_gaps_report()}
    </Button>
  );
}
