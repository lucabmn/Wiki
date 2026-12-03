ALTER TABLE "sso_provider" ADD COLUMN "domain_verified" boolean;--> statement-breakpoint
ALTER TABLE "sso_provider" ADD COLUMN "default_role" text DEFAULT 'viewer';