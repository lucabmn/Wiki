import { m } from "@octavo/i18n/messages";
import { buttonClass } from "@octavo/ui/button";
import { ArrowClockwise } from "@phosphor-icons/react";
import { type ErrorComponentProps, Link, useRouter } from "@tanstack/react-router";
import type { ReactNode } from "react";

/** A dictionary entry whose definition is the message: the 404 and error screens share it. */
function Screen({ definition, body, action }: { definition: string; body: ReactNode; action?: ReactNode }) {
  return (
    <main className="grid min-h-[calc(100dvh-1rem)] w-full flex-1 place-items-center px-6 py-16">
      <div className="w-full max-w-md">
        <p className="font-display text-4xl leading-tight text-fg">
          <span className="font-semibold">oc·ta·vo</span>{" "}
          <span className="text-xl text-muted">/ɒkˈtɑːvəʊ/</span>{" "}
          <span className="text-xl text-muted">{m.common_dictionary_noun()}</span>
        </p>
        <h1 className="font-display mt-4 text-2xl leading-snug text-fg">
          <span className="mr-2 font-semibold">1</span>
          <mark className="rounded-xs bg-mark-soft px-1 text-fg [box-decoration-break:clone]">
            {definition}
          </mark>
        </h1>
        <p className="mt-5 text-sm text-muted">{body}</p>
        {action ? <div className="mt-8 flex flex-wrap gap-2">{action}</div> : null}
      </div>
    </main>
  );
}

export function NotFoundScreen() {
  return (
    <Screen
      definition={m.common_dictionary_not_found()}
      body={m.shell_not_found_body()}
      action={
        <>
          <Link to="/" className={buttonClass("primary")}>
            {m.shell_go_home()}
          </Link>
          <Link to="/search" className={buttonClass("secondary")}>
            {m.nav_search()}
          </Link>
        </>
      }
    />
  );
}

export function ErrorScreen({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  const offline = typeof navigator !== "undefined" && !navigator.onLine;
  return (
    <Screen
      definition={offline ? m.shell_error_offline_title() : m.shell_error_title()}
      body={
        offline
          ? m.shell_error_offline_body()
          : error instanceof Error && error.message
            ? m.shell_error_body_with_message({ message: error.message })
            : m.shell_error_body()
      }
      action={
        <>
          <button
            type="button"
            onClick={() => {
              reset();
              void router.invalidate();
            }}
            className={buttonClass("primary")}
          >
            <ArrowClockwise size={16} />
            {m.common_try_again()}
          </button>
          <Link to="/" className={buttonClass("secondary")}>
            {m.shell_go_home()}
          </Link>
        </>
      }
    />
  );
}
