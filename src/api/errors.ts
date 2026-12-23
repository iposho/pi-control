export type ApiErrorCode =
  | 'OFFLINE'
  | 'NETWORK'
  | 'SERVER'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN';

export class ApiError extends Error {
  code: ApiErrorCode;
  constructor(message: string, code: ApiErrorCode = 'NETWORK') {
    super(message);
    this.name = 'ApiError';
    this.code = code;
  }
}
