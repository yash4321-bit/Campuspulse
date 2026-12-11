import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { User } from './types.ts';

// Keep auth token strictly in JS memory (never localStorage/sessionStorage)
let inMemoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  headers.set('X-Requested-With', 'CampusPulse');
  if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'same-origin',
  });
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data as T;
  }
  if (!res.ok) {
    throw new Error(`Request failed (${res.status})`);
  }
  return (await res.text()) as unknown as T;
}

export async function downloadProtectedFile(url: string, filename: string): Promise<void> {
  const headers = new Headers();
  headers.set('X-Requested-With', 'CampusPulse');
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  const res = await fetch(url, { headers, credentials: 'same-origin' });
  if (!res.ok) {
    throw new Error('Failed to export report.');
  }
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objectUrl);
}

export async function fetchProtectedObjectUrl(url: string): Promise<string> {
  const headers = new Headers();
  headers.set('X-Requested-With', 'CampusPulse');
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  const res = await fetch(url, { headers, credentials: 'same-origin' });
  if (!res.ok) {
    throw new Error('Unable to load protected attachment.');
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

// ── Toast Context ───────────────────────────────────────────────────────
export interface ToastItem {
  id: number;
  type: 'success' | 'error' | 'info';
  message: string;
}

interface ToastContextValue {
  pushToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

const ToastContext = createContext<ToastContextValue>({ pushToast: () => {} });

export function useToast() {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const pushToast = useCallback((message: string, type: 'success' | 'error' | 'info' = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  return React.createElement(
    ToastContext.Provider,
    { value: { pushToast } },
    children,
    React.createElement(
      'div',
      {
        className: 'fixed top-20 right-4 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none',
        'aria-live': 'polite',
      },
      toasts.map((t) =>
        React.createElement(
          'div',
          {
            key: t.id,
            className: `pointer-events-auto rounded-lg border px-4 py-3 text-sm font-medium shadow-lg transition-all ${
              t.type === 'success'
                ? 'bg-emerald-950/95 border-emerald-700 text-emerald-50'
                : t.type === 'error'
                  ? 'bg-rose-950/95 border-rose-700 text-rose-50'
                  : 'bg-slate-900/95 border-slate-700 text-slate-50'
            }`,
          },
          React.createElement(
            'div',
            { className: 'flex items-start justify-between gap-3' },
            React.createElement('span', null, t.message),
            React.createElement(
              'button',
              {
                type: 'button',
                onClick: () => setToasts((prev) => prev.filter((x) => x.id !== t.id)),
                className: 'text-xs opacity-70 hover:opacity-100',
              },
              'Close'
            )
          )
        )
      )
    )
  );
}

// ── Auth Context ────────────────────────────────────────────────────────
interface AuthContextValue {
  user: User | null;
  unreadNotifications: number;
  setSession: (token: string, user: User) => void;
  refreshUser: () => Promise<void>;
  refreshNotifications: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  unreadNotifications: 0,
  setSession: () => {},
  refreshUser: async () => {},
  refreshNotifications: async () => {},
  logout: async () => {},
});

export function useAuth() {
  return useContext(AuthContext);
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [unreadNotifications, setUnreadNotifications] = useState(0);

  const refreshNotifications = useCallback(async () => {
    try {
      const data = await apiFetch<{ unreadCount: number }>('/api/notifications');
      setUnreadNotifications(data.unreadCount || 0);
    } catch {
      // ignore if unauthenticated
    }
  }, []);

  const setSession = useCallback(
    (token: string, nextUser: User) => {
      setAuthToken(token);
      setUser(nextUser);
      void refreshNotifications();
    },
    [refreshNotifications]
  );

  const refreshUser = useCallback(async () => {
    try {
      const data = await apiFetch<{ authenticated: boolean; user: User | null }>('/api/auth/session');
      if (data.authenticated && data.user) {
        setUser(data.user);
        await refreshNotifications();
      } else {
        setAuthToken(null);
        setUser(null);
        setUnreadNotifications(0);
      }
    } catch {
      // ignore transient error
    }
  }, [refreshNotifications]);

  const logout = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    } finally {
      try {
        (
          window as unknown as {
            google?: { accounts?: { id?: { disableAutoSelect?: () => void } } };
          }
        ).google?.accounts?.id?.disableAutoSelect?.();
      } catch {
        // ignore
      }
      setAuthToken(null);
      setUser(null);
      setUnreadNotifications(0);
    }
  }, []);

  // Restore active session on initial load via HttpOnly session cookie
  useEffect(() => {
    void refreshUser();
  }, [refreshUser]);

  useEffect(() => {
    if (user) {
      void refreshNotifications();
    } else {
      setUnreadNotifications(0);
    }
  }, [user, refreshNotifications]);

  return React.createElement(
    AuthContext.Provider,
    { value: { user, unreadNotifications, setSession, refreshUser, refreshNotifications, logout } },
    children
  );
}
