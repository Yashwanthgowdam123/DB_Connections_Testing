import { sanitizeErrorMessage } from '@/lib/crypto/tokens';
import { ensureSystemProject, getApplicationSettings, type ProjectRow } from '@/lib/monitoring/engine';
import {
  sendDailySummaryEmail,
  type DailyOverallReportData,
  type DailyReportProjectSummary,
} from '@/lib/resend/daily-report-email';
import { getAppSupabaseClient } from '@/lib/supabase/server';
import type { HealthStatus } from '@/types';

const ATTENTION_STATUSES = new Set<HealthStatus>([
  'unreachable',
  'auth_failed',
  'permission_denied',
  'config_error',
  'possibly_paused',
  'unknown',
]);

export interface LatestRunSummaryInput {
  executionType: 'scheduled' | 'manual';
  status: string;
  projectsDue: number;
  projectsChecked: number;
  successfulChecks: number;
  failedChecks: number;
  durationMs: number | null;
  startedAt: string;
  message?: string;
}

export async function buildDailyOverallSummary(
  latestRunOverride?: LatestRunSummaryInput | null
): Promise<DailyOverallReportData> {
  const now = new Date();
  const settings = await getApplicationSettings();
  await ensureSystemProject();

  const supabase = getAppSupabaseClient();
  const since24h = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();

  const [
    { data: accountsRaw, error: accountsError },
    { data: projectsRaw, error: projectsError },
    { data: logs24hRaw, error: logsError },
    { data: latestSchedulerRunRaw },
  ] = await Promise.all([
    supabase.from('supabase_accounts').select('id, display_name, linked_email'),
    supabase
      .from('supabase_projects')
      .select('*')
      .order('is_system', { ascending: false })
      .order('name', { ascending: true }),
    supabase
      .from('monitoring_logs')
      .select('result_status, response_time_ms')
      .gte('started_at', since24h),
    supabase
      .from('scheduler_runs')
      .select(
        'execution_type, status, projects_due, projects_checked, successful_checks, failed_checks, duration_ms, started_at, error_summary'
      )
      .order('started_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  if (accountsError || projectsError || logsError) {
    throw new Error('Failed to load monitoring state for daily summary report.');
  }

  const accountMap = new Map<string, string>();
  for (const acc of accountsRaw ?? []) {
    accountMap.set(acc.id, `${acc.display_name} (${acc.linked_email})`);
  }

  const projects = (projectsRaw ?? []) as ProjectRow[];
  const mappedProjects: DailyReportProjectSummary[] = projects.map((proj) => ({
    id: proj.id,
    name: proj.name,
    isSystem: proj.is_system,
    accountLabel: proj.is_system
      ? 'System Self-Monitoring'
      : (proj.account_id ? accountMap.get(proj.account_id) : null) ?? 'Unassigned Account',
    monitoringTable: proj.monitoring_table,
    frequency: proj.monitoring_frequency,
    monitoringEnabled: proj.monitoring_enabled,
    healthStatus: proj.health_status,
    lastResponseTimeMs: proj.last_response_time_ms,
    lastRecordCount:
      typeof proj.last_record_count === 'number' ? proj.last_record_count : null,
    lastCheckedAt: proj.last_checked_at,
    nextExpectedAt: proj.next_expected_at,
    lastErrorMessage: proj.last_error_message,
  }));

  const enabledProjects = mappedProjects.filter((p) => p.monitoringEnabled).length;
  const disabledProjects = mappedProjects.length - enabledProjects;
  const healthyProjects = mappedProjects.filter((p) => p.healthStatus === 'healthy').length;
  const attentionList = mappedProjects.filter((p) => ATTENTION_STATUSES.has(p.healthStatus));
  const pendingProjects = mappedProjects.filter((p) => p.healthStatus === 'pending').length;

  const logs24h = logs24hRaw ?? [];
  const checksLast24h = logs24h.length;
  const passedLast24h = logs24h.filter((l) => l.result_status === 'healthy').length;
  const failedLast24h = checksLast24h - passedLast24h;
  const availabilityRate24h =
    checksLast24h > 0 ? Math.round((passedLast24h / checksLast24h) * 1000) / 10 : null;

  const latencySamples = mappedProjects
    .map((p) => p.lastResponseTimeMs)
    .filter((v): v is number => typeof v === 'number' && v >= 0);

  const averageResponseTimeMs =
    latencySamples.length > 0
      ? Math.round(latencySamples.reduce((sum, v) => sum + v, 0) / latencySamples.length)
      : null;

  const latestRun =
    latestRunOverride ??
    (latestSchedulerRunRaw
      ? {
          executionType: latestSchedulerRunRaw.execution_type as 'scheduled' | 'manual',
          status: latestSchedulerRunRaw.status as string,
          projectsDue: Number(latestSchedulerRunRaw.projects_due ?? 0),
          projectsChecked: Number(latestSchedulerRunRaw.projects_checked ?? 0),
          successfulChecks: Number(latestSchedulerRunRaw.successful_checks ?? 0),
          failedChecks: Number(latestSchedulerRunRaw.failed_checks ?? 0),
          durationMs:
            typeof latestSchedulerRunRaw.duration_ms === 'number'
              ? latestSchedulerRunRaw.duration_ms
              : null,
          startedAt: latestSchedulerRunRaw.started_at as string,
          message:
            typeof latestSchedulerRunRaw.error_summary === 'string'
              ? latestSchedulerRunRaw.error_summary
              : undefined,
        }
      : null);

  return {
    generatedAt: now.toISOString(),
    timezone: settings.timezone,
    monitoringRunTime: settings.monitoringRunTime,
    dailyReportTime: settings.dailyReportTime,
    totalProjects: mappedProjects.length,
    enabledProjects,
    disabledProjects,
    healthyProjects,
    attentionProjects: attentionList.length,
    pendingProjects,
    checksLast24h,
    passedLast24h,
    failedLast24h,
    availabilityRate24h,
    averageResponseTimeMs,
    latestRun,
    attentionList,
    projects: mappedProjects,
  };
}

export async function hasScheduledMonitorRunToday(
  timeZone: string,
  now = new Date()
): Promise<boolean> {
  const { getLocalDateKey } = await import('@/lib/monitoring/schedule');
  const todayKey = getLocalDateKey(now, timeZone);
  const lookbackIso = new Date(now.getTime() - 36 * 60 * 60 * 1000).toISOString();

  const supabase = getAppSupabaseClient();
  const { data } = await supabase
    .from('scheduler_runs')
    .select('started_at, status')
    .eq('execution_type', 'scheduled')
    .in('status', ['running', 'completed', 'partial_failure'])
    .gte('started_at', lookbackIso)
    .order('started_at', { ascending: false })
    .limit(10);

  return (data ?? []).some(
    (run) => getLocalDateKey(new Date(run.started_at as string), timeZone) === todayKey
  );
}

export async function markDailyReportSentForDate(localDateKey: string): Promise<void> {
  try {
    const supabase = getAppSupabaseClient();
    await supabase
      .from('app_settings')
      .update({ last_daily_report_date: localDateKey })
      .eq('id', 1);
  } catch {
    // Gracefully ignore if optional tracking column has not been migrated yet
  }
}

export async function claimDailyReportForDate(
  localDateKey: string
): Promise<{ claimed: boolean; previousDate: string | null }> {
  try {
    const supabase = getAppSupabaseClient();
    const { data: current, error: readErr } = await supabase
      .from('app_settings')
      .select('last_daily_report_date')
      .eq('id', 1)
      .maybeSingle();

    if (readErr) {
      return { claimed: true, previousDate: null };
    }

    const previousDate =
      typeof current?.last_daily_report_date === 'string'
        ? current.last_daily_report_date
        : null;

    if (previousDate === localDateKey) {
      return { claimed: false, previousDate };
    }

    let query = supabase
      .from('app_settings')
      .update({ last_daily_report_date: localDateKey })
      .eq('id', 1);

    query =
      previousDate === null
        ? query.is('last_daily_report_date', null)
        : query.eq('last_daily_report_date', previousDate);

    const { data: updated, error: updateErr } = await query.select('id').maybeSingle();
    if (updateErr) {
      return { claimed: true, previousDate: null };
    }

    return { claimed: Boolean(updated), previousDate };
  } catch {
    return { claimed: true, previousDate: null };
  }
}

export async function releaseDailyReportClaim(
  localDateKey: string,
  previousDate: string | null
): Promise<void> {
  try {
    const supabase = getAppSupabaseClient();
    await supabase
      .from('app_settings')
      .update({ last_daily_report_date: previousDate })
      .eq('id', 1)
      .eq('last_daily_report_date', localDateKey);
  } catch {
    // ignore cleanup error
  }
}

export async function sendDailyOverallSummaryReport(options?: {
  latestRunOverride?: LatestRunSummaryInput | null;
  degradedReason?: string | null;
  enforceDailyLock?: boolean;
}): Promise<{
  sent: boolean;
  skippedDuplicate?: boolean;
  recipient?: string;
  hasDedicatedReportSender?: boolean;
  error?: string;
}> {
  let claimedKey: string | null = null;
  let previousClaimDate: string | null = null;

  try {
    const { getLocalDateKey } = await import('@/lib/monitoring/schedule');
    let report: DailyOverallReportData;
    try {
      report = await buildDailyOverallSummary(options?.latestRunOverride);
      if (options?.degradedReason) {
        report.degradedReason = options.degradedReason;
      }
    } catch (buildErr) {
      report = {
        generatedAt: new Date().toISOString(),
        timezone: 'Asia/Kolkata',
        monitoringRunTime: '02:00',
        dailyReportTime: '08:00',
        totalProjects: 0,
        enabledProjects: 0,
        disabledProjects: 0,
        healthyProjects: 0,
        attentionProjects: 0,
        pendingProjects: 0,
        checksLast24h: 0,
        passedLast24h: 0,
        failedLast24h: 0,
        availabilityRate24h: null,
        averageResponseTimeMs: null,
        latestRun: options?.latestRunOverride ?? null,
        attentionList: [],
        projects: [],
        degradedReason:
          options?.degradedReason ?? sanitizeErrorMessage(buildErr),
      };
    }

    const reportDateKey = getLocalDateKey(new Date(report.generatedAt), report.timezone);
    if (options?.enforceDailyLock) {
      const claim = await claimDailyReportForDate(reportDateKey);
      if (!claim.claimed) {
        return {
          sent: true,
          skippedDuplicate: true,
        };
      }
      claimedKey = reportDateKey;
      previousClaimDate = claim.previousDate;
    }

    const result = await sendDailySummaryEmail(report);
    if (result.sent && !options?.enforceDailyLock) {
      await markDailyReportSentForDate(reportDateKey);
    }
    return {
      sent: result.sent,
      recipient: result.recipient,
      hasDedicatedReportSender: result.hasDedicatedReportSender,
    };
  } catch (err) {
    if (claimedKey) {
      await releaseDailyReportClaim(claimedKey, previousClaimDate);
    }
    return {
      sent: false,
      error: sanitizeErrorMessage(err),
    };
  }
}
