import type { SharedPage } from "@octavo/core/share";
import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { IconButton } from "@octavo/ui/icon-button";
import { Printer } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { PRINT_ROOT, printPage, usePrintable } from "#/features/export/print.ts";
import { ContentView } from "#/features/page/content-view.tsx";
import { dateTimeFormat } from "#/lib/format.ts";

/** A shared page as people without an account see it: no app around it, nothing to sign in to. */
export function PublicPage({ page, token }: { page: SharedPage; token: string }) {
  usePrintable();
  const title = page.title || m.common_untitled();
  return (
    <main className="min-h-dvh bg-panel px-5 pt-8 pb-24 text-md text-fg md:px-10 md:pt-14">
      <article {...PRINT_ROOT} className="mx-auto w-full max-w-[70ch]">
        <header className="mb-10">
          <div className="flex min-h-10 items-center justify-between gap-4 border-b border-line pb-3">
            <p className="min-w-0 truncate text-sm font-medium text-muted">{page.company}</p>
            <IconButton
              label={m.share_page_print()}
              className="-mr-2 pointer-coarse:size-10 print:hidden"
              onClick={() => void printPage(title)}
            >
              <Printer size={18} />
            </IconButton>
          </div>
          {page.icon ? (
            <div className="mt-8 text-5xl leading-none" aria-hidden>
              {page.icon}
            </div>
          ) : null}
          <h1
            className={`font-display text-3xl leading-[1.08] text-balance text-fg ${page.icon ? "mt-3" : "mt-8"}`}
          >
            {title}
          </h1>
          <p className="mt-3 text-sm text-muted">
            <time dateTime={new Date(page.updatedAt).toISOString()} suppressHydrationWarning>
              {m.share_page_updated({
                date: dateTimeFormat({ dateStyle: "long" }).format(new Date(page.updatedAt)),
              })}
            </time>
          </p>
        </header>
        <ContentView doc={page.content} share={token} />
      </article>
    </main>
  );
}

function Notice({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-panel px-6 py-16">
      <div className="w-full max-w-sm">
        <h1 className="font-display text-2xl text-balance text-fg">{title}</h1>
        {children}
      </div>
    </main>
  );
}

/** The same words for every link that does not open, so it never tells whether a page exists. */
export function PublicPageGone() {
  return (
    <Notice title={m.share_page_gone_title()}>
      <p className="mt-3 text-md text-muted">{m.share_page_gone_body()}</p>
    </Notice>
  );
}

export function PublicPageError() {
  return (
    <Notice title={m.share_page_error_title()}>
      <Button className="mt-5" onClick={() => window.location.reload()}>
        {m.share_page_error_retry()}
      </Button>
    </Notice>
  );
}
