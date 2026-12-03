import { type ApiContext, requestMeta } from "@octavo/api";
import { getServerContext } from "./context.ts";

export async function apiContext(headers: Headers): Promise<ApiContext> {
  const { db, auth } = await getServerContext();
  return { db, auth, headers, meta: requestMeta(headers) };
}
