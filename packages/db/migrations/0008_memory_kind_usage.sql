CREATE TYPE "public"."memory_kind" AS ENUM('preference', 'fact', 'decision', 'status', 'pitfall', 'howto');--> statement-breakpoint
ALTER TABLE "page" ADD COLUMN "memory_kind" "memory_kind";--> statement-breakpoint
ALTER TABLE "page" ADD COLUMN "memory_read_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "page" ADD COLUMN "memory_read_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "page" ADD CONSTRAINT "page_memory_kind_check" CHECK ("page"."memory_kind" is null or "page"."is_memory");