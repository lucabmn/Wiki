import { openApiDocument } from "@octavo/api";
import { env } from "@octavo/env";
import { createFileRoute } from "@tanstack/react-router";

let cached: Promise<unknown> | undefined;

export const Route = createFileRoute("/api/v1/openapi.json")({
  server: {
    handlers: {
      GET: async () => Response.json(await (cached ??= openApiDocument(`${env.APP_URL}/api/v1`))),
    },
  },
});
