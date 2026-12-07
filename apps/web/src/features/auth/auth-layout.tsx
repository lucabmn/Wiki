import { m } from "@octavo/i18n/messages";
import { Logo } from "@octavo/ui/logo";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { DictionaryEntry } from "./dictionary-entry.tsx";
import { Landscape } from "./landscape.tsx";
import { LanguageMenu } from "./language-menu.tsx";

/** Split auth screen: the form on the panel, the landscape with the dictionary entry beside it. */
export function AuthLayout({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle?: ReactNode;
  children?: ReactNode;
  /** Small print under the form (links to the other auth screens). */
  footer?: ReactNode;
}) {
  return (
    <div className="grid min-h-dvh bg-base p-2 lg:grid-cols-[minmax(30rem,1fr)_1.1fr] lg:gap-2">
      <main className="relative flex flex-col overflow-hidden rounded-xl border border-line bg-panel px-6 pt-6 pb-0 sm:px-12 lg:pb-6">
        <div className="flex items-center justify-between gap-4">
          <Link to="/" className="w-fit rounded-sm" aria-label={m.auth_layout_home_aria()}>
            <Logo size={26} wordmark />
          </Link>
          <LanguageMenu />
        </div>
        <div className="mx-auto flex w-full max-w-[24rem] flex-1 flex-col justify-center py-10 sm:py-14">
          <h1 className="font-display text-4xl leading-[1.05] tracking-[-0.03em] text-balance text-fg">
            {title}
          </h1>
          {subtitle ? <p className="mt-3 text-sm text-pretty text-muted">{subtitle}</p> : null}
          {children ? <div className="mt-8">{children}</div> : null}
          {footer ? <div className="mt-8 text-sm text-muted">{footer}</div> : null}
        </div>
        {/* Small screens: the near ridges as a band along the bottom of the sheet. */}
        <Landscape
          scene="band"
          className="-mx-6 mt-2 block h-24 w-[calc(100%+3rem)] sm:-mx-12 sm:w-[calc(100%+6rem)] lg:hidden"
        />
      </main>
      <aside className="relative hidden overflow-hidden rounded-xl border border-line lg:block">
        <Landscape className="absolute inset-0 size-full" />
        <div className="absolute inset-x-0 top-0 p-12 xl:p-16">
          <DictionaryEntry />
        </div>
      </aside>
    </div>
  );
}
