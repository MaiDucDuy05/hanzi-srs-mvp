export const ACCESS_TOKEN_COOKIE = 'access_token';
export const REFRESH_TOKEN_COOKIE = 'refresh_token';

export const AUTH_ERROR_CODES = {
  SESSION_REPLACED: 'SESSION_REPLACED',
  TOKEN_REUSE_DETECTED: 'TOKEN_REUSE_DETECTED',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  ACCOUNT_BANNED: 'ACCOUNT_BANNED',
} as const;

export type AuthErrorCode =
  (typeof AUTH_ERROR_CODES)[keyof typeof AUTH_ERROR_CODES];

export const REVOKED_SENTINEL = '__REVOKED__';

/** 10 phút cho Access Token của Học viên / Giáo viên */
export const DEFAULT_ACCESS_TTL_SEC = 10 * 60;

/** 7 ngày cho Refresh Token & thời hạn phiên */
export const DEFAULT_REFRESH_TTL_SEC = 7 * 24 * 60 * 60;

/** 1 ngày cho tài khoản ADMIN (miễn trừ giới hạn 1 thiết bị) */
export const ADMIN_ACCESS_TTL_SEC = 24 * 60 * 60;
