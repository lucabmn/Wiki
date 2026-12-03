import { createFileRoute } from "@tanstack/react-router";
import { handleMcp } from "#/server/mcp-endpoint.ts";

const handle = ({ request }: { request: Request }) => handleMcp(request);

export const Route = createFileRoute("/mcp")({
  server: { handlers: { GET: handle, POST: handle, DELETE: handle, OPTIONS: handle } },
});
