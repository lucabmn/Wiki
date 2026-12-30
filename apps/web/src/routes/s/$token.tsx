import { DomainError } from "@octavo/core/errors";
import { type SharedPage, sharedPage } from "@octavo/core/share";
import { createFileRoute, notFound } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import { PublicPage, PublicPageError, PublicPageGone } from "#/features/share/public-page.tsx";
import { getServerContext } from "#/server/context.ts";

/** Only the server reads the page, once per load; there is no API behind it that outsiders could call. */
const load = createIsomorphicFn()
  .server(async (token: string): Promise<SharedPage> => {
    const { db } = await getServerContext();
    try {
      return await sharedPage(db, token);
    } catch (error) {
      if (error instanceof DomainError && error.code === "NOT_FOUND") throw notFound();
      // The router would send the message to the browser.
      console.error("[share]", error);
      throw new Error("unavailable");
    }
  })
  .client((_token: string): Promise<SharedPage> => {
    window.location.reload();
    return new Promise(() => undefined);
  });

export const Route = createFileRoute("/s/$token")({
  loader: ({ params }) => load(params.token),
  staleTime: Number.POSITIVE_INFINITY,
  head: ({ loaderData }) => ({
    meta: [
      { title: loaderData ? [loaderData.title, loaderData.company].filter(Boolean).join(" · ") : "Octavo" },
      { name: "robots", content: "noindex, nofollow" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: function Shared() {
    return <PublicPage page={Route.useLoaderData()} token={Route.useParams().token} />;
  },
  notFoundComponent: PublicPageGone,
  errorComponent: PublicPageError,
});
