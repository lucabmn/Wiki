DROP TABLE "space_member" CASCADE;--> statement-breakpoint
ALTER TABLE "space" DROP COLUMN "visibility";--> statement-breakpoint
DROP TYPE "public"."space_role";--> statement-breakpoint
DROP TYPE "public"."space_visibility";