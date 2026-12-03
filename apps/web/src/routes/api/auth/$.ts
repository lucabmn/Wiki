import { createFileRoute } from "@tanstack/react-router";
import { getServerContext } from "#/server/context.ts";

const handle = async ({ request }: { request: Request }) => (await getServerContext()).auth.handler(request);

export const Route = createFileRoute("/api/auth/$")({
  server: { handlers: { GET: handle, POST: handle } },
});
