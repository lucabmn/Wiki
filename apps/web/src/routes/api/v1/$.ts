import { openApiHandler } from "@octavo/api";
import { createFileRoute } from "@tanstack/react-router";
import { apiContext } from "#/server/api-context.ts";

async function handle({ request }: { request: Request }) {
  const { response } = await openApiHandler.handle(request, {
    prefix: "/api/v1",
    context: await apiContext(request.headers),
  });
  return response ?? Response.json({ error: "Not found" }, { status: 404 });
}

export const Route = createFileRoute("/api/v1/$")({
  server: { handlers: { GET: handle, POST: handle, PUT: handle, PATCH: handle, DELETE: handle } },
});
