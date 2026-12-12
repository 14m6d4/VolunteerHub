-- Contract step for #129/#130: 0007 moved every post onto event_id and no released code reads or writes
-- posts.discussion_id or the discussions table. drizzle-kit emitted the table drop first, which CASCADE-drops
-- the FK and makes the following DROP CONSTRAINT fail, so the column goes first.
ALTER TABLE "posts" DROP CONSTRAINT "posts_discussion_id_discussions_id_fk";--> statement-breakpoint
DROP INDEX "posts_discussion_id_idx";--> statement-breakpoint
ALTER TABLE "posts" DROP COLUMN "discussion_id";--> statement-breakpoint
DROP TABLE "discussions";
