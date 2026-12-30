import { getLocale } from "@octavo/i18n/locale";
import { Toaster } from "@octavo/ui/toast";
import { TooltipProvider } from "@octavo/ui/tooltip";
import type { QueryClient } from "@tanstack/react-query";
import { createRootRouteWithContext, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { getTheme } from "#/lib/theme.ts";
import appCss from "#/styles/app.css?url";

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  // Pages behind a public link follow the visitor's system instead of a setting they never made.
  beforeLoad: ({ location }) => ({
    theme: location.pathname.startsWith("/s/") ? ("system" as const) : getTheme(),
  }),
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "color-scheme", content: "dark light" },
      { title: "Octavo" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
    ],
  }),
  shellComponent: RootDocument,
  component: () => <Outlet />,
});

function RootDocument({ children }: { children: ReactNode }) {
  const { theme } = Route.useRouteContext();
  return (
    // Theme and language come from cookies on the server, so the first paint is already right.
    <html lang={getLocale()} data-theme={theme} suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body>
        <TooltipProvider delay={400}>
          {children}
          <Toaster />
        </TooltipProvider>
        <Scripts />
      </body>
    </html>
  );
}
