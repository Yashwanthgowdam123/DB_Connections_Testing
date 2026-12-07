import * as React from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  HelpCircle,
  KeyRound,
  PauseCircle,
  ShieldAlert,
  WifiOff,
} from 'lucide-react';
import { cn, formatStatusLabel } from '@/lib/utils';
import type { HealthStatus } from '@/types';

const STATUS_META: Record<
  HealthStatus,
  { icon: React.ComponentType<{ className?: string }>; textClass: string }
> = {
  healthy: {
    icon: CheckCircle2,
    textClass: 'text-emerald-700 dark:text-emerald-400',
  },
  unreachable: {
    icon: WifiOff,
    textClass: 'text-red-700 dark:text-red-400',
  },
  auth_failed: {
    icon: KeyRound,
    textClass: 'text-red-700 dark:text-red-400',
  },
  permission_denied: {
    icon: ShieldAlert,
    textClass: 'text-amber-700 dark:text-amber-400',
  },
  config_error: {
    icon: AlertTriangle,
    textClass: 'text-amber-700 dark:text-amber-400',
  },
  possibly_paused: {
    icon: PauseCircle,
    textClass: 'text-amber-700 dark:text-amber-400',
  },
  unknown: {
    icon: HelpCircle,
    textClass: 'text-slate-600 dark:text-slate-400',
  },
  disabled: {
    icon: Ban,
    textClass: 'text-slate-500 dark:text-slate-400',
  },
  pending: {
    icon: Clock,
    textClass: 'text-slate-600 dark:text-slate-400',
  },
};

export function StatusIndicator({
  status,
  className,
}: {
  status: HealthStatus;
  className?: string;
}) {
  const meta = STATUS_META[status] ?? STATUS_META.unknown;
  const Icon = meta.icon;

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap shrink-0',
        meta.textClass,
        className
      )}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{formatStatusLabel(status)}</span>
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        'animate-pulse rounded-md bg-slate-200/80 dark:bg-slate-800/80',
        className
      )}
    />
  );
}
