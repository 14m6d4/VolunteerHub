import apiFetch, { apiDownload } from "./api";
import { filenameFromDisposition, saveFile } from "@/utils/download";
import { formatEventDate } from "@/utils/formatDate";
import { managerStatusOf } from "@/utils/eventStatus";
import type { Event, User } from "@/types/event";
import type { EventShortcut } from "@/types/feed";
import type { DiscussionUser } from "@/types/discussion";

/** An event as the API sends it (backend toEvent): `_id` and `id` carry the same value. */
interface ApiEvent {
    _id: string;
    title: string;
    image?: string;
    startAt?: string;
    endAt?: string;
    location?: string;
    currentMembers?: number;
    status?: string;
    tags?: string[];
    description?: string;
    [key: string]: unknown;
}

/** A registration as the API sends it; the endpoint populates one side (event or volunteer). */
interface ApiRegistration<Populated> {
    _id: string;
    status: string;
    isMember?: boolean;
    eventId: Populated;
    volunteerId: Populated;
}

interface ApiVolunteer { _id: string; name: string; username?: string; email: string; profilePicture?: string }

interface EventPage { items: ApiEvent[]; total: number }

/** An event row of the admin table: the API fields, with `id` in place of `_id`. */
export interface AdminEvent {
    id: string;
    title: string;
    description: string;
    startAt: string;
    location: string;
    currentMembers: number;
    tags: string[];
    status: 'draft' | 'pending' | 'approved' | 'cancelled' | 'finished';
    [key: string]: unknown;
}

export async function getEvents(filters?: {
    status?: string;
    tag?: string;
    q?: string;
    startFrom?: string;
    page?: number;
    limit?: number;
    managerId?: string;
}) {
    return apiFetch<EventPage>("/events", {
        query: filters,
    });
}

const myRegistrations = async () =>
    (await apiFetch<{ data: ApiRegistration<ApiEvent>[] }>("/register/me")).data;

/**
 * The public event list (approved and finished events) with the caller's own
 * registration folded in: joined, pending, past or available.
 */
export async function listEventsWithMyStatus(signedIn: boolean): Promise<Event[]> {
    const [page, registrations] = await Promise.all([
        getEvents({ status: "approved,finished" }),
        signedIn ? myRegistrations() : Promise.resolve([]),
    ]);
    const registrationStatus = new Map(registrations.map((r) => [r.eventId._id, r.status]));

    return (page.items || []).map((be) => {
        const status = registrationStatus.get(be._id);
        const isApproved = status === "approved";
        const isPending = status === "pending";
        const isCompleted = status === "completed";
        const isPast = new Date(be.startAt || 0) < new Date() || be.status === "finished" || isCompleted;

        return {
            id: be._id,
            title: be.title,
            image: be.image ?? "",
            date: formatEventDate(be.startAt || ""),
            startAt: be.startAt || "",
            location: be.location || "TBD",
            membersCount: be.currentMembers || 0,
            isJoined: isApproved || isPending || isCompleted,
            isPast,
            status: isPending ? "pending" : isApproved ? "joined" : isPast ? "past" : "available",
            tags: be.tags || [],
            description: be.description || "",
        };
    });
}

/**
 * Every event the caller runs: a manager's own events, or every event for an
 * admin. The API caps a page at 100, so this reads pages until total is reached.
 */
export async function listManagedEvents(caller: { id: string; role?: string }): Promise<Event[]> {
    const managerId = caller.role === "admin" ? undefined : caller.id;
    const events: Event[] = [];
    for (let page = 1; ; page++) {
        const response = await getEvents({ managerId, status: "all", page, limit: 100 });
        const items = response.items || [];
        events.push(...items.map((event) => ({
            ...event,
            id: event._id,
            date: formatEventDate(event.startAt || ""),
            managerStatus: managerStatusOf(event.status),
            membersCount: event.currentMembers || 0,
        }) as unknown as Event));
        if (!items.length || events.length >= response.total) break;
    }
    return events;
}

/** One page of the admin event table. */
export async function listAdminEvents(filters: { q?: string; status: string; page: number; limit: number }) {
    const { items, total } = await getEvents(filters);
    return {
        items: items.map(({ _id, ...rest }) => ({ id: _id, ...rest }) as AdminEvent),
        total,
    };
}

/** The events the feed's shortcuts list: a manager's own, a volunteer's registrations. */
export async function listMyEventShortcuts(caller: { id: string; role?: string }): Promise<EventShortcut[]> {
    const events = caller.role === "manager"
        ? (await getEvents({ managerId: caller.id, status: "all" })).items || []
        : (await myRegistrations()).map((r) => r.eventId);
    return events.map((e) => ({ id: e._id, title: e.title, image: e.image ?? "" }));
}

/**
 * An event's members and pending requests, plus each volunteer's registration
 * id, which the approve/reject/kick calls take.
 */
export async function getEventMembers(eventId: string) {
    const { data } = await apiFetch<{ data: ApiRegistration<ApiVolunteer>[] }>(`/register/${eventId}/`);
    const registrationIdByUser: Record<string, string> = {};
    const members: User[] = [];
    const requests: User[] = [];
    for (const reg of data) {
        const v = reg.volunteerId;
        if (!v) continue;
        registrationIdByUser[v._id] = reg._id;
        const user: User = { id: v._id, name: v.name, username: v.username || v.name, email: v.email };
        if (reg.isMember) members.push(user);
        else if (reg.status === "pending") requests.push(user);
    }
    return { members, requests, registrationIdByUser };
}

export async function createEvent(data: FormData | Record<string, unknown>) {
    const isFormData = data instanceof FormData;
    return apiFetch("/events", {
        method: "POST",
        body: isFormData ? data : JSON.stringify(data),
        headers: isFormData ? {} : { "Content-Type": "application/json" },
    });
}

export async function registerEvent(eventId: string) {
    return apiFetch(`/register/${eventId}`, {
        method: "POST",
    });
}

export async function unregisterEvent(eventId: string) {
    return apiFetch(`/register/${eventId}`, {
        method: "DELETE",
    });
}

export async function approveRegistration(registrationId: string) {
    return apiFetch(`/register/${registrationId}/approve`, {
        method: "POST",
    });
}

export async function rejectRegistration(registrationId: string) {
    return apiFetch(`/register/${registrationId}/reject`, {
        method: "POST",
    });
}

export async function kickMember(registrationId: string) {
    return apiFetch(`/register/${registrationId}/kick`, {
        method: "POST",
    });
}

export async function updateEvent(eventId: string, data: FormData | Record<string, unknown>) {
    const isFormData = data instanceof FormData;
    return apiFetch(`/events/${eventId}`, {
        method: "PUT",
        body: isFormData ? data : JSON.stringify(data),
        headers: isFormData ? {} : { "Content-Type": "application/json" },
    });
}

export async function deleteEvent(eventId: string) {
    return apiFetch(`/events/${eventId}`, {
        method: "DELETE",
    });
}

export async function completeEvent(eventId: string) {
    return apiFetch(`/events/${eventId}/complete`, {
        method: "PATCH",
    });
}

async function downloadCalendar(path: string, fallback: string) {
    const { blob, disposition } = await apiDownload(path);
    saveFile(blob, filenameFromDisposition(disposition, fallback));
}

/** Downloads the .ics of one event you are approved for. */
export async function downloadEventCalendar(eventId: string) {
    return downloadCalendar(`/events/${eventId}/calendar.ics`, "event.ics");
}

/** Downloads one .ics of every approved event of yours that has not ended. */
export async function downloadMyCalendar() {
    return downloadCalendar("/register/me/calendar.ics", "volunteerhub-events.ics");
}

/** A member as the discussion page lists them. */
export type EventMember = DiscussionUser & { email?: string; joinDate?: string };

/**
 * What the discussion page shows of an event: the event with its members, the
 * members, and what the viewer may do (members download the .ics; members and
 * moderators post).
 */
export async function getEventDiscussion(eventId: string) {
    const [{ data }, registrations] = await Promise.all([
        apiFetch<{ data: { event: ApiEvent; viewer: { isMember: boolean; isModerator: boolean } } }>(`/events/${eventId}`),
        apiFetch<{ data: (ApiRegistration<ApiVolunteer> & { createdAt?: string })[] }>(`/register/${eventId}/`),
    ]);
    const members: EventMember[] = registrations.data
        .filter((r) => r.isMember && r.volunteerId)
        .map((r) => ({
            id: r.volunteerId._id,
            name: r.volunteerId.name,
            username: r.volunteerId.username,
            email: r.volunteerId.email,
            avatarUrl: r.volunteerId.profilePicture,
            role: "volunteer",
            joinDate: r.createdAt,
        }));
    const event = {
        ...data.event,
        id: data.event._id,
        date: data.event.startAt,
        bannerImage: data.event.image,
        membersCount: data.event.currentMembers || members.length,
        members,
    } as unknown as Event;
    return { event, members, viewer: data.viewer || { isMember: false, isModerator: false } };
}
