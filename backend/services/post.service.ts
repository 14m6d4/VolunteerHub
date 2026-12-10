import { and, asc, desc, eq, type SQL } from "drizzle-orm";
import createHttpError from "http-errors";
import { db } from "../db/client.ts";
import { postLikes, posts, users } from "../db/schema.ts";
import { deleteImages, saveImage } from "./image.service.ts";
import { ModerationService } from "./moderation.service.ts";
import { isMember } from "./registration.service.ts";
import { notify } from "./notification.service.ts";
import { NotificationType } from "../types/notification.ts";
import { getEventRow } from "../utils/event.util.ts";
import { loadEventAs } from "./event.service.ts";
import type { Caller, UserRole } from "../types/user.ts";
import { getPostRow, postLikerIds, postLikers, toPost } from "../utils/post.util.ts";
import { toLean } from "../utils/user.util.ts";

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
export async function assertPostVisible(viewer: Caller | undefined, post: { eventId: string | null }) {
    if (post.eventId) await loadEventAs(viewer, post.eventId);
}

const withLikeIds = async (row: typeof posts.$inferSelect) =>
    toPost(row, (await postLikerIds([row.id])).get(row.id) ?? []);

export const PostService = {
    async createPost({ userId, userRole, discussionId, eventId, content, file }: { userId: string, userRole: UserRole, discussionId?: unknown, eventId?: string, content?: string, file?: Express.Multer.File }) {
        // A Discussion's posts are the event's posts: posting by discussion is retired.
        if (discussionId !== undefined) throw createHttpError(400, "Post to the event with eventId; discussionId is no longer accepted.");
        if (!content && !file) throw createHttpError(400, "Post must contain either text or image.");

        // Only the event's members and moderators post to it.
        if (eventId) {
            if (!(await getEventRow(eventId))) throw createHttpError(404, "Event not found");
            const allowed = await isMember(userId, eventId)
                || await ModerationService.isModerator({ id: userId, role: userRole }, { eventId });
            if (!allowed) throw createHttpError(403, "Only members of this event can post to it");
        }

        const image = file ? await saveImage(file.buffer) : undefined;

        try {
            const [post] = await db.insert(posts).values({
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

    async getPostsByEvent(eventId: string, viewer: Caller | undefined) {
        await loadEventAs(viewer, eventId);
        return listPosts(eq(posts.eventId, eventId), true);
    },

    async likePost(userId: string, postId: string, viewer: Caller) {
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

    async deletePost(postId: string, userId: string, role: UserRole) {
        const post = await getPostRow(postId);
        if (!post) throw createHttpError(404, "Post not found");

        if (post.authorId !== userId) await ModerationService.assertModerator({ id: userId, role }, { post });

        const deleted = await withLikeIds(post);
        // Its comments and likes go with it (foreign keys).
        await db.delete(posts).where(eq(posts.id, post.id));
        await deleteImages(post.image);
        return deleted;
    },

    async getPostById(postId: string, viewer: Caller | undefined) {
        const row = await getPostRow(postId);
        if (!row) throw createHttpError(404, "Post not found");
        await assertPostVisible(viewer, row);
        const [post] = await listPosts(eq(posts.id, row.id));
        if (!post) throw createHttpError(404, "Post not found");
        return post;
    }
};
