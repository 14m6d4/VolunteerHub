import apiFetch from "./api";
import { toComment, type ApiAuthor, type ApiComment, type ApiPost } from "./post.service";
import type { FeedItem } from "@/types/feed";
import { formatEventDate } from "@/utils/formatDate";

interface ApiFeedPost extends ApiPost {
    likes: string[];
    eventId: { _id: string; title?: string; image?: string };
    comments?: ApiComment[];
    commentCount?: number;
}

interface ApiTrendingEvent {
    _id: string;
    title: string;
    image: string;
    startAt?: string;
    location: string;
    currentMembers?: number;
    tags?: string[];
    description: string;
    bestFeature?: { type: string; count: number; days: number };
}

type ApiFeedItem = { type: "post"; data: ApiFeedPost } | { type: "trending"; data: ApiTrendingEvent };

function trendingReason(e: ApiTrendingEvent) {
    if (!e.bestFeature || e.bestFeature.count <= 0) return "Recommended for you";
    const { type, count, days } = e.bestFeature;
    const timeStr = `${days} days`;
    switch (type) {
        case "rapid_growth": return `${count} members joined in ${timeStr}`;
        case "active_community": return `${count} new posts in ${timeStr}`;
        case "hot_discussion": return `${count} new comments in ${timeStr}`;
        default: return "Trending now in your community";
    }
}

const feedAuthor = (a: ApiAuthor) => ({
    id: a._id,
    name: a.name || "Deleted User",
    username: a.username || "deleted",
    avatarUrl: a.profilePicture,
    role: a.role || "volunteer",
});

/**
 * The feed: posts from the viewer's events mixed with trending events. Posts
 * are left out for a signed-out viewer.
 */
export async function getFeed(filters: { tab?: string; page?: number; limit?: number }, viewerId: string | undefined): Promise<FeedItem[]> {
    const { data } = await apiFetch<{ data: ApiFeedItem[] }>("/feed", { query: filters });
    return data.flatMap((item): FeedItem[] => {
        if (item.type === "post") {
            if (!viewerId) return [];
            const p = item.data;
            return [{
                type: "post",
                data: {
                    id: p._id,
                    userId: p.authorId._id,
                    content: p.content || "",
                    imageUrl: p.image,
                    timestamp: new Date(p.createdAt),
                    likes: p.likes?.length || 0,
                    likedByMe: !!p.likes?.includes(viewerId),
                    eventId: p.eventId?._id || "",
                    eventTitle: p.eventId?.title || "Unknown Event",
                    eventImage: p.eventId?.image || "",
                    author: feedAuthor(p.authorId),
                    comments: (p.comments || []).map(toComment),
                    commentCount: p.commentCount || 0,
                },
            }];
        }
        if (item.type === "trending") {
            const e = item.data;
            return [{
                type: "trending",
                data: {
                    id: e._id,
                    title: e.title,
                    image: e.image,
                    date: formatEventDate(e.startAt || ""),
                    location: e.location,
                    membersCount: e.currentMembers || 0,
                    tags: e.tags || [],
                    description: e.description,
                    isTrending: true,
                    trendingReason: trendingReason(e),
                },
            }];
        }
        return [];
    });
}

export async function createPost(formData: FormData) {
    return apiFetch("/posts", {
        method: "POST",
        body: formData,
    });
}
