/**
 * API client — fetch wrapper cho backend NestJS (api/v1).
 * - Auth qua cặp HttpOnly cookies (`access_token` 10 phút + `refresh_token` 7 ngày).
 * - Tự động Silent Refresh tuần tự hóa qua Single-Flight Promise + `navigator.locks`
 *   (chống false-positive TOKEN_REUSE_DETECTED khi nhiều request/tab chạy song song).
 * - Bắt mã lỗi `SESSION_REPLACED` / `TOKEN_REUSE_DETECTED` để đá thiết bị cũ ngay lập tức.
 */

const BASE_URL = '/api/v1';

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

type RequestOptions = RequestInit & {
  auth?: boolean;
  contentType?: string | false;
  _retried?: boolean;
};

type RefreshOutcome = 'REFRESHED' | 'KICKED' | 'FAILED';

let refreshInFlight: Promise<RefreshOutcome> | null = null;
let lastRefreshSuccessAt = 0;

function extractErrorInfo(body: unknown): { code?: string; message: string } {
  const obj = body as { code?: unknown; message?: unknown } | null;
  const code = typeof obj?.code === 'string' ? obj.code : undefined;
  const rawMessage = obj?.message;
  const message = Array.isArray(rawMessage)
    ? rawMessage.join(', ')
    : typeof rawMessage === 'string' && rawMessage
      ? rawMessage
      : 'Yêu cầu thất bại. Vui lòng thử lại.';
  return { code, message };
}

function dispatchSessionKicked(code: string, message: string) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('hanzi:session-kicked', {
        detail: { code, message },
      }),
    );
  }
}

async function performRefreshCall(): Promise<RefreshOutcome> {
  // Nếu tab khác trong cùng trình duyệt vừa xoay vòng cookie < 4 giây trước, dùng luôn cookie mới
  if (Date.now() - lastRefreshSuccessAt < 4000) {
    return 'REFRESHED';
  }

  try {
    const res = await fetch(`${BASE_URL}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
    });

    if (res.ok) {
      lastRefreshSuccessAt = Date.now();
      return 'REFRESHED';
    }

    let errBody: unknown = null;
    try {
      errBody = await res.json();
    } catch {
      // ignore
    }

    const { code, message } = extractErrorInfo(errBody);
    if (code === 'SESSION_REPLACED' || code === 'TOKEN_REUSE_DETECTED') {
      dispatchSessionKicked(code, message);
      return 'KICKED';
    }

    return 'FAILED';
  } catch {
    return 'FAILED';
  }
}

function trySilentRefresh(): Promise<RefreshOutcome> {
  if (refreshInFlight) return refreshInFlight;

  const run = async (): Promise<RefreshOutcome> => {
    if (
      typeof navigator !== 'undefined' &&
      navigator.locks &&
      typeof navigator.locks.request === 'function'
    ) {
      return navigator.locks.request('hanzi-auth-refresh', performRefreshCall);
    }
    return performRefreshCall();
  };

  refreshInFlight = run().finally(() => {
    refreshInFlight = null;
  });

  return refreshInFlight;
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const {
    auth = true,
    contentType = 'application/json',
    headers,
    _retried = false,
    ...rest
  } = options;
  const retries = 2;

  let res: Response | null = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      res = await fetch(`${BASE_URL}${path}`, {
        ...rest,
        credentials: 'include',
        cache: 'no-store',
        headers: {
          ...(contentType !== false ? { 'Content-Type': contentType } : {}),
          ...(headers as Record<string, string> | undefined),
        },
      });

      if (res.ok || (res.status >= 400 && res.status < 500)) {
        break;
      }

      if (res.status >= 500) {
        throw new Error(`Server Error: ${res.status}`);
      }
    } catch {
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 500 * Math.pow(2, attempt)));
      } else if (!res) {
        throw new ApiError('Không kết nối được máy chủ. Vui lòng thử lại.', 0);
      }
    }
  }

  if (!res) {
    throw new ApiError('Không kết nối được máy chủ. Vui lòng thử lại.', 0);
  }

  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // response không phải JSON (vd 204)
  }

  if (!res.ok) {
    const { code, message } = extractErrorInfo(body);

    if (res.status === 401 && auth) {
      // 1. Bị đá bởi thiết bị mới hoặc phát hiện copy/reuse token
      if (code === 'SESSION_REPLACED' || code === 'TOKEN_REUSE_DETECTED') {
        dispatchSessionKicked(code, message);
        throw new ApiError(message, res.status, code);
      }

      // 2. Tài khoản bị khóa bởi Admin
      if (code === 'ACCOUNT_BANNED' || message.includes('bị khóa')) {
        if (typeof window !== 'undefined') {
          window.alert(message);
          window.dispatchEvent(new Event('hanzi:unauthorized'));
        }
        throw new ApiError(message, res.status, code);
      }

      // 3. Access token 10 phút hết hạn -> thử silent refresh 1 lần rồi gọi lại API
      if (!_retried && path !== '/auth/refresh' && path !== '/auth/logout') {
        const outcome = await trySilentRefresh();
        if (outcome === 'REFRESHED') {
          return apiFetch<T>(path, { ...options, _retried: true });
        }
        if (outcome === 'FAILED' && typeof window !== 'undefined') {
          window.dispatchEvent(new Event('hanzi:unauthorized'));
        }
      } else if (typeof window !== 'undefined' && path !== '/auth/logout') {
        window.dispatchEvent(new Event('hanzi:unauthorized'));
      }
    }

    throw new ApiError(message, res.status, code);
  }

  return body as T;
}

export async function unwrap<T>(
  body: { data: T } | Promise<{ data: T }>,
): Promise<T> {
  const resolved = await body;
  return resolved.data;
}
