import type { MonitoringFrequency } from '@/types';

const DISPATCH_HOUR_LOCAL = 8;
const DISPATCH_MINUTE_LOCAL = 17;
const EARLY_GRACE_MS = 30 * 60 * 1000;

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number; // 0 = Sunday ... 6 = Saturday
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function getZonedParts(date: Date, timeZone: string): ZonedParts {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    weekday: 'short',
  });

  const parts = formatter.formatToParts(date);
  const lookup = (type: string) => parts.find((p) => p.type === type)?.value ?? '';

  return {
    year: Number.parseInt(lookup('year'), 10),
    month: Number.parseInt(lookup('month'), 10),
    day: Number.parseInt(lookup('day'), 10),
    hour: Number.parseInt(lookup('hour'), 10) % 24,
    minute: Number.parseInt(lookup('minute'), 10),
    weekday: WEEKDAY_MAP[lookup('weekday')] ?? 0,
  };
}

function getTimeZoneOffsetMs(date: Date, timeZone: string): number {
  const utcDate = new Date(date.toLocaleString('en-US', { timeZone: 'UTC' }));
  const tzDate = new Date(date.toLocaleString('en-US', { timeZone }));
  return tzDate.getTime() - utcDate.getTime();
}

export function makeDateInTimeZone(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string
): Date {
  const approxUtc = new Date(Date.UTC(year, month - 1, day, hour, minute, 0, 0));
  const offset = getTimeZoneOffsetMs(approxUtc, timeZone);
  return new Date(approxUtc.getTime() - offset);
}

function addLocalCalendarDays(
  year: number,
  month: number,
  day: number,
  daysToAdd: number
): { year: number; month: number; day: number; weekday: number } {
  const d = new Date(Date.UTC(year, month - 1, day + daysToAdd));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    weekday: d.getUTCDay(),
  };
}

export function calculateNextExpectedCheck(
  frequency: MonitoringFrequency,
  fromDate: Date,
  timeZone = 'Asia/Kolkata'
): Date {
  const local = getZonedParts(fromDate, timeZone);

  if (frequency === 'daily') {
    const nextDay = addLocalCalendarDays(local.year, local.month, local.day, 1);
    return makeDateInTimeZone(
      nextDay.year,
      nextDay.month,
      nextDay.day,
      DISPATCH_HOUR_LOCAL,
      DISPATCH_MINUTE_LOCAL,
      timeZone
    );
  }

  if (frequency === 'every_two_days') {
    const nextDay = addLocalCalendarDays(local.year, local.month, local.day, 2);
    return makeDateInTimeZone(
      nextDay.year,
      nextDay.month,
      nextDay.day,
      DISPATCH_HOUR_LOCAL,
      DISPATCH_MINUTE_LOCAL,
      timeZone
    );
  }

  // twice_weekly: Monday (1) and Thursday (4)
  for (let offset = 1; offset <= 7; offset++) {
    const candidate = addLocalCalendarDays(local.year, local.month, local.day, offset);
    if (candidate.weekday === 1 || candidate.weekday === 4) {
      return makeDateInTimeZone(
        candidate.year,
        candidate.month,
        candidate.day,
        DISPATCH_HOUR_LOCAL,
        DISPATCH_MINUTE_LOCAL,
        timeZone
      );
    }
  }

  const fallback = addLocalCalendarDays(local.year, local.month, local.day, 3);
  return makeDateInTimeZone(
    fallback.year,
    fallback.month,
    fallback.day,
    DISPATCH_HOUR_LOCAL,
    DISPATCH_MINUTE_LOCAL,
    timeZone
  );
}

export function isProjectDueForCheck(
  project: {
    monitoring_enabled: boolean;
    last_checked_at: string | null;
    next_expected_at: string | null;
  },
  now: Date
): boolean {
  if (!project.monitoring_enabled) {
    return false;
  }

  if (!project.last_checked_at || !project.next_expected_at) {
    return true;
  }

  const nextExpectedMs = new Date(project.next_expected_at).getTime();
  if (Number.isNaN(nextExpectedMs)) {
    return true;
  }

  return nextExpectedMs <= now.getTime() + EARLY_GRACE_MS;
}

export function getNextDispatcherRun(now = new Date(), timeZone = 'Asia/Kolkata'): Date {
  const local = getZonedParts(now, timeZone);
  const todayTarget = makeDateInTimeZone(
    local.year,
    local.month,
    local.day,
    DISPATCH_HOUR_LOCAL,
    DISPATCH_MINUTE_LOCAL,
    timeZone
  );

  if (todayTarget.getTime() > now.getTime()) {
    return todayTarget;
  }

  const tomorrow = addLocalCalendarDays(local.year, local.month, local.day, 1);
  return makeDateInTimeZone(
    tomorrow.year,
    tomorrow.month,
    tomorrow.day,
    DISPATCH_HOUR_LOCAL,
    DISPATCH_MINUTE_LOCAL,
    timeZone
  );
}
