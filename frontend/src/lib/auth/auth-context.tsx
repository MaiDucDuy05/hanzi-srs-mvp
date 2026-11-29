'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { authApi } from '@/lib/api/endpoints';
import type { User, AuthResponse } from '@/lib/api/types';

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<User>;
  requestRegisterOtp: (
    email: string,
    password: string,
    fullName: string,
  ) => Promise<void>;
  verifyRegisterOtp: (email: string, otp: string) => Promise<User>;
  resetPassword: (
    email: string,
    otp: string,
    newPassword: string,
  ) => Promise<User>;
  logout: () => Promise<void>;
  refresh: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * Provider toàn cục cho Auth (HttpOnly cookies `access_token` + `refresh_token`):
 * - Hỗ trợ Silent Refresh tự động ở `apiFetch`.
 * - Xử lý sự kiện `hanzi:session-kicked` khi tài khoản đăng nhập ở thiết bị khác:
 *   xóa state local, dọn cookie trình duyệt cũ và điều hướng sang `/login?reason=...`.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const kickNavigatingRef = useRef(false);

  const handleAuthSuccess = useCallback((res: AuthResponse) => {
    kickNavigatingRef.current = false;
    setUser(res.user);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    authApi
      .me()
      .then((res) => {
        if (!cancelled) handleAuthSuccess(res);
      })
      .catch(() => {
        if (!cancelled) setUser(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tick, handleAuthSuccess]);

  useEffect(() => {
    const onUnauthorized = () => {
      setUser((prev) => {
        if (prev) {
          authApi.logout().catch(() => {});
        }
        return null;
      });
    };

    const onSessionKicked = (event: Event) => {
      if (kickNavigatingRef.current) return;
      kickNavigatingRef.current = true;
      setUser(null);

      const detail = (event as CustomEvent<{ code?: string }>).detail;
      const reason =
        detail?.code === 'TOKEN_REUSE_DETECTED'
          ? 'token_reuse'
          : 'session_replaced';

      // Xóa cookie HttpOnly trên trình duyệt này (server sẽ KHÔNG xóa sid của thiết bị mới)
      authApi
        .logout()
        .catch(() => {})
        .finally(() => {
          if (
            typeof window !== 'undefined' &&
            !window.location.pathname.includes('/login')
          ) {
            window.location.assign(`/login?reason=${reason}`);
          }
        });
    };

    window.addEventListener('hanzi:unauthorized', onUnauthorized);
    window.addEventListener('hanzi:session-kicked', onSessionKicked);
    return () => {
      window.removeEventListener('hanzi:unauthorized', onUnauthorized);
      window.removeEventListener('hanzi:session-kicked', onSessionKicked);
    };
  }, []);

  const login = useCallback(
    async (email: string, password: string) => {
      const res = await authApi.login({ email, password });
      handleAuthSuccess(res);
      return res.user;
    },
    [handleAuthSuccess],
  );

  const requestRegisterOtp = useCallback(
    async (email: string, password: string, fullName: string) => {
      await authApi.requestRegisterOtp({ email, password, fullName });
    },
    [],
  );

  const verifyRegisterOtp = useCallback(
    async (email: string, otp: string) => {
      const res = await authApi.verifyRegisterOtp({ email, otp });
      handleAuthSuccess(res);
      return res.user;
    },
    [handleAuthSuccess],
  );

  const resetPassword = useCallback(
    async (email: string, otp: string, newPassword: string) => {
      const res = await authApi.resetPassword({ email, otp, newPassword });
      handleAuthSuccess(res);
      return res.user;
    },
    [handleAuthSuccess],
  );

  const logout = useCallback(async () => {
    await authApi.logout().catch(() => undefined);
    setUser(null);
  }, []);

  const refresh = useCallback(() => setTick((t) => t + 1), []);

  const value = useMemo(
    () => ({
      user,
      loading,
      login,
      requestRegisterOtp,
      verifyRegisterOtp,
      resetPassword,
      logout,
      refresh,
    }),
    [
      user,
      loading,
      login,
      requestRegisterOtp,
      verifyRegisterOtp,
      resetPassword,
      logout,
      refresh,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
