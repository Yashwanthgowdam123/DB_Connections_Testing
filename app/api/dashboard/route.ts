import { NextRequest, NextResponse } from 'next/server';
import { requireApiSession } from '@/lib/auth/session';
import {
  ensureSystemProject,
  getApplicationSettings,
  type ProjectRow,
} from '@/lib/monitoring/engine';
import { getNextDispatcherRun } from '@/lib/monitoring/schedule';
import { getAppSupabaseClient } from '@/lib/supabase/server';
import { mapProjectToDTO } from '@/app/api/projects/route';
import type { DashboardSummaryDTO, ExecutionType, HealthStatus, MonitoringLogDTO } from '@/types';

export async function GET(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (!auth.ok) return auth.response;

  try {
    await ensureSystemProject();
    const settings = await getApplicationSettings();
    const supabase = getAppSupabaseClient();
    const now = new Date();
    const fourteenDaysAgo = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000).toISOString();

    const [
      { data: accounts },
      { data: projects },
      { data: recentLogs },
      { data: trendLogs },
      { data: latestRuns },
    ] = await Promise.all([
      supabase.from('supabase_accounts').select('id, linked_email, display_name'),
      supabase
        .from('supabase_projects')
        .select('*')
        .order('is_system', { ascending: false })
        .order('created_at', { ascending: true }),
      supabase
        .from('monitoring_logs')
        .select('*')
        .order('started_at', { ascending: false })
        .limit(10),
      supabase
        .from('monitoring_logs')
        .select('started_at, result_status, response_time_ms')
        .gte('started_at', fourteenDaysAgo)
        .order('started_at', { ascending: true }),
      supabase
        .from('scheduler_runs')
        .select('*')
        .order('started_at', { ascending: false })
        .limit(10),
    ]);

    const accountMap = new Map<string, { linkedEmail: string; displayName: string }>();
    for (const acc of accounts ?? []) {
      accountMap.set(acc.id, {
        linkedEmail: acc.linked_email,
        displayName: acc.display_name,
      });
    }

    const projectRows = (projects ?? []) as ProjectRow[];
    const projectDTOs = projectRows.map((p) => mapProjectToDTO(p, accountMap));
    const projectLookup = new Map(projectDTOs.map((p) => [p.id, p]));

    const healthyProjects = projectDTOs.filter(
      (p) => p.monitoringEnabled && p.healthStatus === 'healthy'
    ).length;
    const unreachableProjects = projectDTOs.filter(
      (p) => p.monitoringEnabled && (p.healthStatus === 'unreachable' || p.healthStatus === 'possibly_paused')
    ).length;
    const authFailedProjects = projectDTOs.filter(
      (p) => p.monitoringEnabled && p.healthStatus === 'auth_failed'
    ).length;
    const disabledProjects = projectDTOs.filter((p) => !p.monitoringEnabled).length;
    const attentionProjects = projectDTOs.filter(
      (p) => p.monitoringEnabled && p.healthStatus !== 'healthy' && p.healthStatus !== 'pending'
    );

    const trendRows = trendLogs ?? [];
    const successfulChecks = trendRows.filter((l) => l.result_status === 'healthy').length;
    const failedChecks = trendRows.length - successfulChecks;

    const responseTimes = trendRows
      .map((l) => l.response_time_ms)
      .filter((v): v is number => typeof v === 'number' && v >= 0);
    const averageResponseTimeMs =
      responseTimes.length > 0
        ? Math.round(responseTimes.reduce((sum, v) => sum + v, 0) / responseTimes.length)
        : null;

    // Build day-by-day availability trend strictly from real recorded monitoring_logs
    const dateFormatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: settings.timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const labelFormatter = new Intl.DateTimeFormat('en-US', {
      timeZone: settings.timezone,
      month: 'short',
      day: 'numeric',
    });

    const dayBuckets = new Map<
      string,
      { label: string; successful: number; failed: number; responseSum: number; responseCount: number }
    >();

    for (let d = 13; d >= 0; d--) {
      const dayDate = new Date(now.getTime() - d * 24 * 60 * 60 * 1000);
      const key = dateFormatter.format(dayDate);
      dayBuckets.set(key, {
        label: labelFormatter.format(dayDate),
        successful: 0,
        failed: 0,
        responseSum: 0,
        responseCount: 0,
      });
    }

    for (const log of trendRows) {
      const key = dateFormatter.format(new Date(log.started_at));
      const bucket = dayBuckets.get(key);
      if (!bucket) continue;
      if (log.result_status === 'healthy') {
        bucket.successful += 1;
      } else {
        bucket.failed += 1;
      }
      if (typeof log.response_time_ms === 'number') {
        bucket.responseSum += log.response_time_ms;
        bucket.responseCount += 1;
      }
    }

    const availabilityTrend = Array.from(dayBuckets.entries()).map(([date, b]) => {
      const total = b.successful + b.failed;
      return {
        date,
        label: b.label,
        healthyRate: total > 0 ? Math.round((b.successful / total) * 100) : 0,
        successful: b.successful,
        failed: b.failed,
        avgResponseMs:
          b.responseCount > 0 ? Math.round(b.responseSum / b.responseCount) : null,
      };
    });

    const recentExecutions: MonitoringLogDTO[] = (recentLogs ?? []).map((row) => {
      const proj = projectLookup.get(row.project_id);
      return {
        id: row.id,
        projectId: row.project_id,
        projectName: proj?.name ?? 'Unknown Project',
        accountEmail: proj?.accountEmail ?? null,
        isSystem: proj?.isSystem ?? false,
        schedulerRunId: row.scheduler_run_id,
        executionType: row.execution_type as ExecutionType,
        startedAt: row.started_at,
        completedAt: row.completed_at,
        executionDurationMs: row.execution_duration_ms,
        responseTimeMs: row.response_time_ms,
        recordCount: typeof row.record_count === 'number' ? row.record_count : null,
        resultStatus: row.result_status as HealthStatus,
        errorCode: row.error_code,
        errorMessage: row.error_message,
        retryCount: row.retry_count,
      };
    });

    const lastSuccessfulQueryAt =
      projectDTOs
        .map((p) => p.lastSuccessfulAt)
        .filter((d): d is string => Boolean(d))
        .sort()
        .at(-1) ?? null;

    const latestRun = (latestRuns ?? [])[0] ?? null;
    const latestScheduledRun =
      (latestRuns ?? []).find((r) => r.execution_type === 'scheduled') ?? null;

    let schedulerHealth: DashboardSummaryDTO['metrics']['schedulerHealth'] = 'idle';
    let schedulerHealthNote = 'Awaiting first scheduled GitHub Actions execution.';

    if (latestScheduledRun) {
      const hoursAgo =
        (now.getTime() - new Date(latestScheduledRun.started_at).getTime()) / (1000 * 60 * 60);
      if (latestScheduledRun.status === 'failed') {
        schedulerHealth = 'failing';
        schedulerHealthNote = 'Latest scheduled run failed.';
      } else if (hoursAgo > 28 || latestScheduledRun.status === 'partial_failure') {
        schedulerHealth = 'degraded';
        schedulerHealthNote =
          hoursAgo > 28
            ? 'Scheduled run appears overdue (>28h since last run).'
            : 'Latest scheduled run had partial project failures.';
      } else {
        schedulerHealth = 'healthy';
        schedulerHealthNote = 'Observed scheduled runs completing on schedule.';
      }
    }

    const totalRecordsObserved = projectDTOs.reduce(
      (sum, proj) => sum + (typeof proj.lastRecordCount === 'number' ? proj.lastRecordCount : 0),
      0
    );

    const summary: DashboardSummaryDTO = {
      counts: {
        totalAccounts: (accounts ?? []).length,
        totalProjects: projectDTOs.length,
        healthyProjects,
        unreachableProjects,
        authFailedProjects,
        disabledProjects,
        attentionProjects: attentionProjects.length,
        successfulChecks,
        failedChecks,
        totalRecordsObserved,
      },
      metrics: {
        averageResponseTimeMs,
        lastSuccessfulQueryAt,
        lastMonitoringExecutionAt: latestRun?.started_at ?? null,
        nextScheduledMonitoringAt: getNextDispatcherRun(
          now,
          settings.timezone,
          settings.monitoringRunTime
        ).toISOString(),
        schedulerHealth,
        schedulerHealthNote,
      },
      availabilityTrend,
      recentExecutions,
      attentionProjects,
      projectRecordCounts: projectDTOs,
      timezone: settings.timezone,
    };

    return NextResponse.json(summary);
  } catch {
    return NextResponse.json({ error: 'Failed to load dashboard metrics.' }, { status: 500 });
  }
}
