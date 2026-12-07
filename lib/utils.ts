import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { HealthStatus, MonitoringFrequency } from '@/types';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatTimestamp(
  iso: string | null | undefined,
  timeZone = 'Asia/Kolkata'
): string {
  if (!iso) return 'Never';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Invalid date';

  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone,
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(date);
  } catch {
    return date.toISOString();
  }
}

export function formatDurationMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '—';
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function formatFrequencyLabel(freq: MonitoringFrequency): string {
  switch (freq) {
    case 'twice_weekly':
      return 'Twice a week (Mon & Thu)';
    case 'every_two_days':
      return 'Every two days';
    case 'daily':
      return 'Daily';
  }
}

export function formatStatusLabel(status: HealthStatus): string {
  switch (status) {
    case 'healthy':
      return 'Healthy';
    case 'unreachable':
      return 'Unreachable';
    case 'auth_failed':
      return 'Authentication Failed';
    case 'permission_denied':
      return 'Permission Denied';
    case 'config_error':
      return 'Configuration Error';
    case 'possibly_paused':
      return 'Possibly Paused';
    case 'unknown':
      return 'Unknown';
    case 'disabled':
      return 'Disabled';
    case 'pending':
      return 'Pending';
  }
}
