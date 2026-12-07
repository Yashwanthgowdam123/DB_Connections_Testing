'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Activity,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Database,
  FolderKanban,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Settings,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useApp } from '@/components/providers';
import { Button } from '@/components/ui/button';
import { cn, formatTimestamp } from '@/lib/utils';

const NAV_ITEMS = [
  { href: '/dashboard', label: 'Overview', icon: LayoutDashboard },
  { href: '/accounts', label: 'Supabase Accounts', icon: Users },
  { href: '/projects', label: 'Projects', icon: FolderKanban },
  { href: '/history', label: 'Execution History', icon: History },
  { href: '/scheduler', label: 'Scheduler', icon: CalendarClock },
  { href: '/settings', label: 'Settings', icon: Settings },
] as const;

export function AppShell({
  title,
  lastExecutionAt,
  timezone = 'Asia/Kolkata',
  headerAction,
  children,
}: {
  title: string;
  lastExecutionAt?: string | null;
  timezone?: string;
  headerAction?: React.ReactNode;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { session, apiFetch, theme, toggleTheme, setCsrfTokenInMemory, refreshSession } = useApp();

  const [collapsed, setCollapsed] = React.useState(false);
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [loggingOut, setLoggingOut] = React.useState(false);

  React.useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
      setCsrfTokenInMemory(null);
      await refreshSession();
      router.replace('/login');
    } catch {
      toast.error('Failed to sign out cleanly.');
    } finally {
      setLoggingOut(false);
    }
  };

  const navContent = (isMobile: boolean) => (
    <div className="flex h-full flex-col overflow-y-auto">
      <div
        className={cn(
          'flex min-h-16 h-16 items-center border-b border-slate-200 dark:border-slate-800 px-4 shrink-0',
          collapsed && !isMobile ? 'justify-center' : 'justify-between'
        )}
      >
        <Link
          href="/dashboard"
          className="flex items-center gap-2.5 text-slate-900 dark:text-slate-100 font-semibold tracking-tight whitespace-nowrap shrink-0"
          onClick={() => setMobileOpen(false)}
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shrink-0">
            <Database className="h-4 w-4" aria-hidden="true" />
          </span>
          {(!collapsed || isMobile) && (
            <span className="text-sm font-semibold">Supabase Monitor</span>
          )}
        </Link>

        {isMobile ? (
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation menu"
            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setCollapsed((prev) => !prev)}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="hidden lg:inline-flex rounded-md p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            {collapsed ? (
              <ChevronRight className="h-4 w-4" />
            ) : (
              <ChevronLeft className="h-4 w-4" />
            )}
          </button>
        )}
      </div>

      <nav className="flex-1 space-y-1 px-3 py-4" aria-label="Primary navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);

          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              title={collapsed && !isMobile ? item.label : undefined}
              className={cn(
                'flex items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0',
                active
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/80 hover:text-slate-900 dark:hover:text-slate-100',
                collapsed && !isMobile && 'justify-center px-2'
              )}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              {(!collapsed || isMobile) && <span>{item.label}</span>}
            </Link>
          );
        })}
      </nav>

      <div className="border-t border-slate-200 dark:border-slate-800 p-3 shrink-0">
        <div
          className={cn(
            'flex items-center gap-2.5 rounded-md px-2.5 py-2 text-xs text-slate-500 dark:text-slate-400',
            collapsed && !isMobile && 'justify-center px-0'
          )}
        >
          <Activity className="h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400" aria-hidden="true" />
          {(!collapsed || isMobile) && (
            <span className="truncate">Read-only probe engine</span>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-dvh flex bg-[var(--background)] text-[var(--foreground)]">
      {/* Desktop Sidebar */}
      <aside
        className={cn(
          'hidden lg:flex flex-col shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 transition-[width] duration-150 sticky top-0 h-dvh',
          collapsed ? 'w-[68px]' : 'w-[248px]'
        )}
      >
        {navContent(false)}
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex bg-slate-950/60"
          onClick={() => setMobileOpen(false)}
        >
          <aside
            className="w-72 max-w-[85vw] h-dvh bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800"
            onClick={(e) => e.stopPropagation()}
          >
            {navContent(true)}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm px-3.5 sm:px-6 py-2.5 sm:py-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-4 max-w-[1680px] mx-auto">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                aria-label="Open navigation menu"
                className="lg:hidden rounded-md p-2 -ml-1 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
              >
                <Menu className="h-5 w-5" />
              </button>
              <div className="min-w-0">
                <h1 className="text-base sm:text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100 truncate">
                  {title}
                </h1>
                {lastExecutionAt !== undefined && (
                  <p className="hidden sm:block text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
                    Last monitoring execution: {formatTimestamp(lastExecutionAt, timezone)}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
              {headerAction && (
                <div className="hidden md:flex items-center gap-2">{headerAction}</div>
              )}

              <div className="hidden xl:flex items-center gap-2 px-3 py-1.5 border border-slate-200 dark:border-slate-800 rounded-md bg-slate-50 dark:bg-slate-950 text-xs text-slate-600 dark:text-slate-300 max-w-[220px]">
                <span className="h-5 w-5 rounded bg-slate-900 dark:bg-slate-200 text-white dark:text-slate-900 flex items-center justify-center text-[11px] font-semibold shrink-0">
                  {(session?.adminEmail?.[0] ?? 'A').toUpperCase()}
                </span>
                <span className="truncate">{session?.adminEmail ?? 'Administrator'}</span>
              </div>

              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={toggleTheme}
                aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
                title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              >
                {theme === 'dark' ? (
                  <Sun className="h-4 w-4" />
                ) : (
                  <Moon className="h-4 w-4" />
                )}
              </Button>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleLogout}
                disabled={loggingOut}
                aria-label="Logout"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">{loggingOut ? 'Signing out...' : 'Logout'}</span>
              </Button>
            </div>

            {headerAction && (
              <div className="w-full md:hidden flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100 dark:border-slate-800/80">
                {headerAction}
              </div>
            )}
          </div>
        </header>

        <main className="flex-1 p-3.5 sm:p-6 lg:p-8 max-w-[1680px] w-full mx-auto min-w-0">
          {children}
        </main>
      </div>
    </div>
  );
}
