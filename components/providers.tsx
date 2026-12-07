'use client';

import * as React from 'react';
import { Toaster } from 'sonner';
import type { SessionInfoDTO, ThemePreference } from '@/types';

interface AppContextValue {
  session: SessionInfoDTO | null;
  loadingSession: boolean;
  refreshSession: () => Promise<SessionInfoDTO | null>;
  setCsrfTokenInMemory: (token: string | null) => void;
  apiFetch: (input: string, init?: RequestInit) => Promise<Response>;
  theme: 'light' | 'dark';
  themePreference: ThemePreference;
  setThemePreference: (pref: ThemePreference) => void;
  toggleTheme: () => void;
}

const AppContext = React.createContext<AppContextValue | null>(null);

export function AppProviders({ children }: { children: React.ReactNode }) {
  const [session, setSession] = React.useState<SessionInfoDTO | null>(null);
  const [loadingSession, setLoadingSession] = React.useState(true);
  const csrfRef = React.useRef<string | null>(null);

  const [themePreference, setThemePrefState] = React.useState<ThemePreference>('light');
  const [resolvedTheme, setResolvedTheme] = React.useState<'light' | 'dark'>('light');

  const applyResolvedTheme = React.useCallback((pref: ThemePreference) => {
    let next: 'light' | 'dark' = 'light';
    if (pref === 'dark') {
      next = 'dark';
    } else if (pref === 'system' && typeof window !== 'undefined') {
      next = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    setResolvedTheme(next);
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('dark', next === 'dark');
    }
  }, []);

  React.useEffect(() => {
    const saved =
      typeof window !== 'undefined'
        ? (window.localStorage.getItem('shm_theme') as ThemePreference | null)
        : null;
    const initial: ThemePreference =
      saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'light';
    setThemePrefState(initial);
    applyResolvedTheme(initial);
  }, [applyResolvedTheme]);

  const setThemePreference = React.useCallback(
    (pref: ThemePreference) => {
      setThemePrefState(pref);
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('shm_theme', pref);
      }
      applyResolvedTheme(pref);
    },
    [applyResolvedTheme]
  );

  const toggleTheme = React.useCallback(() => {
    const next: ThemePreference = resolvedTheme === 'dark' ? 'light' : 'dark';
    setThemePreference(next);
  }, [resolvedTheme, setThemePreference]);

  const setCsrfTokenInMemory = React.useCallback((token: string | null) => {
    csrfRef.current = token;
  }, []);

  const refreshSession = React.useCallback(async () => {
    try {
      const res = await fetch('/api/auth/session', { cache: 'no-store' });
      const data = (await res.json()) as SessionInfoDTO;
      setSession(data);
      if (data.csrfToken) {
        csrfRef.current = data.csrfToken;
      }
      return data;
    } catch {
      return null;
    } finally {
      setLoadingSession(false);
    }
  }, []);

  React.useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  const apiFetch = React.useCallback(
    async (input: string, init: RequestInit = {}) => {
      const method = (init.method ?? 'GET').toUpperCase();
      const headers = new Headers(init.headers);

      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
        let token = csrfRef.current;
        if (!token) {
          const fresh = await refreshSession();
          token = fresh?.csrfToken ?? null;
        }
        if (token) {
          headers.set('X-CSRF-Token', token);
        }
        if (!headers.has('Content-Type') && typeof init.body === 'string') {
          headers.set('Content-Type', 'application/json');
        }
      }

      return fetch(input, {
        ...init,
        headers,
        cache: 'no-store',
      });
    },
    [refreshSession]
  );

  return (
    <AppContext.Provider
      value={{
        session,
        loadingSession,
        refreshSession,
        setCsrfTokenInMemory,
        apiFetch,
        theme: resolvedTheme,
        themePreference,
        setThemePreference,
        toggleTheme,
      }}
    >
      {children}
      <Toaster
        theme={resolvedTheme}
        position="top-right"
        richColors
        closeButton
      />
    </AppContext.Provider>
  );
}

export function useApp(): AppContextValue {
  const ctx = React.useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp must be used within AppProviders.');
  }
  return ctx;
}
