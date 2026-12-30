import { cx } from "@octavo/ui/cx";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { type Crumb, TopBar } from "./top-bar.tsx";

/**
 * Frame of a top-level screen: top bar, title with one action, content. All of them share one width, one
 * title size and one distance to the bar. The bar names the screen only once its title has scrolled away.
 */
export function Screen({
  title,
  barTitle = title,
  crumbs = [],
  barActions,
  action,
  meta,
  width = "normal",
  children,
}: {
  title: string;
  /** The bar's name for the screen when the title is a sentence. */
  barTitle?: string;
  /** Screens above this one. */
  crumbs?: Crumb[];
  barActions?: ReactNode;
  /** The screen's main control, right of the title. */
  action?: ReactNode;
  /** One quiet line under the title. */
  meta?: ReactNode;
  width?: "normal" | "wide";
  children: ReactNode;
}) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [titleInView, setTitleInView] = useState(true);
  useEffect(() => {
    const heading = titleRef.current;
    if (!heading) return;
    // 48px: the height of the sticky bar that covers the title.
    const observer = new IntersectionObserver(([entry]) => setTitleInView(Boolean(entry?.isIntersecting)), {
      rootMargin: "-48px 0px 0px 0px",
    });
    observer.observe(heading);
    return () => observer.disconnect();
  }, []);
  return (
    <>
      <TopBar crumbs={[...crumbs, { label: barTitle }]} actions={barActions} quietTitle={titleInView} />
      <div
        className={cx(
          "mx-auto w-full px-5 pt-6 pb-24 md:px-10 md:pt-10",
          width === "wide" ? "max-w-4xl" : "max-w-3xl",
        )}
      >
        <header className="flex min-h-9 flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <h1 ref={titleRef} className="font-display min-w-0 text-3xl text-fg">
            {title}
          </h1>
          {action ? <div className="flex shrink-0 items-center gap-2">{action}</div> : null}
          {meta ? <div className="basis-full text-xs text-subtle">{meta}</div> : null}
        </header>
        {children}
      </div>
    </>
  );
}
