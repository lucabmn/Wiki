import { m } from "@octavo/i18n/messages";
import { CheckCircle, Circle, CaretRight, X } from "@phosphor-icons/react";
import { IconButton } from "@octavo/ui/icon-button";
import { useQuery } from "@tanstack/react-query";
import { Link, type LinkOptions } from "@tanstack/react-router";
import { useState, useSyncExternalStore } from "react";
import { type Overview, overviewQuery } from "./queries.ts";

/** Fewer pages than this are not a knowledge base yet. */
const ENOUGH_PAGES = 5;

type Step = { key: string; label: string; done: boolean } & ({ link: LinkOptions } | { onClick: () => void });

function setupSteps(overview: Overview, onImport: () => void): Step[] {
  return [
    {
      key: "profile",
      label: m.ai_setup_profile(),
      done: overview.hasProfile,
      link: { to: "/ai/profile" },
    },
    {
      key: "documents",
      label: m.ai_setup_documents(),
      done: overview.reviews.pages >= ENOUGH_PAGES,
      onClick: onImport,
    },
    {
      key: "connect",
      label: m.ai_setup_connect(),
      done: overview.connections > 0,
      link: { hash: "connect" },
    },
    { key: "skill", label: m.ai_setup_skill(), done: overview.skills > 0, link: { to: "/ai/skills" } },
    { key: "team", label: m.ai_setup_team(), done: overview.members > 1, link: { to: "/settings/members" } },
  ];
}

const rowClass =
  "group flex w-full items-center gap-3 px-1 py-3 text-left text-sm transition-colors duration-(--dur-fast) hover:bg-hover";

/** What an admin still has to do; gone once everything is done. */
export function SetupSteps({ overview, onImport }: { overview: Overview; onImport: () => void }) {
  const steps = setupSteps(overview, onImport);
  const done = steps.filter((s) => s.done).length;
  if (!overview.canManage || done === steps.length) return null;
  return (
    <section aria-labelledby="ai-setup">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="ai-setup" className="text-md font-semibold text-fg">
          {m.ai_setup_title()}
        </h2>
        <span className="text-sm text-muted tabular-nums">
          {m.ai_setup_progress({ done, total: steps.length })}
        </span>
      </div>
      <ul className="mt-4 divide-y divide-line border-y border-line">
        {steps.map((step) => {
          const body = (
            <>
              {step.done ? (
                <CheckCircle size={20} weight="fill" className="shrink-0 text-success" aria-hidden />
              ) : (
                <Circle size={20} className="shrink-0 text-line-strong" aria-hidden />
              )}
              <span className={step.done ? "flex-1 text-muted" : "flex-1 font-medium text-fg"}>
                {step.done ? <span className="sr-only">{m.ai_setup_done_prefix()} </span> : null}
                {step.label}
              </span>
              <CaretRight
                size={14}
                aria-hidden
                className="shrink-0 text-subtle transition-transform duration-(--dur-fast) group-hover:translate-x-0.5 motion-reduce:transition-none"
              />
            </>
          );
          return (
            <li key={step.key}>
              {"link" in step ? (
                <Link {...step.link} className={rowClass}>
                  {body}
                </Link>
              ) : (
                <button type="button" onClick={step.onClick} className={rowClass}>
                  {body}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const HIDE_KEY = "octavo.ai-setup-hidden";
const noSubscribe = () => () => undefined;
const isHidden = () => {
  try {
    return localStorage.getItem(HIDE_KEY) === "1";
  } catch {
    return false;
  }
};

/** One line on the start page while an admin has not finished the setup. */
export function SetupReminder() {
  const { data: overview } = useQuery(overviewQuery);
  // The server cannot know, so it renders nothing and the line never flashes.
  const stored = useSyncExternalStore(noSubscribe, isHidden, () => true);
  const [closed, setClosed] = useState(false);
  const hidden = stored || closed;
  if (hidden || !overview?.canManage) return null;
  const steps = setupSteps(overview, () => undefined);
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length) return null;
  return (
    <div className="mt-6 flex items-center gap-1 rounded-lg border border-line pr-1.5 transition-colors duration-(--dur-fast) hover:border-line-strong">
      <Link to="/ai" className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-4 py-3 text-sm">
        <span className="min-w-0 flex-1 truncate font-medium text-fg">{m.ai_setup_home()}</span>
        <span className="flex shrink-0 gap-1" aria-hidden>
          {steps.map((s) => (
            <span key={s.key} className={`h-1.5 w-4 rounded-pill ${s.done ? "bg-mark" : "bg-active"}`} />
          ))}
        </span>
        <span className="shrink-0 text-xs text-muted tabular-nums">
          {m.ai_setup_progress({ done, total: steps.length })}
        </span>
      </Link>
      <IconButton
        label={m.ai_setup_home_hide()}
        size="sm"
        onClick={() => {
          try {
            localStorage.setItem(HIDE_KEY, "1");
          } catch {
            // Private mode: hidden until the next visit.
          }
          setClosed(true);
        }}
      >
        <X size={14} />
      </IconButton>
    </div>
  );
}
