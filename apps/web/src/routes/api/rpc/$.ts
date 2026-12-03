import { rpcHandler } from "@octavo/api";
import { createFileRoute } from "@tanstack/react-router";
import { apiContext } from "#/server/api-context.ts";

async function handle({ request }: { request: Request }) {
  const { response } = await rpcHandler.handle(request, {
    prefix: "/api/rpc",
    context: await apiContext(request.headers),
  });
  return response ?? new Response("Not found", { status: 404 });
}

export const Route = createFileRoute("/api/rpc/$")({
  server: { handlers: { GET: handle, POST: handle, PUT: handle, PATCH: handle, DELETE: handle } },
});
