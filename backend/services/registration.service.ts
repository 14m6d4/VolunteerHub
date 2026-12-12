import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import createHttpError from "http-errors";
import { db } from "../db/client.ts";
import { events, registrationStatus, registrations, users } from "../db/schema.ts";
import { EventStatus } from "../types/event.ts";
import { RegistrationStatus } from "../types/registration.ts";
import { notify } from "./notification.service.ts";
import { NotificationType } from "../types/notification.ts";
import { getEventRow, toEvent, toRegistration } from "../utils/event.util.ts";
import { ModerationService } from "./moderation.service.ts";
import type { Caller, UserRole } from "../types/user.ts";
import { isUniqueViolation, isUuid, toLean } from "../utils/user.util.ts";

const getRegistrationRow = async (regId: string) => {
    if (!isUuid(regId)) return undefined;
    const [row] = await db.select().from(registrations).where(eq(registrations.id, regId));
    return row;
};

/** A registration and the event it belongs to, or the 404 for whichever is missing. */
async function getRegistrationWithEvent(regId: string) {
    const reg = await getRegistrationRow(regId);
    if (!reg) throw createHttpError(404, "Registration not found");
    const event = await getEventRow(reg.eventId);
    if (!event) throw createHttpError(404, "Event not found");
    return { reg, event };
}

// Atomic, so two requests can neither double count nor go below zero.
const decrementSeats = sql`greatest(${events.currentMembers} - 1, 0)`;
const incrementSeats = sql`${events.currentMembers} + 1`;

// A Member (GLOSSARY.md) is a user whose registration is in one of these
// states; such a registration also holds a seat in current_members. Every
// read of membership goes through the exports below.
const MEMBER_STATUSES = [RegistrationStatus.APPROVED, RegistrationStatus.COMPLETED];

export const isMemberStatus = (status: string) => (MEMBER_STATUSES as string[]).includes(status);

/** SQL condition: the registration makes its volunteer a member of its event. */
export const memberRegistration = inArray(registrations.status, MEMBER_STATUSES);

/** Subquery: the ids of the events the user is a member of. */
export const memberEventIds = (userId: string) =>
    db.select({ id: registrations.eventId }).from(registrations)
        .where(and(eq(registrations.volunteerId, userId), memberRegistration));

/** The ids of the event's members. */
export const memberIds = async (eventId: string) =>
    (await db.select({ id: registrations.volunteerId }).from(registrations)
        .where(and(eq(registrations.eventId, eventId), memberRegistration)))
        .map((r) => r.id);

export const isMember = async (userId: string, eventId: string) =>
    (await db.$count(registrations, and(
        eq(registrations.eventId, eventId), eq(registrations.volunteerId, userId), memberRegistration,
    ))) > 0;

/** A registration as the API returns it, with whether it makes its volunteer a member. */
const toMemberRegistration = (row: typeof registrations.$inferSelect) =>
    ({ ...toRegistration(row), isMember: isMemberStatus(row.status) });

export const RegistrationService = {
    async register(eventId: string, volunteerId: string) {
        const event = await getEventRow(eventId);
        if (!event) throw createHttpError(404, "Event not found");
        if (event.status !== EventStatus.APPROVED) throw createHttpError(400, "Event is not open for registration");
        const now = new Date();
        if (event.startAt <= now) throw createHttpError(400, "Event already started or past registration deadline");
        if (event.maxMembers && event.currentMembers >= event.maxMembers) throw createHttpError(400, "Event is full");

        let reg;
        try {
            [reg] = await db.insert(registrations)
                .values({ eventId: event.id, volunteerId, status: RegistrationStatus.PENDING })
                .returning();
        } catch (err) {
            if (isUniqueViolation(err)) throw createHttpError(400, "You already registered for this event");
            throw err;
        }

        const [volunteer] = await db.select({ name: users.name, username: users.username })
            .from(users).where(eq(users.id, volunteerId));
        const volunteerName = volunteer ? (volunteer.name || volunteer.username) : "A volunteer";

        await notify({ userId: event.managerId }, NotificationType.REGISTRATION_PENDING, {
            eventId: event.id, eventTitle: event.title, volunteerName, registrationId: reg!.id,
            url: `/manage-events?manageMembers=${event.id}`,
        }, volunteerId);
        return toMemberRegistration(reg!);
    },

    async cancelRegistration(eventId: string, volunteerId: string) {
        const event = await getEventRow(eventId);
        const [reg] = event
            ? await db.select().from(registrations)
                .where(and(eq(registrations.eventId, event.id), eq(registrations.volunteerId, volunteerId)))
            : [];
        if (!reg) throw createHttpError(404, "Registration not found");

        if (new Date() >= event!.startAt) throw createHttpError(400, "Cannot cancel after event start");

        await db.transaction(async (tx) => {
            if (reg.status === RegistrationStatus.APPROVED) {
                await tx.update(events).set({ currentMembers: decrementSeats }).where(eq(events.id, event!.id));
            }
            await tx.delete(registrations).where(eq(registrations.id, reg.id));
        });

        return { message: "Registration cancelled successfully" };
    },

    async approveRegistration(regId: string, managerId: string, managerRole: UserRole) {
        const { reg, event } = await getRegistrationWithEvent(regId);
        await ModerationService.assertModerator({ id: managerId, role: managerRole }, { event });

        // Approving someone who already holds a seat must not take a second one.
        if (isMemberStatus(reg.status)) return toMemberRegistration(reg);

        const approved = await db.transaction(async (tx) => {
            // The seat is taken and the limit checked in one statement, so two
            // approvals racing for the last seat cannot both win.
            const [seat] = await tx.update(events)
                .set({ currentMembers: incrementSeats })
                .where(and(
                    eq(events.id, event.id),
                    sql`(${events.maxMembers} is null or ${events.currentMembers} < ${events.maxMembers})`,
                ))
                .returning({ id: events.id });
            if (!seat) throw createHttpError(400, "Event is full");

            const [row] = await tx.update(registrations)
                .set({ status: RegistrationStatus.APPROVED, updatedAt: new Date() })
                .where(eq(registrations.id, reg.id))
                .returning();
            return row!;
        });

        await notify({ userId: reg.volunteerId }, NotificationType.EVENT_JOINED,
            { eventId: event.id, eventTitle: event.title, url: `/events/${event.id}` }, managerId);
        return toMemberRegistration(approved);
    },

    async rejectRegistration(regId: string, managerId: string, managerRole: UserRole) {
        const { reg, event } = await getRegistrationWithEvent(regId);
        await ModerationService.assertModerator({ id: managerId, role: managerRole }, { event });

        await db.transaction(async (tx) => {
            await tx.update(registrations)
                .set({ status: RegistrationStatus.REJECTED, updatedAt: new Date() })
                .where(eq(registrations.id, reg.id));
            // Rejecting an approved member frees the seat they held.
            if (isMemberStatus(reg.status)) {
                await tx.update(events).set({ currentMembers: decrementSeats }).where(eq(events.id, event.id));
            }
        });

        await notify({ userId: reg.volunteerId }, NotificationType.REGISTRATION_REJECTED,
            { eventId: event.id, eventTitle: event.title }, managerId);
        return { message: "Registration rejected and removed" };
    },

    async getRegistrationsForEvent(eventId: string, query: any, actor: Caller) {
        const event = await getEventRow(eventId);
        if (!event) throw createHttpError(404, "Event not found");

        // Being a manager is not enough - it has to be this event's manager.
        // Anyone else, including managers of other events, sees only the
        // roster of members without contact details.
        const includeContactDetails = await ModerationService.isModerator(actor, { event });

        const conditions = [eq(registrations.eventId, eventId)];
        if (!includeContactDetails) conditions.push(memberRegistration);
        else if (query.status) {
            // Unknown names match nothing, as they did; Postgres would reject them outright.
            const known = (registrationStatus.enumValues as readonly string[]).includes(query.status);
            conditions.push(known ? eq(registrations.status, query.status) : sql`false`);
        }

        // Email is only for whoever runs the event. Everyone else sees the
        // public profile fields, so the member list cannot be scraped for
        // addresses by any signed-in user.
        const rows = await db.select({
            registration: registrations,
            volunteer: {
                id: users.id, name: users.name, username: users.username, profilePicture: users.profilePicture,
                ...(includeContactDetails ? { email: users.email } : {}),
            },
        }).from(registrations)
            .innerJoin(users, eq(users.id, registrations.volunteerId))
            .where(and(...conditions))
            .orderBy(asc(registrations.createdAt), asc(registrations.id));

        return rows.map(({ registration, volunteer }) => ({ ...toMemberRegistration(registration), volunteerId: toLean(volunteer) }));
    },

    async getUserRegistrations(userId: string) {
        const rows = await db.select({ registration: registrations, event: events })
            .from(registrations)
            .innerJoin(events, eq(events.id, registrations.eventId))
            .where(and(eq(registrations.volunteerId, userId), ne(registrations.status, RegistrationStatus.REJECTED)))
            .orderBy(asc(registrations.createdAt), asc(registrations.id));

        return rows.map(({ registration, event }) => ({ ...toMemberRegistration(registration), eventId: toEvent(event) }));
    },

    async kickMember(regId: string, actorId: string, actorRole: UserRole) {
        const { reg, event } = await getRegistrationWithEvent(regId);
        await ModerationService.assertModerator({ id: actorId, role: actorRole }, { event });

        // Ensure we only kick approved members (or check logic if you want to kick others too)
        if (reg.status !== RegistrationStatus.APPROVED) {
            throw createHttpError(400, "Member is not approved in this event");
        }

        await db.transaction(async (tx) => {
            await tx.update(registrations)
                .set({ status: RegistrationStatus.REJECTED, updatedAt: new Date() })
                .where(eq(registrations.id, reg.id));
            await tx.update(events).set({ currentMembers: decrementSeats }).where(eq(events.id, event.id));
        });

        await notify({ userId: reg.volunteerId }, NotificationType.EVENT_KICKED,
            { eventId: event.id, eventTitle: event.title }, actorId);
        return { message: "Member kicked from event successfully" };
    }
};
