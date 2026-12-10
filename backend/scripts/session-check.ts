/**
 * Checks session.service resolve(): every refusal reason and a valid token,
 * with a stubbed user lookup, so it needs no database (only JWT_SECRET).
 *
 * Run with: npm run check:session
 */
import assert from 'node:assert/strict';
import 'dotenv/config';
import jwt from 'jsonwebtoken';
import { issueRefreshToken, issueToken, resolve } from '../services/session.service.ts';
import { type IUser, UserRole } from '../types/user.ts';
import { DEMO_EMAIL_DOMAIN } from '../utils/demo.util.ts';

const user = (over: Partial<IUser> = {}): IUser => ({
  _id: '00000000-0000-4000-8000-000000000001', username: 'u', email: 'u@test.local', birthdate: new Date('1990-01-01'),
  role: UserRole.Manager, isVerified: true, isActive: true, authProvider: 'local', notificationsEnabled: true,
  notifyOnMention: true, notifyOnEventUpdate: true, tokenVersion: 0, createdAt: new Date(), updatedAt: new Date(), ...over,
});
const as = (u: IUser | null) => async () => u;
const bearer = (u: IUser) => `Bearer ${issueToken(u)}`;

let failed = false;
const check = async (name: string, fn: () => Promise<void>) => {
  try { await fn(); console.log(`  PASS  ${name}`); } catch (e) { failed = true; console.log(`  FAIL  ${name}: ${(e as Error).message}`); }
};
const reason = async (header: string | undefined, u: IUser | null) => {
  const r = await resolve(header, as(u));
  return r.ok ? 'ok' : r.reason;
};

await check('a valid token resolves to its caller and row', async () => {
  const u = user();
  const r = await resolve(bearer(u), as(u));
  assert.ok(r.ok);
  assert.deepEqual(r.caller, { id: u._id, role: UserRole.Manager, isDemo: false });
  assert.equal(r.user, u);
});

await check('a demo account resolves with isDemo', async () => {
  const u = user({ email: `demo-x@${DEMO_EMAIL_DOMAIN}` });
  const r = await resolve(bearer(u), as(u));
  assert.ok(r.ok && r.caller.isDemo);
});

await check('missing: no header or not Bearer', async () => {
  assert.equal(await reason(undefined, user()), 'missing');
  assert.equal(await reason('Basic abc', user()), 'missing');
});

await check('invalid: garbage, wrong secret, refresh token, other algorithm', async () => {
  const u = user();
  const claims = { id: u._id, email: u.email, role: u.role };
  assert.equal(await reason('Bearer nope', u), 'invalid');
  assert.equal(await reason(`Bearer ${jwt.sign(claims, 'other-secret', { expiresIn: '1h' })}`, u), 'invalid');
  assert.equal(await reason(`Bearer ${issueRefreshToken(u)}`, u), 'invalid');
  assert.equal(await reason(`Bearer ${jwt.sign(claims, process.env.JWT_SECRET!, { algorithm: 'HS384', expiresIn: '1h' })}`, u), 'invalid');
});

await check('revoked: the user is gone or its token_version moved on', async () => {
  const u = user();
  assert.equal(await reason(bearer(u), null), 'revoked');
  assert.equal(await reason(bearer(u), user({ tokenVersion: 1 })), 'revoked');
});

await check('banned: flagged, or until a future date; a past date is not', async () => {
  const u = user();
  assert.equal(await reason(bearer(u), user({ isBanned: true })), 'banned');
  assert.equal(await reason(bearer(u), user({ bannedUntil: new Date(Date.now() + 864e5) })), 'banned');
  assert.equal(await reason(bearer(u), user({ bannedUntil: new Date(Date.now() - 864e5) })), 'ok');
});

await check('inactive', async () => {
  assert.equal(await reason(bearer(user()), user({ isActive: false })), 'inactive');
});

console.log(failed ? 'SESSION CHECK FAILED' : 'SESSION CHECK PASSED');
process.exit(failed ? 1 : 0);
