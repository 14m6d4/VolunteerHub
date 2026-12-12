import jwt from 'jsonwebtoken';
import 'dotenv/config';
import { type Caller, type ITokenPayload, type IUser, UserRole } from '../types/user.ts';
import { callerOf } from '../utils/user.util.ts';
import { findUserById } from './user.service.ts';

/**
 * Who is calling: the one place that turns an Authorization header into a
 * Caller (and the full user row), and a user into a token. authMiddleware,
 * optionalAuthMiddleware and every sign-in route go through here.
 */

const JWT_SECRET: string = process.env.JWT_SECRET as string;

// Fail at boot rather than signing every token with a constant that is public
// in this repository's history. A missing or misspelled JWT_SECRET would
// otherwise let anyone forge a token for any user.
if (!JWT_SECRET) {
  throw new Error('JWT_SECRET is not set. Refusing to start with an insecure fallback secret.');
}

const ACCESS_TOKEN_SECONDS = 24 * 60 * 60;
const REFRESH_TOKEN_SECONDS = 7 * 24 * 60 * 60;
// Pinned so a token signed with any other algorithm is refused, whatever the
// library's defaults become.
const ALGORITHM = 'HS256';

type TokenUser = Pick<IUser, 'email'> & { role: UserRole | `${UserRole}`; tokenVersion?: number } & ({ _id: string } | { id: string });

const payloadOf = (user: TokenUser): ITokenPayload => ({
  id: '_id' in user ? String(user._id) : user.id,
  email: user.email,
  role: user.role as UserRole,
  tv: user.tokenVersion ?? 0,
});

/** A one-day access token for the user, carrying its current token_version. */
export const issueToken = (user: TokenUser): string =>
  jwt.sign(payloadOf(user), JWT_SECRET, { algorithm: ALGORITHM, expiresIn: ACCESS_TOKEN_SECONDS });

/** The seven-day refresh cookie. Marked so it can never pass as an access token (see verifyToken). */
export const issueRefreshToken = (user: TokenUser): string =>
  jwt.sign({ ...payloadOf(user), typ: 'refresh' }, JWT_SECRET, { algorithm: ALGORITHM, expiresIn: REFRESH_TOKEN_SECONDS });

/**
 * Verifies an access token. The refresh token is signed with the same secret
 * and carries the same claims, so without the checks below it worked as a
 * Bearer token for seven days. Refused: anything marked as a refresh token, and
 * anything meant to live longer than an access token, which also covers the
 * refresh tokens issued before they were marked.
 */
function verifyToken(token: string): ITokenPayload {
  const decoded = jwt.verify(token, JWT_SECRET, { algorithms: [ALGORITHM] }) as jwt.JwtPayload;
  const { typ, iat, exp } = decoded;
  if (typ !== undefined || typeof iat !== 'number' || typeof exp !== 'number' || exp - iat > ACCESS_TOKEN_SECONDS) {
    throw new jwt.JsonWebTokenError('not an access token');
  }
  return decoded as unknown as ITokenPayload;
}

/** A user is banned if the flag is set, or if a temporary ban has not expired. Login and resolve() both ask. */
export function isBanned(user: Pick<IUser, 'isBanned' | 'bannedUntil'> | { isBanned?: boolean | null; bannedUntil?: Date | null }): boolean {
  if (user.isBanned) return true;
  return Boolean(user.bannedUntil && new Date(user.bannedUntil) > new Date());
}

export function banMessage(user: { bannedReason?: string | null; bannedUntil?: Date | null }): string {
  let message = 'Account is banned.';
  if (user.bannedReason) message += ` Reason: ${user.bannedReason}.`;
  if (user.bannedUntil) message += ` Until: ${new Date(user.bannedUntil).toISOString()}.`;
  return message;
}

export type Refusal = 'missing' | 'invalid' | 'revoked' | 'banned' | 'inactive';
export type Resolution =
  | { ok: true; caller: Caller; user: IUser }
  | { ok: false; reason: Refusal; user?: IUser };

/**
 * Resolves an Authorization header to its caller, or says why not. `findUser`
 * is the user lookup, swappable so check:session runs without a database.
 */
export async function resolve(
  authorization: string | undefined,
  findUser: (id: string) => Promise<IUser | null> = findUserById,
): Promise<Resolution> {
  if (!authorization || !authorization.startsWith('Bearer ')) return { ok: false, reason: 'missing' };

  let payload: ITokenPayload;
  try {
    payload = verifyToken(authorization.split(' ')[1]!);
  } catch {
    return { ok: false, reason: 'invalid' };
  }

  const user = await findUser(payload.id);
  if (!user) return { ok: false, reason: 'revoked' };
  // A password change, reset or ban bumps token_version and so revokes every
  // token signed before it. Tokens issued before tv existed count as 0.
  if ((payload.tv ?? 0) !== user.tokenVersion) return { ok: false, reason: 'revoked', user };
  // Checked on every request, not just at login: tokens live for a day, so a
  // ban issued mid-session would otherwise not take effect until it expired.
  if (isBanned(user)) return { ok: false, reason: 'banned', user };
  if (!user.isActive) return { ok: false, reason: 'inactive', user };

  return { ok: true, caller: callerOf(user), user };
}
