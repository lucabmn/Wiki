import { createHash, timingSafeEqual } from "node:crypto";
import { runDueJobs } from "@octavo/core/jobs/queue";
import { env } from "@octavo/env";
import { createFileRoute } from "@tanstack/react-router";
import { getServerContext } from "#/server/context.ts";

/** Stays below the usual 60 s function limit. */
const DEADLINE_MS = 50_000;

const digest = (value: string) => createHash("sha256").update(value).digest();

function authorized(request: Request, secret: string): boolean {
  const header = request.headers.get("authorization") ?? "";
  // Hashing first gives equal lengths, so the comparison is constant-time whatever was sent.
  return timingSafeEqual(digest(header), digest(`Bearer ${secret}`));
}

/**
 * Runs due background jobs, for hosts without a long-running process (Vercel Cron or any scheduler).
 * Requires `Authorization: Bearer $CRON_SECRET`; does not exist when CRON_SECRET is unset.
 */
async function handle({ request }: { request: Request }): Promise<Response> {
  const secret = env.CRON_SECRET;
  const headers = { "cache-control": "no-store" };
  if (!secret) return new Response("Not found", { status: 404, headers });
  if (!authorized(request, secret)) return Response.json({ error: "unauthorized" }, { status: 401, headers });
  const { db } = await getServerContext();
  const started = Date.now();
  const counts = await runDueJobs(db, { deadline: started + DEADLINE_MS, limit: 500 });
  return Response.json({ ...counts, ms: Date.now() - started }, { headers });
}

export const Route = createFileRoute("/api/cron")({
  server: { handlers: { GET: handle, POST: handle } },
});
