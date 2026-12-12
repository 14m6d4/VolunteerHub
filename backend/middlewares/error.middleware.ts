import { type Request, type Response, type NextFunction } from 'express';
import AppError from '../utils/appError.ts';

export default function errorHandler(err: unknown, req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) {
    return next(err as any);
  }

  let statusCode = 500;
  let status = 'error';
  let message = 'Internal Server Error';
  // A machine-readable reason the client acts on, such as "banned" (auth.middleware).
  let code: string | undefined;

  if (err instanceof AppError) {
    statusCode = err.statusCode || 500;
    status = err.status || (String(statusCode).startsWith('4') ? 'fail' : 'error');
    message = err.message || message;
  } else if (err && typeof err === 'object' && 'statusCode' in err && 'message' in (err as any)) {
    const e: any = err;
    statusCode = e.statusCode || e.status || statusCode;
    status = e.status || status;
    message = e.message || message;
    if (e.code === 'banned') code = e.code;
  } else if (err instanceof Error && process.env.NODE_ENV !== 'production') {
    // An unexpected error's message is for the logs, not the client: a driver
    // error names tables, constraints and the values that broke them. Only
    // development sees it here (next to the stack below).
    message = err.message || message;
  }

  // req.log carries the request ID; without this a 500 leaves no log line at all.
  // Only message and stack: driver errors carry the query and its parameters
  // (emails, hashes), which pino's default error serializer would write out.
  if (statusCode >= 500) {
    req.log.error({ err: err instanceof Error ? { message: err.message, stack: err.stack } : { message } }, message);
  }

  const payload: any = {
    status,
    message,
    ...(code ? { code } : {}),
  };

  if (process.env.NODE_ENV !== 'production' && err instanceof Error) {
    payload.stack = err.stack;
  }

  res.status(statusCode).json(payload);
}
