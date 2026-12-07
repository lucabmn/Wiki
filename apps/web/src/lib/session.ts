import { queryOptions } from "@tanstack/react-query";
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { count } from "drizzle-orm";

export type SessionInfo = {
  /** `locale`: the language stored on the account, null while the person has not chosen one. */
  user: { id: string; name: string; email: string; image: string | null; locale: string | null };
  activeOrganizationId: string | null;
} | null;

export const getSession = createServerFn({ method: "GET" }).handler(async (): Promise<SessionInfo> => {
  const { getServerContext } = await import("#/server/context.ts");
  const { auth } = await getServerContext();
  const session = await auth.api.getSession({ headers: new Headers(getRequestHeaders()) });
  if (!session) return null;
  return {
    user: {
      id: session.user.id,
      name: session.user.name,
      email: session.user.email,
      image: session.user.image ?? null,
      locale: session.user.locale ?? null,
    },
    activeOrganizationId: session.session.activeOrganizationId ?? null,
  };
});

export const sessionQuery = queryOptions({
  queryKey: ["session"],
  queryFn: () => getSession(),
  staleTime: 60_000,
});

export type AuthConfig = { entraEnabled: boolean; signupOpen: boolean };

/** What the sign-in screens may offer: Microsoft sign-in and whether sign-up is open right now. */
export const getAuthConfig = createServerFn({ method: "GET" }).handler(async (): Promise<AuthConfig> => {
  const [{ env }, { getServerContext }, { user }] = await Promise.all([
    import("@octavo/env"),
    import("#/server/context.ts"),
    import("@octavo/db/schema"),
  ]);
  let signupOpen = env.AUTH_ALLOW_SIGNUP === true;
  if (env.AUTH_ALLOW_SIGNUP === undefined) {
    const { db } = await getServerContext();
    const [row] = await db.select({ n: count() }).from(user);
    signupOpen = (row?.n ?? 0) === 0;
  }
  return { entraEnabled: env.entraEnabled, signupOpen };
});
