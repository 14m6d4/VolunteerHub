/**
 * Shared setup for the check scripts (`npm run check:*`, `smoke:security`):
 * boot the app, record PASS/FAIL per case, call the API, insert fixtures and
 * remove them again. The scripts stay plain tsx assert scripts.
 *
 * Fixtures are usernames `zz_<name>_<stamp>`; cleanup() deletes every user of
 * this run, and their events, registrations, posts and the rest go with them.
 */
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import 'dotenv/config';
import { like } from 'drizzle-orm';
import { closeDb, db } from '../../db/client.ts';
import { events, registrations, users } from '../../db/schema.ts';
import { UserRole } from '../../types/user.ts';
import { hashPassword } from '../../utils/password.util.ts';

export const stamp = Date.now();
export const PASSWORD = 'Passw0rdLong1';

let server: Server | undefined;
let base = '';
let net = '10.0';

/**
 * Boots the app on an ephemeral port. The app is imported here, not at the top,
 * so a script can set env vars it reads on import (UPLOADS_DIR) first.
 * `callerNet` is the first two octets of the IPs call() sends from, one per script.
 */
export const startApp = async (callerNet = '10.0') => {
  const { default: app } = await import('../../app.ts');
  const s = app.listen(0);
  await new Promise((r) => s.once('listening', r));
  server = s;
  base = `http://127.0.0.1:${(s.address() as { port: number }).port}`;
  net = callerNet;
  return { base, close: () => s.close() };
};

const out: string[] = [];
export const check = async (name: string, fn: () => Promise<void> | void) => {
  try {
    await fn();
    out.push(`  PASS  ${name}`);
  } catch (e) {
    out.push(`  FAIL  ${name}: ${(e as Error).message}`);
    process.exitCode = 1;
  }
};

/** Records a case the script chose not to run, with the reason. */
export const skip = (line: string) => { out.push(`  SKIP  ${line}`); };

/** Prints every case and the verdict, e.g. report('AUTHZ CHECK'). */
export const report = (title: string) => {
  out.forEach((line) => console.log(line));
  console.log(process.exitCode ? `${title} FAILED` : `${title} PASSED`);
};

// Own caller per request so the rate limiter, which keys on CF-Connecting-IP, never interferes.
let caller = 0;
export const call = async (method: string, path: string, body?: unknown, token?: string) => {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'CF-Connecting-IP': `${net}.${caller >> 8}.${caller++ & 255}`,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  let data: any;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
};

type Role = UserRole | `${UserRole}`;
/** A verified user `zz_<n>_<stamp>` straight in the DB: its row plus an access token. */
export const mkUser = async (
  n: string,
  role: Role,
  { password = PASSWORD, ...extra }: Partial<typeof users.$inferInsert> & { password?: string } = {},
) => {
  const [row] = await db.insert(users).values({
    username: `zz_${n}_${stamp}`, email: `zz_${n}_${stamp}@test.local`, passwordHash: await hashPassword(password),
    name: n, birthdate: new Date('1990-01-01'), role: role as UserRole, isVerified: true, ...extra,
  }).returning();
  // Imported here, not at the top: session.service pulls in image.service, which reads UPLOADS_DIR on import.
  const { issueToken } = await import('../../services/session.service.ts');
  return { ...row!, token: issueToken(row!) };
};

/** An approved event straight in the DB, starting in a day unless `values` says otherwise. */
export const mkEvent = async (managerId: string, values: Partial<typeof events.$inferInsert> = {}) => {
  const startAt = values.startAt ?? new Date(Date.now() + 864e5);
  const [row] = await db.insert(events).values({
    title: `zz_event_${stamp}`, location: 'Hanoi', startAt, endAt: new Date(startAt.getTime() + 2 * 36e5),
    managerId, status: 'approved', ...values,
  }).returning();
  return row!;
};

/** A registration straight in the DB; undefined when the user already has one for the event. */
export const mkMember = async (eventId: string, volunteerId: string, status: 'pending' | 'approved' = 'approved') =>
  (await db.insert(registrations).values({ eventId, volunteerId, status }).onConflictDoNothing().returning())[0];

/** Creates through the API as the manager, then has the admin approve it. */
export const mkApprovedEvent = async (
  manager: { token: string }, admin: { token: string }, n: string, extra: Record<string, unknown> = {},
) => {
  const created = await call('POST', '/api/events', {
    title: `zz_${n}_${stamp}`, startAt: new Date(Date.now() + 3 * 864e5).toISOString(),
    endAt: new Date(Date.now() + 4 * 864e5).toISOString(), location: 'Hanoi', ...extra,
  }, manager.token);
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const id: string = created.data.data._id;
  const approved = await call('PATCH', `/api/events/${id}/approve`, undefined, admin.token);
  assert.equal(approved.status, 200, JSON.stringify(approved.data));
  return id;
};

/** Only members post to an event, so the author becomes one first (a direct row, once). */
export const mkPost = async (eventId: string, who: { id: string; token: string }, content = 'hello') => {
  await mkMember(eventId, who.id);
  const res = await call('POST', '/api/posts', { eventId, content }, who.token);
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.data._id as string;
};

/**
 * Deletes this run's users (everything they own goes with them), stops the app and exits.
 * `{ users: false }` skips the delete, for a script that runs without a database.
 */
export const cleanup = async ({ users: drop = true } = {}) => {
  if (drop) await db.delete(users).where(like(users.username, `zz\\_%\\_${stamp}%`));
  server?.close();
  await closeDb();
  process.exit(process.exitCode ?? 0);
};
