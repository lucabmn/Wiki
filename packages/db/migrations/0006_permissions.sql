CREATE TYPE "public"."page_restriction_kind" AS ENUM('view', 'edit');--> statement-breakpoint
CREATE TYPE "public"."access_level" AS ENUM('read', 'comment', 'edit', 'manage');--> statement-breakpoint
CREATE TYPE "public"."default_access" AS ENUM('none', 'read', 'comment', 'edit');--> statement-breakpoint
CREATE TYPE "public"."space_ai_access" AS ENUM('inherit', 'read', 'propose', 'off');--> statement-breakpoint
CREATE TYPE "public"."subject_type" AS ENUM('user', 'group');--> statement-breakpoint
CREATE TABLE "user_group" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"source" text DEFAULT 'octavo' NOT NULL,
	"external_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_group_member" (
	"group_id" text NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_group_member_group_id_user_id_pk" PRIMARY KEY("group_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "page_restriction" (
	"page_id" text NOT NULL,
	"organization_id" text NOT NULL,
	"kind" "page_restriction_kind" NOT NULL,
	"subject_type" "subject_type" NOT NULL,
	"subject_id" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "page_restriction_page_id_kind_subject_type_subject_id_pk" PRIMARY KEY("page_id","kind","subject_type","subject_id")
);
--> statement-breakpoint
CREATE TABLE "oauth_connection_settings" (
	"organization_id" text NOT NULL,
	"user_id" text NOT NULL,
	"client_id" text NOT NULL,
	"space_ids" text[],
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "oauth_connection_settings_organization_id_user_id_client_id_pk" PRIMARY KEY("organization_id","user_id","client_id")
);
--> statement-breakpoint
CREATE TABLE "space_grant" (
	"space_id" text NOT NULL,
	"subject_type" "subject_type" NOT NULL,
	"subject_id" text NOT NULL,
	"level" "access_level" NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "space_grant_space_id_subject_type_subject_id_pk" PRIMARY KEY("space_id","subject_type","subject_id")
);
--> statement-breakpoint
ALTER TABLE "space" ADD COLUMN "default_access" "default_access" DEFAULT 'edit' NOT NULL;--> statement-breakpoint
ALTER TABLE "space" ADD COLUMN "ai_access" "space_ai_access" DEFAULT 'inherit' NOT NULL;--> statement-breakpoint
ALTER TABLE "user_group" ADD CONSTRAINT "user_group_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_group_member" ADD CONSTRAINT "user_group_member_group_id_user_group_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."user_group"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_group_member" ADD CONSTRAINT "user_group_member_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_restriction" ADD CONSTRAINT "page_restriction_page_id_page_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."page"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_restriction" ADD CONSTRAINT "page_restriction_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_restriction" ADD CONSTRAINT "page_restriction_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_connection_settings" ADD CONSTRAINT "oauth_connection_settings_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_connection_settings" ADD CONSTRAINT "oauth_connection_settings_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_grant" ADD CONSTRAINT "space_grant_space_id_space_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."space"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_grant" ADD CONSTRAINT "space_grant_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "user_group_org_name_idx" ON "user_group" USING btree ("organization_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "user_group_external_idx" ON "user_group" USING btree ("organization_id","source","external_id") WHERE "user_group"."external_id" is not null;--> statement-breakpoint
CREATE INDEX "user_group_member_user_idx" ON "user_group_member" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "page_restriction_org_idx" ON "page_restriction" USING btree ("organization_id","kind");--> statement-breakpoint
CREATE INDEX "space_grant_subject_idx" ON "space_grant" USING btree ("subject_type","subject_id");--> statement-breakpoint
CREATE INDEX "page_parent_idx" ON "page" USING btree ("parent_id");--> statement-breakpoint
-- Existing spaces: open spaces stay editable by every member and follow the workspace AI settings; private
-- spaces become "no default access" and are hidden from AI clients until someone opens them.
UPDATE "space" SET "default_access" = 'none', "ai_access" = 'off' WHERE "kind" = 'standard' AND "visibility" = 'private';--> statement-breakpoint
UPDATE "space" SET "default_access" = 'none' WHERE "kind" = 'personal';--> statement-breakpoint
INSERT INTO "space_grant" ("space_id", "subject_type", "subject_id", "level", "created_at")
SELECT "space_id", 'user', "user_id",
  (CASE "role" WHEN 'manager' THEN 'manage' WHEN 'editor' THEN 'edit' ELSE 'read' END)::"access_level",
  "created_at"
FROM "space_member"
ON CONFLICT DO NOTHING;
