CREATE TABLE "avatar" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text,
	"organization_id" text,
	"source" text DEFAULT 'upload' NOT NULL,
	"storage_key" text NOT NULL,
	"mime_type" text NOT NULL,
	"size" integer NOT NULL,
	"sha256" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "avatar_userId_unique" UNIQUE("user_id"),
	CONSTRAINT "avatar_organizationId_unique" UNIQUE("organization_id"),
	CONSTRAINT "avatar_storageKey_unique" UNIQUE("storage_key"),
	CONSTRAINT "avatar_one_owner" CHECK (num_nonnulls("avatar"."user_id", "avatar"."organization_id") = 1)
);
--> statement-breakpoint
ALTER TABLE "avatar" ADD CONSTRAINT "avatar_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "avatar" ADD CONSTRAINT "avatar_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;