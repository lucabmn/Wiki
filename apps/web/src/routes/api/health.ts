import { createFileRoute } from "@tanstack/react-router";
import { sql } from "drizzle-orm";
import { getServerContext } from "#/server/context.ts";

export const Route = createFileRoute("/api/health")({
  server: {
    handlers: {
      GET: async () => {
        try {
          const { db } = await getServerContext();
          await db.execute(sql`select 1`);
          return Response.json(
            { status: "ok", database: "ok" },
            { headers: { "cache-control": "no-store" } },
          );
        } catch (error) {
          console.error("[health]", error);
          return Response.json({ status: "error", database: "unreachable" }, { status: 503 });
        }
      },
    },
  },
});
