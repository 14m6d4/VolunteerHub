import apiFetch from "./api";
import type { CommentWithUser, DiscussionUser, DiscussionUserRole, PostWithUser } from "@/types/discussion";

/** A populated author (backend toLean): only the event's post list carries `role`. */
export interface ApiAuthor {
    _id: string;
    name?: string;
    username?: string;
    profilePicture?: string;
    role?: DiscussionUserRole;
}

export interface ApiComment {
    _id: string;
    authorId: ApiAuthor;
    content: string;
    createdAt: string;
}

/** A post as the API sends it: likes are user ids, or populated likers, depending on the endpoint. */
export interface ApiPost {
    _id: string;
    authorId: ApiAuthor;
    content?: string;
    image?: string;
    createdAt: string;
    likes?: (string | { _id: string })[];
}

const toAuthor = (a: ApiAuthor): DiscussionUser => ({
    id: a._id,
    name: a.name || "Unknown",
    username: a.username,
    avatarUrl: a.profilePicture,
    role: a.role || "volunteer",
});

export const toComment = (c: ApiComment): CommentWithUser => ({
    id: c._id,
    userId: c.authorId._id,
    content: c.content,
    timestamp: new Date(c.createdAt),
    author: toAuthor(c.authorId),
});

/** Whether `viewerId` is among a post's likers. */
export const likedBy = (likes: ApiPost["likes"], viewerId: string | undefined) =>
    !!viewerId && !!likes?.some((l) => (typeof l === "string" ? l : l._id) === viewerId);

const toPost = (p: ApiPost, viewerId: string | undefined): PostWithUser => ({
    id: p._id,
    userId: p.authorId._id,
    content: p.content ?? "",
    imageUrl: p.image,
    timestamp: new Date(p.createdAt),
    likes: p.likes?.length || 0,
    likedByMe: likedBy(p.likes, viewerId),
    author: toAuthor(p.authorId),
    comments: [],
});

/** An event's posts, pinned first, as the viewer sees them. */
export async function getEventPosts(eventId: string, viewerId: string | undefined) {
    const { data } = await apiFetch<{ data: ApiPost[] }>(`/events/${eventId}/posts`);
    return data.map((p) => toPost(p, viewerId));
}

// post
export async function likePost(postId: string) {
    return apiFetch(`/posts/${postId}/like`, {
        method: "POST",
    });
}

export async function deletePost(postId: string) {
    return apiFetch(`/posts/${postId}`, {
        method: "DELETE",
    });
}

export async function getPostById(postId: string, viewerId: string | undefined) {
    const { data } = await apiFetch<{ data: ApiPost }>(`/posts/${postId}`);
    return toPost(data, viewerId);
}

// comment
/** Adds a comment; resolves the new comment's id. */
export async function createComment(postId: string, content: string) {
    const { data } = await apiFetch<{ data: { _id: string } }>(`/comments/post/${postId}`, {
        method: "POST",
        body: JSON.stringify({ content }),
    });
    return data._id;
}

/** A post's comments, newest first. */
export async function getComments(postId: string) {
    const { data } = await apiFetch<{ data: ApiComment[] }>(`/comments/post/${postId}`);
    return data.map(toComment);
}

export async function likeComment(commentId: string) {
    return apiFetch(`/comments/like/${commentId}`, {
        method: "POST",
    });
}

export async function deleteComment(commentId: string) {
    return apiFetch(`/comments/${commentId}`, {
        method: "DELETE",
    });
}
