import apiFetch, { setAuthToken } from "./api";
import type { PublicUserProfile, UpdateProfilePayload } from "@/types/user";
import type { Event } from "@/types/event";
import { formatEventDate } from "@/utils/formatDate";
import { managerStatusOf } from "@/utils/eventStatus";

interface ApiProfileEvent {
  _id: string;
  title: string;
  image: string;
  startAt?: string;
  endAt?: string;
  location: string;
  currentMembers?: number;
  tags?: string[];
  description: string;
  status?: string;
}

// Helper to keep Feed.tsx working (and used in SearchUsers/Friends)
export async function searchUsers(query: string) {
  return apiFetch("/users/search/query", {
    query: { q: query }
  });
}

export async function updateProfile(data: UpdateProfilePayload) {
  const res = await apiFetch("/users/profile/secure", {
    method: "PATCH",
    body: JSON.stringify(data),
    headers: { "Content-Type": "application/json" }
  });
  // A password change revokes every earlier token, so the backend sends this session a fresh one.
  if (res?.accessToken) setAuthToken(res.accessToken);
  return res;
}

export async function getPublicProfile(username: string) {
  return (await apiFetch<{ user: PublicUserProfile }>(`/users/${username}`)).user;
}

/** Counts the profile shows; which ones are set depends on the user's role. */
export interface UserStatCounts {
  eventsOrganized?: number;
  activeEvents?: number;
  completedEvents?: number;
  friends?: number;
}

export async function getUserStats(username: string) {
  return (await apiFetch<{ data: { role: string; stats?: UserStatCounts } }>(`/users/${username}/stats`)).data;
}

/** The events a profile lists: a volunteer's memberships, or the events a manager runs. */
export async function getUserEventsList(username: string, isOwnProfile: boolean): Promise<Event[]> {
  const { data } = await apiFetch<{ data: ApiProfileEvent[] }>(`/users/${username}/events`);
  return data.map((e) => {
    const isPast = !!(e.endAt && new Date(e.endAt) < new Date());
    return {
      id: e._id,
      title: e.title,
      image: e.image,
      date: formatEventDate(e.startAt || ''),
      startAt: e.startAt || '',
      location: e.location,
      membersCount: e.currentMembers || 0,
      isJoined: isOwnProfile,
      isPast,
      status: isPast ? 'past' : 'joined',
      tags: e.tags || [],
      description: e.description,
      managerStatus: managerStatusOf(e.status),
    };
  });
}

