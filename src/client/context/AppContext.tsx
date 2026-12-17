import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';
import {
  DEFAULT_SYSTEM_SETTINGS,
  type AuthUser,
  type PublicAppMeta,
  type PublicOidcStatus,
  type SystemSettingsShape,
} from '@shared/types';

export interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'info';
  message: string;
}

interface AppContextValue {
  user: AuthUser | null;
  settings: SystemSettingsShape;
  oidc: PublicOidcStatus;
  devAuthEnabled: boolean;
  loading: boolean;
  refreshMeta: () => Promise<void>;
  passwordLogin: (username: string, password: string) => Promise<AuthUser>;
  logout: () => Promise<void>;
  devLogin: (preset: 'admin' | 'member_alice' | 'member_bob') => Promise<void>;
  notify: (message: string, type?: ToastItem['type']) => void;
  toasts: ToastItem[];
  dismissToast: (id: string) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [settings, setSettings] = useState<SystemSettingsShape>(DEFAULT_SYSTEM_SETTINGS);
  const [oidc, setOidc] = useState<PublicOidcStatus>({
    enabled: false,
    buttonText: '使用 Keycloak 统一身份认证 (SSO) 登录',
  });
  const [devAuthEnabled, setDevAuthEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback(
    (message: string, type: ToastItem['type'] = 'success') => {
      const id = crypto.randomUUID();
      setToasts((prev) => [...prev, { id, type, message }]);
      setTimeout(() => {
        dismissToast(id);
      }, 4000);
    },
    [dismissToast]
  );

  const refreshMeta = useCallback(async () => {
    try {
      const data = await apiFetch<PublicAppMeta>('/api/auth/meta');
      setUser(data.user);
      setSettings(data.settings);
      setOidc(data.oidc);
      setDevAuthEnabled(data.devAuthEnabled);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshMeta();
  }, [refreshMeta]);

  const passwordLogin = useCallback(
    async (username: string, password: string): Promise<AuthUser> => {
      const res = await apiFetch<{ user: AuthUser }>('/api/auth/password-login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      await refreshMeta();
      if (res.user.mustChangeCredentials) {
        notify('首次登录，请先修改默认账号名与登录密码', 'info');
      } else {
        notify(`欢迎回来，${res.user.displayName}`);
      }
      return res.user;
    },
    [notify, refreshMeta]
  );

  const logout = useCallback(async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' });
    setUser(null);
    notify('已安全退出登录', 'info');
  }, [notify]);

  const devLogin = useCallback(
    async (preset: 'admin' | 'member_alice' | 'member_bob') => {
      await apiFetch('/api/auth/dev-login', {
        method: 'POST',
        body: JSON.stringify({ preset }),
      });
      await refreshMeta();
      notify('已切换本地测试身份', 'success');
    },
    [notify, refreshMeta]
  );

  return (
    <AppContext.Provider
      value={{
        user,
        settings,
        oidc,
        devAuthEnabled,
        loading,
        refreshMeta,
        passwordLogin,
        logout,
        devLogin,
        notify,
        toasts,
        dismissToast,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
