import { getFile, toUploaded } from "@octavo/core/files/service";
import { z } from "zod";
import { authedProcedure } from "../procedures.ts";
import { IdSchema } from "../schemas.ts";

const FileSchema = z.object({
  id: z.string(),
  url: z.string(),
  name: z.string(),
  mimeType: z.string(),
  size: z.number().int(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
});

/** Uploads and downloads are plain HTTP (`POST /api/files`, `GET /api/files/:id`); this is metadata only. */
export const fileRouter = {
  get: authedProcedure
    .route({ method: "GET", path: "/files/{id}", summary: "File metadata", tags: ["Files"] })
    .input(z.object({ id: IdSchema }))
    .output(FileSchema)
    .handler(async ({ context, input }) =>
      toUploaded(await getFile(context.db, context.principal, input.id)),
    ),
};
