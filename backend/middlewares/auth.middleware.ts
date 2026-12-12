import type { Request, Response, NextFunction } from "express";
import createHttpError from "http-errors";
import type { Caller, IUserDocument } from "../types/user.ts";
import { banMessage, resolve } from "../services/session.service.ts";

export interface AuthenticatedRequest extends Request {
    caller: Caller;
    user: IUserDocument;
}

const refusals = {
    missing: () => createHttpError(401, "Authentication token missing"),
    invalid: () => createHttpError(401, "Invalid or expired token"),
    revoked: (user?: IUserDocument) => createHttpError(401, user ? "Invalid or expired token" : "User no longer exists"),
    banned: (user?: IUserDocument) => createHttpError(403, banMessage(user ?? {}), { code: "banned" }),
    inactive: () => createHttpError(403, "Account is inactive."),
};

export async function authMiddleware(req: Request, _res: Response, next: NextFunction) {
    try {
        const r = await resolve(req.headers.authorization);
        if (!r.ok) return next(refusals[r.reason](r.user));
        req.caller = r.caller;
        req.user = r.user;
        return next();
    } catch {
        return next(createHttpError(500, "Authentication failed"));
    }
}

// A refused token leaves the request anonymous rather than rejected: these
// routes are public, they just lose the personalised view.
export async function optionalAuthMiddleware(req: Request, _res: Response, next: NextFunction) {
    try {
        const r = await resolve(req.headers.authorization);
        if (r.ok) {
            req.caller = r.caller;
            req.user = r.user;
        }
    } catch {
        // anonymous
    }
    return next();
}
