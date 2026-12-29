import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { ApiError, apiRequest, setAccessToken, setUnauthorizedHandler } from '../lib/api';
import type { AuthUser } from '../types/pos';

interface StoreMeta {
  storeName: string;
  currency: string;
}

interface BootstrapStatus {
  needsBootstrap: boolean;
  passcodeRequired: boolean;
}

interface AuthContextValue {
  user: AuthUser | null;
  store: StoreMeta;
  initializing: boolean;
  initError: string | null;
  bootstrapStatus: BootstrapStatus | null;
  refreshBootstrap: () => Promise<void>;
  login: (username: string, password: string) => Promise<AuthUser>;
  bootstrapAdmin: (payload: {
    username: string;
    password: string;
    fullName: string;
    bootstrapPasscode?: string;
  }) => Promise<AuthUser>;
  logout: () => Promise<void>;
  hasCapability: (capability: string) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [store, setStore] = useState<StoreMeta>({ storeName: 'Kiryana POS', currency: 'PKR' });
  const [bootstrapStatus, setBootstrapStatus] = useState<BootstrapStatus | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [initError, setInitError] = useState<string | null>(null);

  const clearSession = useCallback(() => {
    setAccessToken(null);
    setUser(null);
  }, []);

  const refreshBootstrap = useCallback(async () => {
    setInitError(null);
    try {
      const [healthRes, bootRes] = await Promise.all([
        apiRequest<{ data: { storeName: string; currency: string } }>('/health', {
          skipAuthRedirect: true,
        }).catch(() => null),
        apiRequest<{ data: BootstrapStatus }>('/auth/bootstrap-status', {
          skipAuthRedirect: true,
        }),
      ]);
      if (healthRes?.data) {
        setStore({
          storeName: healthRes.data.storeName || 'Kiryana POS',
          currency: healthRes.data.currency || 'PKR',
        });
      }
      setBootstrapStatus(bootRes.data);
    } catch (err) {
      setInitError(err instanceof ApiError ? err.message : 'Unable to check server status.');
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(clearSession);
    refreshBootstrap().finally(() => setInitializing(false));
    return () => setUnauthorizedHandler(null);
  }, [clearSession, refreshBootstrap]);

  const login = useCallback(async (username: string, password: string): Promise<AuthUser> => {
    const res = await apiRequest<{
      data: { user: AuthUser; auth: { accessToken: string } };
    }>('/auth/login', {
      method: 'POST',
      body: { username, password },
      skipAuthRedirect: true,
    });
    setAccessToken(res.data.auth.accessToken);
    setUser(res.data.user);
    setBootstrapStatus({ needsBootstrap: false, passcodeRequired: false });
    return res.data.user;
  }, []);

  const bootstrapAdmin = useCallback(
    async (payload: {
      username: string;
      password: string;
      fullName: string;
      bootstrapPasscode?: string;
    }): Promise<AuthUser> => {
      const body: Record<string, string> = {
        username: payload.username,
        password: payload.password,
        fullName: payload.fullName,
      };
      if (payload.bootstrapPasscode && payload.bootstrapPasscode.trim().length > 0) {
        body.bootstrapPasscode = payload.bootstrapPasscode.trim();
      }
      const res = await apiRequest<{
        data: { user: AuthUser; auth: { accessToken: string } };
      }>('/auth/bootstrap', {
        method: 'POST',
        body,
        skipAuthRedirect: true,
      });
      setAccessToken(res.data.auth.accessToken);
      setUser(res.data.user);
      setBootstrapStatus({ needsBootstrap: false, passcodeRequired: false });
      return res.data.user;
    },
    []
  );

  const logout = useCallback(async () => {
    try {
      await apiRequest('/auth/logout', { method: 'POST', skipAuthRedirect: true });
    } catch {
      // Clear local session even if server token already expired.
    } finally {
      clearSession();
    }
  }, [clearSession]);

  const hasCapability = useCallback(
    (capability: string) => Boolean(user?.capabilities.includes(capability)),
    [user]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        store,
        initializing,
        initError,
        bootstrapStatus,
        refreshBootstrap,
        login,
        bootstrapAdmin,
        logout,
        hasCapability,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
