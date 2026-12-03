import { OpenAPIGenerator } from "@orpc/openapi";
import { OpenAPIHandler } from "@orpc/openapi/fetch";
import { onError } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import { ZodToJsonSchemaConverter } from "@orpc/zod/zod4";
import { router } from "./router.ts";

// Expected errors (4xx) are part of normal operation; only log the unexpected.
const logServerError = (error: unknown) => {
  if (!(error instanceof Error && "status" in error && Number(error.status) < 500))
    console.error("[api]", error);
};

export const rpcHandler = new RPCHandler(router, { interceptors: [onError(logServerError)] });
export const openApiHandler = new OpenAPIHandler(router, { interceptors: [onError(logServerError)] });

export function openApiDocument(serverUrl: string) {
  return new OpenAPIGenerator({ schemaConverters: [new ZodToJsonSchemaConverter()] }).generate(router, {
    info: {
      title: "Octavo API",
      version: "1.0.0",
      description:
        "Read and write your Octavo wiki. Authenticate with a session cookie or `Authorization: Bearer oct_…`.",
    },
    servers: [{ url: serverUrl }],
    components: {
      securitySchemes: { apiKey: { type: "http", scheme: "bearer", description: "Octavo API key (oct_…)" } },
    },
    security: [{ apiKey: [] }],
  });
}
