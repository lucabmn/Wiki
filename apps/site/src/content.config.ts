import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { z } from "astro/zod";

const docs = defineCollection({
  loader: glob({ pattern: "**/*.mdx", base: "./src/content/docs" }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    /** Shorter label for the sidebar, when the title is long. */
    navLabel: z.string().optional(),
    /** Unwritten pages: hidden from nav and production builds. */
    draft: z.boolean().default(false),
  }),
});

export const collections = { docs };
