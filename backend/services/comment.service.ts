import { and, desc, eq } from "drizzle-orm";
import createHttpError from "http-errors";
import { db } from "../db/client.ts";
import { commentLikes, comments, users } from "../db/schema.ts";
import { ModerationService } from "./moderation.service.ts";
import type { Caller, UserRole } from "../types/user.ts";
import { assertPostVisible } from "./post.service.ts";
import { notify } from "./notification.service.ts";
import { NotificationType } from "../types/notification.ts";
import { commentLikerIds, getCommentRow, getPostRow, toComment } from "../utils/post.util.ts";
import { toLean } from "../utils/user.util.ts";

const withLikeIds = async (row: typeof comments.$inferSelect) =>
    toComment(row, (await commentLikerIds([row.id])).get(row.id) ?? []);

export const CommentService = {
    async createComment(userId: string, postId: string, content: string, viewer: Caller) {
        const post = await getPostRow(postId);
        if (!post) throw createHttpError(404, "Post not found");
        await assertPostVisible(viewer, post);
        if (!content) throw createHttpError(400, "Comment content is required");

        const [comment] = await db.insert(comments).values({ postId: post.id, authorId: userId, content }).returning();

        // Notification work never fails the comment: no name, no notification.
        const [commenter] = await db.select({ name: users.name }).from(users).where(eq(users.id, userId)).catch(() => []);
        if (commenter) await notify({ userId: post.authorId }, NotificationType.POST_COMMENTED, {
            postId, commentId: comment!.id, userId, actorName: commenter.name, eventId: post.eventId,
            preview: `${content.substring(0, 50)}${content.length > 50 ? '...' : ''}`,
        }, userId);

        return toComment(comment!, []);
    },

    async getCommentsByPost(postId: string, viewer: Caller | undefined) {
        const post = await getPostRow(postId);
        if (!post) return [];
        await assertPostVisible(viewer, post);
        const rows = await db.select({
            comment: comments,
            author: { id: users.id, name: users.name, username: users.username, profilePicture: users.profilePicture },
        }).from(comments)
            .innerJoin(users, eq(users.id, comments.authorId))
            .where(eq(comments.postId, postId))
            .orderBy(desc(comments.createdAt), desc(comments.id));
        const likes = await commentLikerIds(rows.map((r) => r.comment.id));
        return rows.map(({ comment, author }) => ({
            ...toComment(comment, likes.get(comment.id) ?? []),
            authorId: toLean(author),
        }));
    },

    async likeComment(userId: string, commentId: string, viewer: Caller) {
        const comment = await getCommentRow(commentId);
        if (!comment) throw createHttpError(404, "Comment not found");
        const post = await getPostRow(comment.postId);
        if (!post) throw createHttpError(404, "Comment not found");
        await assertPostVisible(viewer, post);

        // Liking again takes the like back.
        const removed = await db.delete(commentLikes)
            .where(and(eq(commentLikes.commentId, comment.id), eq(commentLikes.userId, userId)))
            .returning({ userId: commentLikes.userId });
        if (!removed.length) await db.insert(commentLikes).values({ commentId: comment.id, userId }).onConflictDoNothing();

        return withLikeIds(comment);
    },

    async deleteComment(commentId: string, userId: string, role: UserRole) {
        const comment = await getCommentRow(commentId);
        if (!comment) throw createHttpError(404, "Comment not found");

        if (comment.authorId !== userId) await ModerationService.assertModerator({ id: userId, role }, { comment });

        const deleted = await withLikeIds(comment);
        await db.delete(comments).where(eq(comments.id, comment.id));
        return deleted;
    }
};
