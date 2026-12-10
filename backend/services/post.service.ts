import { and, asc, desc, eq, type SQL } from "drizzle-orm";
import createHttpError from "http-errors";
import { db } from "../db/client.ts";
import { discussions, postLikes, posts, users } from "../db/schema.ts";
import { deleteImages, saveImage } from "./image.service.ts";
import { ModerationService } from "./moderation.service.ts";
import { isMember } from "./registration.service.ts";
import { notify } from "./notification.service.ts";
import { NotificationType } from "../types/notification.ts";
import { getEventRow } from "../utils/event.util.ts";
import { loadEventAs } from "./event.service.ts";
import type { Actor } from "./moderation.service.ts";
import { eventIdOfPost, getPostRow, postLikerIds, postLikers, toPost } from "../utils/post.util.ts";
import { isUuid, toLean } from "../utils/user.util.ts";

const AUTHOR = { id: users.id, name: users.name, username: users.username, profilePicture: users.profilePicture };
// Never the email: GET /events/:id/posts is public, and it would list every poster's address.
const AUTHOR_WITH_ROLE = { ...AUTHOR, role: users.role };

/** Pinned first, then newest; the author and the likers are populated. */
async function listPosts(where: SQL, withRole = false) {
    const authorColumns = (withRole ? AUTHOR_WITH_ROLE : AUTHOR) as typeof AUTHOR_WITH_ROLE;
    const rows = await db.select({ post: posts, author: authorColumns }).from(posts)
        .innerJoin(users, eq(users.id, posts.authorId))
        .where(where)
        .orderBy(desc(posts.pinned), desc(posts.createdAt), asc(posts.id));
    const likers = await postLikers(rows.map((r) => r.post.id));
    return rows.map(({ post, author }) => ({
        ...toPost(post, likers.get(post.id) ?? []),
        authorId: toLean(author),
    }));
}

/** 404 unless the viewer can see the post's event; a post outside any event is visible to all. */
export async function assertPostVisible(viewer: Actor | undefined, post: { eventId: string | null; discussionId: string | null }) {
    const eventId = await eventIdOfPost(post);
    if (eventId === undefined) throw createHttpError(404, "Post not found");
    if (eventId) await loadEventAs(viewer, eventId);
}

const withLikeIds = async (row: typeof posts.$inferSelect) =>
    toPost(row, (await postLikerIds([row.id])).get(row.id) ?? []);

export const PostService = {
    async createPost({ userId, userRole, discussionId, eventId, content, file }: { userId: string, userRole: string, discussionId?: string, eventId?: string, content?: string, file?: Express.Multer.File }) {
        if (!content && !file) throw createHttpError(400, "Post must contain either text or image.");

        // Only the event's members and moderators post to it or its discussion.
        const eventIds: string[] = [];
        if (eventId) {
            if (!(await getEventRow(eventId))) throw createHttpError(404, "Event not found");
            eventIds.push(eventId);
        }
        if (discussionId) {
            const [discussion] = isUuid(discussionId)
                ? await db.select({ eventId: discussions.eventId }).from(discussions).where(eq(discussions.id, discussionId))
                : [];
            if (!discussion) throw createHttpError(404, "Discussion not found");
            eventIds.push(discussion.eventId);
        }
        for (const id of eventIds) {
            const allowed = await isMember(userId, id)
                || await ModerationService.isModerator({ id: userId, role: userRole }, { eventId: id });
            if (!allowed) throw createHttpError(403, "Only members of this event can post to it");
        }

        const image = file ? await saveImage(file.buffer) : undefined;

        try {
            const [post] = await db.insert(posts).values({
                discussionId: discussionId || null,
                eventId: eventId || null,
                authorId: userId,
                content: content ?? null,
                image: image ?? null,
            }).returning();
            return toPost(post!, []);
        } catch (err) {
            await deleteImages(image);
            throw err;
        }
    },

    async getPostsByDiscussion(discussionId: string, viewer: Actor | undefined) {
        if (!isUuid(discussionId)) return [];
        const [discussion] = await db.select({ eventId: discussions.eventId }).from(discussions)
            .where(eq(discussions.id, discussionId));
        if (!discussion) return [];
        await loadEventAs(viewer, discussion.eventId);
        return listPosts(eq(posts.discussionId, discussionId));
    },

    async getPostsByEvent(eventId: string, viewer: Actor | undefined) {
        await loadEventAs(viewer, eventId);
        return listPosts(eq(posts.eventId, eventId), true);
    },

    async likePost(userId: string, postId: string, viewer: Actor) {
        const post = await getPostRow(postId);
        if (!post) throw createHttpError(404, "Post not found");
        await assertPostVisible(viewer, post);

        // Liking again takes the like back; the primary key keeps a double click from liking twice.
        const removed = await db.delete(postLikes)
            .where(and(eq(postLikes.postId, post.id), eq(postLikes.userId, userId)))
            .returning({ userId: postLikes.userId });
        const isLiked = removed.length > 0;
        if (!isLiked) await db.insert(postLikes).values({ postId: post.id, userId }).onConflictDoNothing();

        if (!isLiked) {
            // Notification work never fails the like: no name, no notification.
            const [liker] = await db.select({ name: users.name }).from(users).where(eq(users.id, userId)).catch(() => []);
            if (liker) await notify({ userId: post.authorId }, NotificationType.POST_LIKED,
                { postId, userId, actorName: liker.name, eventId: post.eventId }, userId);
        }

        return withLikeIds(post);
    },

    async deletePost(postId: string, userId: string, role: string) {
        const post = await getPostRow(postId);
        if (!post) throw createHttpError(404, "Post not found");

        if (post.authorId !== userId) await ModerationService.assertModerator({ id: userId, role }, { post });

        const deleted = await withLikeIds(post);
        // Its comments and likes go with it (foreign keys).
        await db.delete(posts).where(eq(posts.id, post.id));
        await deleteImages(post.image);
        return deleted;
    },

    async getPostById(postId: string, viewer: Actor | undefined) {
        const row = await getPostRow(postId);
        if (!row) throw createHttpError(404, "Post not found");
        await assertPostVisible(viewer, row);
        const [post] = await listPosts(eq(posts.id, row.id));
        if (!post) throw createHttpError(404, "Post not found");
        return post;
    }
};
