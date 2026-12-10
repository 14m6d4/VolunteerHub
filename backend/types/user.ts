/**
 * @enum UserRole
 */
export enum UserRole {
  Volunteer = 'volunteer',
  Manager = 'manager',
  Admin = 'admin',
}

/**
 * @interface IUser
 */
export interface IUser {
  _id: string;
  // Auth & Profile
  username: string;
  // Optional full/display name
  name?: string;
  email: string;
  passwordHash?: string;
  birthdate: Date;
  role: UserRole;

  // Status
  isVerified: boolean;
  isActive: boolean;

  // Auth Provider
  authProvider: 'local' | 'google';
  googleId?: string;
  profilePicture?: string;

  // Social
  friends?: string[];

  // Notification Prefs
  notificationsEnabled: boolean;
  notifyOnMention: boolean;
  notifyOnEventUpdate: boolean;
  // Moderation / Ban fields
  isBanned?: boolean;
  bannedReason?: string;
  bannedUntil?: Date;

  //OTP
  otp?: string | null | undefined;
  otpExpiresAt?: Date | null | undefined;

  // Bumped on password change/reset to revoke issued tokens.
  tokenVersion: number;

  // Timestamps
  createdAt: Date;
  updatedAt: Date;
}

export type IUserDocument = IUser;

/** Who is making a request, as services see it (session.service resolve()). */
export type Caller = { id: string; role: UserRole; isDemo: boolean };

// authMiddleware and optionalAuthMiddleware set both: the caller, and the full row on req.user.
declare global {
  namespace Express {
    interface Request {
      caller?: Caller;
      user?: IUserDocument;
    }
  }
}

/**
 * @interface ITokenPayload
 * Data encoded inside the JWT (used for authentication).
 */
export interface ITokenPayload {
  id: string;
  email: string;
  role: UserRole;
  // users.token_version at signing time. Tokens issued before it existed lack it and count as 0.
  tv?: number;
}

export interface ILoginDTO {
  email?: string;
  username?: string;
  password: string;
}

export interface IRegisterDTO {
  username: string;
  email: string;
  password: string;
  birthdate: Date;
  name?: string;
  role?: UserRole;
}

export type UpdateProfileData = {
  username?: string;
  birthdate?: Date;
  profilePicture?: string;
  notificationsEnabled?: boolean;
  notifyOnMention?: boolean;
  notifyOnEventUpdate?: boolean;
  name?: string;
  // email, role, authProvider not allowed here
};