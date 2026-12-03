CREATE TYPE "public"."space_kind" AS ENUM('standard', 'personal');--> statement-breakpoint
CREATE TABLE "page_link" (
	"source_page_id" text NOT NULL,
	"target_page_id" text NOT NULL,
	"organization_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "page_link_source_page_id_target_page_id_pk" PRIMARY KEY("source_page_id","target_page_id")
);
--> statement-breakpoint
CREATE TABLE "member_settings" (
	"organization_id" text NOT NULL,
	"user_id" text NOT NULL,
	"ai_memory_enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_settings_organization_id_user_id_pk" PRIMARY KEY("organization_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "file" DROP CONSTRAINT "file_page_id_page_id_fk";
--> statement-breakpoint
ALTER TABLE "page" ADD COLUMN "is_memory" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "page" ADD COLUMN "created_via" text;--> statement-breakpoint
ALTER TABLE "page" ADD COLUMN "updated_via" text;--> statement-breakpoint
ALTER TABLE "page_version" ADD COLUMN "via" text;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "ai_memory_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "space" ADD COLUMN "kind" "space_kind" DEFAULT 'standard' NOT NULL;--> statement-breakpoint
ALTER TABLE "space" ADD COLUMN "owner_id" text;--> statement-breakpoint
ALTER TABLE "page_link" ADD CONSTRAINT "page_link_source_page_id_page_id_fk" FOREIGN KEY ("source_page_id") REFERENCES "public"."page"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_link" ADD CONSTRAINT "page_link_target_page_id_page_id_fk" FOREIGN KEY ("target_page_id") REFERENCES "public"."page"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_link" ADD CONSTRAINT "page_link_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_settings" ADD CONSTRAINT "member_settings_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_settings" ADD CONSTRAINT "member_settings_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "page_link_target_idx" ON "page_link" USING btree ("target_page_id");--> statement-breakpoint
ALTER TABLE "file" ADD CONSTRAINT "file_page_id_page_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."page"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space" ADD CONSTRAINT "space_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "page_memory_idx" ON "page" USING btree ("space_id","updated_at") WHERE "page"."is_memory";--> statement-breakpoint
CREATE UNIQUE INDEX "space_personal_owner_idx" ON "space" USING btree ("organization_id","owner_id") WHERE "space"."kind" = 'personal';--> statement-breakpoint
ALTER TABLE "space" ADD CONSTRAINT "space_personal_owner_check" CHECK ("space"."kind" = 'standard' or "space"."owner_id" is not null);--> statement-breakpoint
-- Backfill internal links of existing pages; afterwards the app keeps the table current on every write.
INSERT INTO "page_link" ("source_page_id", "target_page_id", "organization_id")
SELECT DISTINCT p."id", t."id", p."organization_id"
FROM "page" p
CROSS JOIN LATERAL jsonb_path_query(p."content", 'lax $.**.marks[*] ? (@.type == "link").attrs.href') AS h(href)
JOIN "page" t
  ON t."id" = substring(h.href #>> '{}' from '^/pages/([A-Za-z0-9_-]{1,64})(?:[/?#]|$)')
 AND t."organization_id" = p."organization_id"
 AND t."id" <> p."id"
ON CONFLICT DO NOTHING;
