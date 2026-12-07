import type { MonitoringFrequency } from '@/types';

export const DEFAULT_MONITORING_RUN_TIME = '02:00';
export const DEFAULT_DAILY_REPORT_TIME = '08:00';
export const DEFAULT_SCHEDULE_TIMEZONE = 'Asia/Kolkata';

const EARLY_PROJECT_CHECK_GRACE_MS = 30 * 60 * 1000;
const EARLY_WINDOW_TRIGGER_GRACE_MS = 5 * 60 * 1000;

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

export function parseTimeHHMM(
  value: string | null | undefined,
  fallback = DEFAULT_MONITORING_RUN_TIME
): { hour: number; minute: number } {
  const candidate = (value ?? '').trim();
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(candidate);
  if (match) {
    return {
      hour: Number.parseInt(match[1], 10),
      minute: Number.parseInt(match[2], 10),
    };
  }
  const fbMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(fallback);
  if (fbMatch) {
    return {
      hour: Number.parseInt(fbMatch[1], 10),
      minute: Number.parseInt(fbMatch[2], 10),
    };
  }
  return { hour: 2, minute: 0 };
}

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

export function getLocalDateKey(date: Date, timeZone = DEFAULT_SCHEDULE_TIMEZONE): string {
  const parts = getZonedParts(date, timeZone);
  const mm = String(parts.month).padStart(2, '0');
  const dd = String(parts.day).padStart(2, '0');
  return `${parts.year}-${mm}-${dd}`;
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
  timeZone = DEFAULT_SCHEDULE_TIMEZONE,
  runTimeHHMM = DEFAULT_MONITORING_RUN_TIME
): Date {
  const local = getZonedParts(fromDate, timeZone);
  const { hour, minute } = parseTimeHHMM(runTimeHHMM, DEFAULT_MONITORING_RUN_TIME);

  if (frequency === 'daily') {
    const nextDay = addLocalCalendarDays(local.year, local.month, local.day, 1);
    return makeDateInTimeZone(nextDay.year, nextDay.month, nextDay.day, hour, minute, timeZone);
  }

  if (frequency === 'every_two_days') {
    const nextDay = addLocalCalendarDays(local.year, local.month, local.day, 2);
    return makeDateInTimeZone(nextDay.year, nextDay.month, nextDay.day, hour, minute, timeZone);
  }

  // twice_weekly: Monday (1) and Thursday (4) at configured timeZone + runTime
  for (let offset = 1; offset <= 7; offset++) {
    const candidate = addLocalCalendarDays(local.year, local.month, local.day, offset);
    if (candidate.weekday === 1 || candidate.weekday === 4) {
      return makeDateInTimeZone(
        candidate.year,
        candidate.month,
        candidate.day,
        hour,
        minute,
        timeZone
      );
    }
  }

  const fallback = addLocalCalendarDays(local.year, local.month, local.day, 3);
  return makeDateInTimeZone(fallback.year, fallback.month, fallback.day, hour, minute, timeZone);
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

  return nextExpectedMs <= now.getTime() + EARLY_PROJECT_CHECK_GRACE_MS;
}

export function getNextOccurrenceAtTime(
  now: Date,
  timeZone = DEFAULT_SCHEDULE_TIMEZONE,
  timeHHMM = DEFAULT_MONITORING_RUN_TIME
): Date {
  const local = getZonedParts(now, timeZone);
  const { hour, minute } = parseTimeHHMM(timeHHMM, DEFAULT_MONITORING_RUN_TIME);
  const todayTarget = makeDateInTimeZone(
    local.year,
    local.month,
    local.day,
    hour,
    minute,
    timeZone
  );

  if (todayTarget.getTime() > now.getTime()) {
    return todayTarget;
  }

  const tomorrow = addLocalCalendarDays(local.year, local.month, local.day, 1);
  return makeDateInTimeZone(tomorrow.year, tomorrow.month, tomorrow.day, hour, minute, timeZone);
}

export function getNextDispatcherRun(
  now = new Date(),
  timeZone = DEFAULT_SCHEDULE_TIMEZONE,
  runTimeHHMM = DEFAULT_MONITORING_RUN_TIME
): Date {
  return getNextOccurrenceAtTime(now, timeZone, runTimeHHMM);
}

export function getNextDailyReportRun(
  now = new Date(),
  timeZone = DEFAULT_SCHEDULE_TIMEZONE,
  reportTimeHHMM = DEFAULT_DAILY_REPORT_TIME
): Date {
  return getNextOccurrenceAtTime(now, timeZone, reportTimeHHMM);
}

export function isDailyScheduleDue(params: {
  now: Date;
  timeZone: string;
  targetTimeHHMM: string;
  alreadyRanToday: boolean;
}): boolean {
  if (params.alreadyRanToday) {
    return false;
  }
  const local = getZonedParts(params.now, params.timeZone);
  const { hour, minute } = parseTimeHHMM(params.targetTimeHHMM);
  const todayTarget = makeDateInTimeZone(
    local.year,
    local.month,
    local.day,
    hour,
    minute,
    params.timeZone
  );
  return params.now.getTime() >= todayTarget.getTime() - EARLY_WINDOW_TRIGGER_GRACE_MS;
}
