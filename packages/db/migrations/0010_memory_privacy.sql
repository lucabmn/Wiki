CREATE TYPE "public"."ai_memory_default" AS ENUM('ask', 'on');--> statement-breakpoint
ALTER TYPE "public"."memory_kind" ADD VALUE 'handoff';--> statement-breakpoint
CREATE TABLE "inbox_notice" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "member_settings" ALTER COLUMN "ai_memory_enabled" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "member_settings" ALTER COLUMN "ai_memory_enabled" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "page" ADD COLUMN "memory_pinned" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "page" ADD COLUMN "hidden_from_ai" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "page" ADD COLUMN "memory_tags" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "page" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "page" ADD COLUMN "ai_edited_via" text;--> statement-breakpoint
ALTER TABLE "page" ADD COLUMN "ai_edited_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "page" ADD COLUMN "changed_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "member_settings" ADD COLUMN "memory_retention_months" integer;--> statement-breakpoint
ALTER TABLE "member_settings" ADD COLUMN "memory_notices" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "ai_memory_default" "ai_memory_default" DEFAULT 'ask' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "memory_retention_max_months" integer;--> statement-breakpoint
ALTER TABLE "inbox_notice" ADD CONSTRAINT "inbox_notice_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_notice" ADD CONSTRAINT "inbox_notice_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "inbox_notice_key_idx" ON "inbox_notice" USING btree ("organization_id","user_id","key");--> statement-breakpoint
CREATE INDEX "inbox_notice_user_idx" ON "inbox_notice" USING btree ("organization_id","user_id","updated_at");--> statement-breakpoint
CREATE INDEX "audit_log_org_actor_created_idx" ON "audit_log" USING btree ("organization_id","actor_id","created_at");--> statement-breakpoint
CREATE INDEX "page_memory_changed_idx" ON "page" USING btree ("space_id","changed_at") WHERE "page"."is_memory";