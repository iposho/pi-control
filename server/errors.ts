import type {Response} from 'express';

/** Коды совпадают с `ApiErrorCode` фронтенда, плюс служебные NOT_FOUND, BAD_REQUEST и RATE_LIMITED. */
export type ErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'SERVER'
  | 'NOT_FOUND'
  | 'BAD_REQUEST'
  | 'RATE_LIMITED';

export function sendError(res: Response, status: number, code: ErrorCode, message: string): void {
  res.status(status).json({error: {code, message}});
}
