import { and, arrayContains, asc, desc, eq, gt, gte, ilike, inArray, lt, ne, or, sql, type SQL } from "drizzle-orm";
import createHttpError from "http-errors";
import { db } from "../db/client.ts";
import { discussions, eventStatus, events, posts, registrations, reports, users } from "../db/schema.ts";
import { EventStatus } from "../types/event.ts";
import { RegistrationStatus } from "../types/registration.ts";
import { ReportTargetType } from "../types/report.ts";
import { notify } from "./notification.service.ts";
import { NotificationType } from "../types/notification.ts";
import { imagesDeletedWithEvents, getEventRow, toEvent } from "../utils/event.util.ts";
import { ModerationService } from "./moderation.service.ts";
import type { Caller } from "../types/user.ts";
import { isMember, memberEventIds, memberIds, memberRegistration } from "./registration.service.ts";
import { deleteImages, saveImage } from "./image.service.ts";
import { getPostRow, postLikerIds, toPost } from "../utils/post.util.ts";
import { containsPattern } from "../utils/sql.util.ts";
import { isUuid, toLean } from "../utils/user.util.ts";
import { UserRole } from "../types/user.ts";

// Who sees an event (GLOSSARY.md: Published event): everyone when it is
// published; otherwise its moderators and, once it is cancelled, its members.
// visibleTo is the rule as SQL for lists, loadEventAs the same rule for one event.
const PUBLISHED: string[] = [EventStatus.APPROVED, EventStatus.FINISHED];

/** SQL condition: the viewer can see the event; undefined (no condition) for admins. */
export function visibleTo(viewer: Pick<Caller, "id" | "role"> | undefined): SQL | undefined {
    if (viewer?.role === UserRole.Admin) return undefined;
    const published = inArray(events.status, [EventStatus.APPROVED, EventStatus.FINISHED]);
    if (!viewer) return published;
    return or(
        published,
        viewer.role === UserRole.Manager ? eq(events.managerId, viewer.id) : sql`false`,
        and(eq(events.status, EventStatus.CANCELLED), inArray(events.id, memberEventIds(viewer.id))),
    )!;
}

/** The event row if the viewer can see it; 404 "Event not found" otherwise, never 403. */
export async function loadEventAs(viewer: Pick<Caller, "id" | "role"> | undefined, eventId: string) {
    const event = await getEventRow(eventId);
    if (!event) throw createHttpError(404, "Event not found");
    if (PUBLISHED.includes(event.status)) return event;
    if (viewer && (await ModerationService.isModerator(viewer, { event })
        || (event.status === EventStatus.CANCELLED && await isMember(viewer.id, event.id)))) return event;
    throw createHttpError(404, "Event not found");
}

/** The fields a create or update may set; anything else in the payload is ignored. */
type EventInput = Partial<Pick<typeof events.$inferInsert,
    "title" | "description" | "location" | "endAt" | "maxMembers" | "isPublic" | "tags" | "image">> & {
    startAt?: string | Date;
    endAt?: string | Date | null;
};

const toDate = (value: string | Date) => (value instanceof Date ? value : new Date(value));

/** Only the keys the caller actually sent, with the dates parsed. */
function pickEventFields(input: EventInput) {
    const { startAt, endAt, ...rest } = input;
    const picked: Partial<typeof events.$inferInsert> = {};
    for (const key of ["title", "description", "location", "maxMembers", "isPublic", "tags", "image"] as const) {
        if (rest[key] !== undefined) (picked as any)[key] = rest[key];
    }
    if (startAt !== undefined) picked.startAt = toDate(startAt);
    if (endAt !== undefined) picked.endAt = endAt === null ? null : toDate(endAt);
    for (const d of [picked.startAt, picked.endAt]) if (d && Number.isNaN(d.getTime())) throw createHttpError(400, "Invalid date");
    return picked;
}

/** Pending reports on the posts of each event. */
async function countPendingPostReports(eventIds: string[]) {
    const counts = new Map<string, number>();
    if (!eventIds.length) return counts;

    const eventPosts = await db.select({ id: posts.id, eventId: posts.eventId }).from(posts)
        .where(inArray(posts.eventId, eventIds));
    const eventOfPost = new Map(eventPosts.map((p) => [p.id, p.eventId!]));
    if (!eventOfPost.size) return counts;

    const pending = await db.select({ targetId: reports.targetId }).from(reports).where(and(
        eq(reports.targetType, ReportTargetType.Post),
        eq(reports.status, "pending"),
        inArray(reports.targetId, [...eventOfPost.keys()]),
    ));
    for (const r of pending) {
        const eventId = eventOfPost.get(r.targetId);
        if (eventId) counts.set(eventId, (counts.get(eventId) ?? 0) + 1);
    }
    return counts;
}

export const EventService = {
    /** `cover` is the Cover image's raw bytes; it is saved only once the fields are valid. */
    async createEvent(payload: EventInput, managerId: string, cover?: Buffer) {
        const fields = pickEventFields(payload);
        if (!fields.title || !fields.startAt) throw createHttpError(400, "title and startAt are required");

        const image = cover ? await saveImage(cover) : undefined;
        let event;
        try {
            [event] = await db.insert(events)
                .values({ ...fields, ...(image && { image }), title: fields.title, startAt: fields.startAt, managerId })
                .returning();
        } catch (err) {
            await deleteImages(image);
            throw err;
        }

        await notify("admins", NotificationType.EVENT_PENDING, { eventId: event!.id, eventTitle: event!.title }, managerId);
        return toEvent(event!);
    },

    /** `cover` is the Cover image's raw bytes; it is saved only once the event and the actor check out. */
    async updateEvent(eventId: string, updates: EventInput, currentUserId: string, currentUserRole: UserRole, cover?: Buffer) {
        const event = await getEventRow(eventId);
        if (!event) throw createHttpError(404, "Event not found");
        await ModerationService.assertModerator({ id: currentUserId, role: currentUserRole }, { event });

        const fields = pickEventFields(updates);
        const image = cover ? await saveImage(cover) : undefined;
        let updated;
        try {
            // ponytail: two concurrent replacements both read the same old Cover image, so the losing
            // request's new file is orphaned; read the old image in the update statement, or sweep unreferenced files.
            [updated] = await db.update(events)
                .set({ ...fields, ...(image && { image }), updatedAt: new Date() })
                .where(eq(events.id, event.id))
                .returning();
        } catch (err) {
            await deleteImages(image);
            throw err;
        }
        if (updated!.image !== event.image) await deleteImages(event.image);
        // A new start time needs a new 24-hour reminder (services/reminder.service.ts).
        if (updated!.startAt.getTime() !== event.startAt.getTime()) {
            await db.update(registrations).set({ reminderSentAt: null }).where(eq(registrations.eventId, event.id));
        }

        await notify({ userIds: await memberIds(event.id) }, NotificationType.EVENT_UPDATED,
            { eventId: event.id, eventTitle: updated!.title }, currentUserId);

        return toEvent(updated!);
    },

    async getEventById(eventId: string, viewer?: Caller) {
        const event = await loadEventAs(viewer, eventId);
        // No email: this route is public, so it would hand every manager's address to anyone.
        const [manager] = await db.select({ id: users.id, name: users.name }).from(users)
            .where(eq(users.id, event.managerId));
        if (!manager) throw createHttpError(404, "Event not found");
        // managerId comes back populated with the manager's id and name.
        const body = { ...toEvent(event), managerId: toLean(manager) };

        if (!viewer) {
            return { event: body, viewer: { isMember: false, isModerator: false }, conflictingEvents: [], hasConflict: false };
        }
        const userId = viewer.id;
        const [member, moderator] = await Promise.all([
            isMember(userId, event.id), ModerationService.isModerator(viewer, { event }),
        ]);

        const end = event.endAt ?? new Date("2999-12-31");
        const conflicts = await db.select({
            id: events.id, title: events.title, startAt: events.startAt, endAt: events.endAt, location: events.location,
        }).from(registrations)
            .innerJoin(events, eq(events.id, registrations.eventId))
            .where(and(
                eq(registrations.volunteerId, userId),
                memberRegistration,
                ne(events.id, event.id),
                eq(events.status, EventStatus.APPROVED),
                lt(events.startAt, end),
                gt(events.endAt, event.startAt),
            ))
            .orderBy(asc(events.startAt));

        const conflictingEvents = conflicts.map((c) => ({ ...toLean(c), id: c.id }));
        return {
            event: body, viewer: { isMember: member, isModerator: moderator },
            conflictingEvents, hasConflict: conflictingEvents.length > 0,
        };
    },

    async findEvents(
        filters: any = {},
        options: { page?: number; limit?: number } = {}
    ) {
        const page = Math.max(1, Math.floor(Number(options.page || 1)));
        const limit = Math.max(1, Math.min(100, Math.floor(Number(options.limit || 20))));

        const conditions: SQL[] = [];

        if (filters.q) {
            const pattern = containsPattern(String(filters.q));
            conditions.push(or(ilike(events.title, pattern), ilike(events.description, pattern))!);
        }

        if (filters.tag) conditions.push(arrayContains(events.tags, [String(filters.tag)]));

        if (filters.status) {
            // Unknown names match nothing, as they did; Postgres would reject them outright.
            const wanted = typeof filters.status === "string" ? filters.status.split(",") : [];
            const known = wanted.filter((s: string): s is (typeof eventStatus.enumValues)[number] =>
                (eventStatus.enumValues as readonly string[]).includes(s));
            conditions.push(known.length ? inArray(events.status, known) : sql`false`);
        }

        if (filters.startFrom) {
            const from = new Date(filters.startFrom);
            if (Number.isNaN(from.getTime())) throw createHttpError(400, "Invalid startFrom");
            conditions.push(gte(events.startAt, from));
        }

        if (filters.managerId) {
            conditions.push(isUuid(filters.managerId) ? eq(events.managerId, filters.managerId) : sql`false`);
        }

        // Whatever the filters ask for, the viewer sees only what visibleTo lets them.
        const visible = visibleTo(filters.viewer as Caller | undefined);
        if (visible) conditions.push(visible);

        const where = and(...conditions);

        const [rows, total] = await Promise.all([
            db.select().from(events).where(where)
                .orderBy(desc(events.startAt), asc(events.id)) // id breaks ties so pages don't shuffle
                .offset((page - 1) * limit)
                .limit(limit),
            db.$count(events, where),
        ]);

        const ids = rows.map((r) => r.id);
        const pending = ids.length
            ? await db.select({ eventId: registrations.eventId, volunteerId: registrations.volunteerId })
                .from(registrations)
                .where(and(inArray(registrations.eventId, ids), eq(registrations.status, RegistrationStatus.PENDING)))
                .orderBy(asc(registrations.createdAt), asc(registrations.id))
            : [];
        const reportCounts = await countPendingPostReports(ids);

        const items = rows.map((row) => ({
            ...toEvent(row),
            requests: pending.filter((p) => p.eventId === row.id).map((p) => ({ id: p.volunteerId })),
            pendingReportsCount: reportCounts.get(row.id) ?? 0,
        }));

        return { items, total, page, limit };
    },

    async approveEvent(eventId: string, adminId: string) {
        const event = await getEventRow(eventId);
        if (!event) throw createHttpError(404, "Event not found");
        if (event.status === EventStatus.APPROVED) return toEvent(event);

        const approved = await db.transaction(async (tx) => {
            // The manager is the event's first member, unless they are already registered.
            const [enrolled] = await tx.insert(registrations)
                .values({ eventId: event.id, volunteerId: event.managerId, status: RegistrationStatus.APPROVED })
                .onConflictDoNothing()
                .returning({ id: registrations.id });

            const [row] = await tx.update(events)
                .set({
                    status: EventStatus.APPROVED,
                    ...(enrolled ? { currentMembers: sql`${events.currentMembers} + 1` } : {}),
                    updatedAt: new Date(),
                })
                .where(eq(events.id, event.id))
                .returning();
            return row!;
        });

        await db.insert(discussions).values({ eventId: approved.id }).onConflictDoNothing();

        await notify({ userId: approved.managerId }, NotificationType.EVENT_APPROVED,
            { eventId: approved.id, eventTitle: approved.title }, adminId);
        return toEvent(approved);
    },

    // The event's pinned post is the one with the `pinned` flag; pinning one unpins the rest,
    // and pinning the pinned post again unpins it.
    async pinPostOnEvent(eventId: string, postId: string, managerId: string, managerRole: UserRole) {
        const event = await getEventRow(eventId);
        if (!event) throw createHttpError(404, "Event not found");
        await ModerationService.assertModerator({ id: managerId, role: managerRole }, { event });

        const post = await getPostRow(postId);
        if (!post) throw createHttpError(404, "Post not found");
        if (post.eventId !== event.id) throw createHttpError(400, "Post does not belong to event");
        const pinned = await db.transaction(async (tx) => {
            await tx.update(posts).set({ pinned: false })
                .where(and(eq(posts.eventId, event.id), eq(posts.pinned, true)));
            const [row] = await tx.update(posts).set({ pinned: !post.pinned, updatedAt: new Date() })
                .where(eq(posts.id, post.id)).returning();
            return row!;
        });
        return toPost(pinned, (await postLikerIds([pinned.id])).get(pinned.id) ?? []);
    },

    async getEventStats(eventId: string, actorId: string, actorRole: UserRole) {
        const event = await getEventRow(eventId);
        if (!event) throw createHttpError(404, "Event not found");
        await ModerationService.assertModerator({ id: actorId, role: actorRole }, { event });
        const [postsCount, regsCount] = await Promise.all([
            db.$count(posts, eq(posts.eventId, event.id)),
            db.$count(registrations, eq(registrations.eventId, event.id)),
        ]);
        return {
            postsCount,
            regsCount,
            currentMembers: event.currentMembers
        };
    },

    async deleteEvent(eventId: string, caller: Caller) {
        // Lookup and authorization sit outside the try: the catch below turns
        // everything into a 500, which would mask the 404 and the 403.
        const event = await getEventRow(eventId);
        if (!event) throw createHttpError(404, "Event not found");
        // The next visitor comes to see the demo events; edits are undone by the demo reset (#111).
        if (caller.isDemo) throw createHttpError(403, "Demo accounts can't delete events");
        await ModerationService.assertModerator(caller, { event });

        try {
            const images = await imagesDeletedWithEvents(eq(events.id, event.id));
            // The registrations, posts and discussion go with the event (foreign keys).
            await db.delete(events).where(eq(events.id, event.id));
            await deleteImages(...images);

            return { message: "Event deleted successfully" };
        } catch (err) {
            console.log(err);
            throw createHttpError(500, "Failed to delete event");
        }
    },

    async completeEvent(eventId: string, actorId: string, actorRole: UserRole) {
        const event = await getEventRow(eventId);
        if (!event) throw createHttpError(404, "Event not found");
        await ModerationService.assertModerator({ id: actorId, role: actorRole }, { event });

        const { finished, participants, rejected } = await db.transaction(async (tx) => {
            const [finished] = await tx.update(events)
                .set({ status: EventStatus.FINISHED, updatedAt: new Date() })
                .where(eq(events.id, event.id))
                .returning();
            // Everyone who was in the event is now a completed participant.
            const participants = await tx.update(registrations)
                .set({ status: RegistrationStatus.COMPLETED, completedAt: new Date(), updatedAt: new Date() })
                .where(and(eq(registrations.eventId, event.id), eq(registrations.status, RegistrationStatus.APPROVED)))
                .returning({ volunteerId: registrations.volunteerId });
            // Pending requests can no longer be decided: reject them (they hold no seat).
            const rejected = await tx.update(registrations)
                .set({ status: RegistrationStatus.REJECTED, updatedAt: new Date() })
                .where(and(eq(registrations.eventId, event.id), eq(registrations.status, RegistrationStatus.PENDING)))
                .returning({ volunteerId: registrations.volunteerId });
            return { finished: finished!, participants, rejected };
        });

        await notify({ userIds: participants.map((p) => p.volunteerId) }, NotificationType.EVENT_COMPLETED,
            { eventId: finished.id, eventTitle: finished.title }, actorId);
        await notify({ userIds: rejected.map((r) => r.volunteerId) }, NotificationType.REGISTRATION_REJECTED,
            { eventId: finished.id, eventTitle: finished.title }, actorId);

        return toEvent(finished);
    }
};
