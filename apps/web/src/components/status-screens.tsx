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
          <span className="text-xl text-muted italic">noun</span>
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
      definition="No entry found for this page."
      body="It may be in the trash, or in a space you cannot open."
      action={
        <>
          <Link to="/" className={buttonClass("primary")}>
            Go to home
          </Link>
          <Link to="/search" className={buttonClass("secondary")}>
            Search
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
      definition={offline ? "You are offline." : "Something went wrong."}
      body={
        offline
          ? "Try again once you are back online."
          : error instanceof Error && error.message
            ? `${error.message} Try again, or tell your admin if it keeps happening.`
            : "This page did not load. Try again."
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
            Try again
          </button>
          <Link to="/" className={buttonClass("secondary")}>
            Go to home
          </Link>
        </>
      }
    />
  );
}
