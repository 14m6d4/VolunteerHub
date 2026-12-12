-- Data only (#129): a Discussion's posts are the posts with event_id = the event.
-- Move posts that reach their event only through discussion_id onto event_id.
-- discussion_id stays set, so the previous image still finds them; a later release drops it.
UPDATE "posts" SET "event_id" = "discussions"."event_id"
FROM "discussions"
WHERE "posts"."discussion_id" = "discussions"."id" AND "posts"."event_id" IS NULL;
