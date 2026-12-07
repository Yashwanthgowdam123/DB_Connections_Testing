import { NextRequest, NextResponse } from 'next/server';
import { requireApiSession } from '@/lib/auth/session';
import { getEnvConfig } from '@/lib/env';
import {
  ensureSystemProject,
  getApplicationSettings,
  type ProjectRow,
} from '@/lib/monitoring/engine';
import {
  getNextDailyReportRun,
  getNextDispatcherRun,
  isProjectDueForCheck,
} from '@/lib/monitoring/schedule';
import { getAppSupabaseClient } from '@/lib/supabase/server';
import type { SchedulerRunDTO } from '@/types';

export async function GET(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (!auth.ok) return auth.response;

  try {
    await ensureSystemProject();
    const settings = await getApplicationSettings();
    const supabase = getAppSupabaseClient();
    const now = new Date();

    const [{ data: runs }, { data: projects }] = await Promise.all([
      supabase
        .from('scheduler_runs')
        .select('*')
        .order('started_at', { ascending: false })
        .limit(30),
      supabase.from('supabase_projects').select('*').eq('monitoring_enabled', true),
    ]);

    const runList: SchedulerRunDTO[] = (runs ?? []).map((r) => ({
      id: r.id,
      executionType: r.execution_type,
      status: r.status,
      startedAt: r.started_at,
      completedAt: r.completed_at,
      durationMs: r.duration_ms,
      projectsDue: r.projects_due,
      projectsChecked: r.projects_checked,
      successfulChecks: r.successful_checks,
      failedChecks: r.failed_checks,
      errorSummary: r.error_summary,
    }));

    const enabledProjects = (projects ?? []) as ProjectRow[];
    const dueProjects = enabledProjects.filter((p) => p.is_system || isProjectDueForCheck(p, now));
    const overdueProjects = enabledProjects.filter((p) => {
      if (!p.next_expected_at) return false;
      return new Date(p.next_expected_at).getTime() < now.getTime() - 60 * 60 * 1000;
    });

    const latestRun = runList[0] ?? null;
    const latestScheduledRun = runList.find((r) => r.executionType === 'scheduled') ?? null;
    const lastSuccessfulRun =
      runList.find((r) => r.status === 'completed' || r.status === 'partial_failure') ?? null;

    let schedulerHealth: 'healthy' | 'degraded' | 'failing' | 'idle' = 'idle';
    let schedulerHealthNote =
      'No scheduled GitHub Actions runs have been observed yet. Automated status is determined solely from recorded executions.';

    if (latestScheduledRun) {
      const hoursSinceLastScheduled =
        (now.getTime() - new Date(latestScheduledRun.startedAt).getTime()) / (1000 * 60 * 60);

      if (latestScheduledRun.status === 'failed') {
        schedulerHealth = 'failing';
        schedulerHealthNote =
          latestScheduledRun.errorSummary ??
          'The most recent scheduled execution failed.';
      } else if (hoursSinceLastScheduled > 28) {
        schedulerHealth = 'degraded';
        schedulerHealthNote = `Last scheduled execution occurred ${Math.round(hoursSinceLastScheduled)} hours ago (expected daily at ${settings.monitoringRunTime} ${settings.timezone}).`;
      } else if (latestScheduledRun.status === 'partial_failure') {
        schedulerHealth = 'degraded';
        schedulerHealthNote =
          latestScheduledRun.errorSummary ??
          'The latest scheduled run completed with partial project failures.';
      } else {
        schedulerHealth = 'healthy';
        schedulerHealthNote = 'Scheduled dispatcher is operating normally based on observed runs.';
      }
    } else if (latestRun) {
      if (latestRun.status === 'failed') {
        schedulerHealth = 'failing';
        schedulerHealthNote =
          'No scheduled GitHub Actions runs observed yet; latest manual run failed.';
      } else {
        schedulerHealth = 'idle';
        schedulerHealthNote =
          'Only manual executions observed so far. Configure GitHub Actions secret & variable to enable daily automated runs.';
      }
    }

    return NextResponse.json({
      schedulerHealth,
      schedulerHealthNote,
      lastExecution: latestRun,
      lastScheduledExecution: latestScheduledRun,
      lastSuccessfulExecution: lastSuccessfulRun,
      nextExpectedExecutionAt: getNextDispatcherRun(
        now,
        settings.timezone,
        settings.monitoringRunTime
      ).toISOString(),
      nextDailyReportAt: getNextDailyReportRun(
        now,
        settings.timezone,
        settings.dailyReportTime
      ).toISOString(),
      monitoringRunTime: settings.monitoringRunTime,
      dailyReportTime: settings.dailyReportTime,
      projectsDueCount: dueProjects.length,
      overdueCount: overdueProjects.length,
      overdueProjects: overdueProjects.map((p) => ({
        id: p.id,
        name: p.name,
        nextExpectedAt: p.next_expected_at,
        healthStatus: p.health_status,
      })),
      timezone: settings.timezone,
      dailyReportSenderConfigured: getEnvConfig().hasDedicatedReportSender,
      runs: runList,
    });
  } catch {
    return NextResponse.json({ error: 'Failed to load scheduler status.' }, { status: 500 });
  }
}
