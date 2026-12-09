import { decryptSecret } from '@/lib/crypto/encryption';
import { sanitizeErrorMessage } from '@/lib/crypto/tokens';
import { classifyMonitoringResult } from '@/lib/monitoring/classifier';
import {
  calculateNextExpectedCheck,
  DEFAULT_DAILY_REPORT_TIME,
  DEFAULT_MONITORING_RUN_TIME,
  DEFAULT_SCHEDULE_TIMEZONE,
  isProjectDueForCheck,
} from '@/lib/monitoring/schedule';
import { createMonitoredSupabaseClient } from '@/lib/supabase/external';
import { getAppSupabaseClient } from '@/lib/supabase/server';
import type { ExecutionType, HealthStatus, MonitoringFrequency } from '@/types';

const LOCK_KEY = 'global-monitor-lock';
const STALE_LOCK_MS = 5 * 60 * 1000;
const BATCH_CONCURRENCY = 3;
const MAX_BATCH_BUDGET_MS = 45_000;

export interface ProjectRow {
  id: string;
  account_id: string | null;
  name: string;
  project_url: string;
  description: string;
  encrypted_anon_key: string | null;
  encrypted_service_role_key: string | null;
  use_service_role_fallback: boolean;
  monitoring_table: string;
  monitoring_frequency: MonitoringFrequency;
  monitoring_enabled: boolean;
  is_system: boolean;
  health_status: HealthStatus;
  last_response_time_ms: number | null;
  last_record_count?: number | null;
  last_checked_at: string | null;
  last_successful_at: string | null;
  next_expected_at: string | null;
  last_error_code: string | null;
  last_error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectCheckOutcome {
  projectId: string;
  projectName: string;
  isSystem: boolean;
  status: HealthStatus;
  responseTimeMs: number | null;
  recordCount: number | null;
  executionDurationMs: number;
  errorCode: string | null;
  errorMessage: string | null;
  retryCount: number;
}

export async function getApplicationSettings(): Promise<{
  defaultMonitoringFrequency: MonitoringFrequency;
  monitoringTimeoutMs: number;
  historyRetentionDays: number;
  timezone: string;
  monitoringRunTime: string;
  dailyReportTime: string;
  lastDailyReportDate: string | null;
  theme: 'light' | 'dark' | 'system';
  updatedAt: string;
}> {
  const supabase = getAppSupabaseClient();
  const { data } = await supabase
    .from('app_settings')
    .select('*')
    .eq('id', 1)
    .maybeSingle();

  if (!data) {
    const { data: inserted } = await supabase
      .from('app_settings')
      .upsert({ id: 1 })
      .select('*')
      .single();

    return {
      defaultMonitoringFrequency: (inserted?.default_monitoring_frequency ?? 'twice_weekly') as MonitoringFrequency,
      monitoringTimeoutMs: inserted?.monitoring_timeout_ms ?? 8000,
      historyRetentionDays: inserted?.history_retention_days ?? 90,
      timezone: inserted?.timezone ?? DEFAULT_SCHEDULE_TIMEZONE,
      monitoringRunTime: inserted?.monitoring_run_time ?? DEFAULT_MONITORING_RUN_TIME,
      dailyReportTime: inserted?.daily_report_time ?? DEFAULT_DAILY_REPORT_TIME,
      lastDailyReportDate:
        typeof inserted?.last_daily_report_date === 'string'
          ? inserted.last_daily_report_date
          : null,
      theme: (inserted?.theme ?? 'system') as 'light' | 'dark' | 'system',
      updatedAt: inserted?.updated_at ?? new Date().toISOString(),
    };
  }

  return {
    defaultMonitoringFrequency: data.default_monitoring_frequency as MonitoringFrequency,
    monitoringTimeoutMs: data.monitoring_timeout_ms,
    historyRetentionDays: data.history_retention_days,
    timezone: data.timezone || DEFAULT_SCHEDULE_TIMEZONE,
    monitoringRunTime: data.monitoring_run_time ?? DEFAULT_MONITORING_RUN_TIME,
    dailyReportTime: data.daily_report_time ?? DEFAULT_DAILY_REPORT_TIME,
    lastDailyReportDate:
      typeof data.last_daily_report_date === 'string' ? data.last_daily_report_date : null,
    theme: data.theme as 'light' | 'dark' | 'system',
    updatedAt: data.updated_at,
  };
}

export async function ensureSystemProject(): Promise<ProjectRow> {
  const supabase = getAppSupabaseClient();
  const { data: existing, error } = await supabase
    .from('supabase_projects')
    .select('*')
    .eq('is_system', true)
    .maybeSingle();

  if (error) {
    throw new Error('Failed to load system self-monitoring project.');
  }

  if (existing) {
    return existing as ProjectRow;
  }

  const { data: created, error: insertError } = await supabase
    .from('supabase_projects')
    .insert({
      account_id: null,
      name: 'Application Database',
      project_url: 'internal://application-database',
      description:
        'System-managed self-monitoring entry for the Supabase Health Monitor application database.',
      encrypted_anon_key: null,
      encrypted_service_role_key: null,
      use_service_role_fallback: false,
      monitoring_table: 'app_settings',
      monitoring_frequency: 'daily',
      monitoring_enabled: true,
      is_system: true,
      health_status: 'pending',
    })
    .select('*')
    .single();

  if (insertError || !created) {
    // Handle race condition if another request inserted simultaneously
    const { data: refetch } = await supabase
      .from('supabase_projects')
      .select('*')
      .eq('is_system', true)
      .single();
    if (refetch) return refetch as ProjectRow;
    throw new Error('Failed to initialize Application Database self-monitoring record.');
  }

  return created as ProjectRow;
}

async function runSingleReadOnlyProbe(
  projectUrl: string,
  apiKey: string,
  monitoringTable: string,
  timeoutMs: number
) {
  const start = performance.now();
  const client = createMonitoredSupabaseClient(projectUrl, apiKey, timeoutMs);
  const { error, status, count } = await client
    .from(monitoringTable)
    .select('*', { count: 'exact' })
    .limit(0);
  const responseTimeMs = Math.max(1, Math.round(performance.now() - start));
  const classification = classifyMonitoringResult({ error, httpStatus: status });

  return {
    classification,
    responseTimeMs,
    totalRecords:
      classification.status === 'healthy' &&
      typeof count === 'number' &&
      Number.isFinite(count)
        ? count
        : null,
  };
}

export async function testAdHocConnection(params: {
  projectUrl: string;
  apiKey: string;
  monitoringTable: string;
  timeoutMs?: number;
}): Promise<{
  status: HealthStatus;
  responseTimeMs: number | null;
  totalRecords: number | null;
  monitoringTable: string;
  errorCode: string | null;
  errorMessage: string | null;
}> {
  const timeoutMs = params.timeoutMs ?? 8000;
  try {
    const { classification, responseTimeMs, totalRecords } = await runSingleReadOnlyProbe(
      params.projectUrl,
      params.apiKey,
      params.monitoringTable,
      timeoutMs
    );
    return {
      status: classification.status,
      responseTimeMs,
      totalRecords,
      monitoringTable: params.monitoringTable,
      errorCode: classification.errorCode,
      errorMessage: classification.errorMessage,
    };
  } catch (err) {
    const classified = classifyMonitoringResult({ thrown: err });
    return {
      status: classified.status,
      responseTimeMs: null,
      totalRecords: null,
      monitoringTable: params.monitoringTable,
      errorCode: classified.errorCode,
      errorMessage: classified.errorMessage,
    };
  }
}

export async function executeProjectHealthCheck(
  project: ProjectRow,
  options: {
    executionType: ExecutionType;
    schedulerRunId?: string | null;
    timeoutMs: number;
    timezone: string;
    monitoringRunTime?: string;
  }
): Promise<ProjectCheckOutcome> {
  const startedAt = new Date();
  const execStart = performance.now();

  let finalStatus: HealthStatus = 'unknown';
  let errorCode: string | null = null;
  let errorMessage: string | null = null;
  let responseTimeMs: number | null = null;
  let recordCount: number | null = null;
  let retryCount = 0;

  if (project.is_system) {
    try {
      const appSupabase = getAppSupabaseClient();
      const probeStart = performance.now();
      const { error, status, count } = await appSupabase
        .from(project.monitoring_table || 'app_settings')
        .select('*', { count: 'exact' })
        .limit(0);
      responseTimeMs = Math.max(1, Math.round(performance.now() - probeStart));

      const classified = classifyMonitoringResult({ error, httpStatus: status });
      finalStatus = classified.status;
      errorCode = classified.errorCode;
      errorMessage = classified.errorMessage;
      recordCount =
        classified.status === 'healthy' && typeof count === 'number' && Number.isFinite(count)
          ? count
          : null;
    } catch (err) {
      const classified = classifyMonitoringResult({ thrown: err });
      finalStatus = classified.status;
      errorCode = classified.errorCode;
      errorMessage = classified.errorMessage;
    }
  } else {
    let anonKey: string | null = null;
    let serviceKey: string | null = null;

    try {
      if (!project.encrypted_anon_key) {
        finalStatus = 'config_error';
        errorCode = 'MISSING_CREDENTIALS';
        errorMessage = 'No public anon key is configured for this project.';
      } else {
        anonKey = decryptSecret(project.encrypted_anon_key, 'project-credentials-v1');

        let attempt = 0;
        const maxAttempts = 2; // Initial attempt + 1 bounded retry for transient network failures

        while (attempt < maxAttempts) {
          try {
            const result = await runSingleReadOnlyProbe(
              project.project_url,
              anonKey,
              project.monitoring_table,
              options.timeoutMs
            );

            finalStatus = result.classification.status;
            errorCode = result.classification.errorCode;
            errorMessage = result.classification.errorMessage;
            responseTimeMs = result.responseTimeMs;
            recordCount = result.totalRecords;

            if (!result.classification.retryable || attempt + 1 >= maxAttempts) {
              break;
            }
          } catch (err) {
            const classified = classifyMonitoringResult({ thrown: err });
            finalStatus = classified.status;
            errorCode = classified.errorCode;
            errorMessage = classified.errorMessage;
            recordCount = null;

            if (!classified.retryable || attempt + 1 >= maxAttempts) {
              break;
            }
          }

          attempt += 1;
          retryCount = attempt;
          await new Promise((resolve) => setTimeout(resolve, 300));
        }

        // Explicit administrator-enabled service role fallback ONLY on RLS/permission denial
        if (
          finalStatus === 'permission_denied' &&
          project.use_service_role_fallback &&
          project.encrypted_service_role_key
        ) {
          serviceKey = decryptSecret(
            project.encrypted_service_role_key,
            'project-credentials-v1'
          );

          try {
            const fallbackResult = await runSingleReadOnlyProbe(
              project.project_url,
              serviceKey,
              project.monitoring_table,
              options.timeoutMs
            );
            finalStatus = fallbackResult.classification.status;
            errorCode = fallbackResult.classification.errorCode;
            errorMessage = fallbackResult.classification.errorMessage;
            responseTimeMs = fallbackResult.responseTimeMs;
            recordCount = fallbackResult.totalRecords;
          } catch (err) {
            const classified = classifyMonitoringResult({ thrown: err });
            finalStatus = classified.status;
            errorCode = classified.errorCode;
            errorMessage = classified.errorMessage;
            recordCount = null;
          }
        }
      }
    } catch (err) {
      finalStatus = 'config_error';
      errorCode = 'CREDENTIAL_ERROR';
      errorMessage = sanitizeErrorMessage(err);
    } finally {
      // Clear decrypted credentials from local references immediately
      anonKey = null;
      serviceKey = null;
    }
  }

  const completedAt = new Date();
  const executionDurationMs = Math.max(1, Math.round(performance.now() - execStart));
  const nextExpectedAt = calculateNextExpectedCheck(
    project.monitoring_frequency,
    completedAt,
    options.timezone,
    options.monitoringRunTime ?? DEFAULT_MONITORING_RUN_TIME
  );

  try {
    const appSupabase = getAppSupabaseClient();

    const baseLogPayload = {
      project_id: project.id,
      scheduler_run_id: options.schedulerRunId ?? null,
      execution_type: options.executionType,
      started_at: startedAt.toISOString(),
      completed_at: completedAt.toISOString(),
      execution_duration_ms: executionDurationMs,
      response_time_ms: responseTimeMs,
      result_status: finalStatus,
      error_code: errorCode,
      error_message: errorMessage,
      retry_count: retryCount,
    };

    const { error: logInsertError } = await appSupabase.from('monitoring_logs').insert({
      ...baseLogPayload,
      record_count: recordCount,
    });

    if (
      logInsertError &&
      (logInsertError.code === 'PGRST204' ||
        logInsertError.code === '42703' ||
        logInsertError.message?.includes('record_count'))
    ) {
      await appSupabase.from('monitoring_logs').insert(baseLogPayload);
    }

    const baseProjectUpdate = {
      health_status: finalStatus,
      last_response_time_ms: responseTimeMs,
      last_checked_at: completedAt.toISOString(),
      ...(finalStatus === 'healthy' ? { last_successful_at: completedAt.toISOString() } : {}),
      next_expected_at: nextExpectedAt.toISOString(),
      last_error_code: errorCode,
      last_error_message: errorMessage,
    };

    const { error: projectUpdateError } = await appSupabase
      .from('supabase_projects')
      .update({
        ...baseProjectUpdate,
        ...(finalStatus === 'healthy' ? { last_record_count: recordCount } : {}),
      })
      .eq('id', project.id);

    if (
      projectUpdateError &&
      (projectUpdateError.code === 'PGRST204' ||
        projectUpdateError.code === '42703' ||
        projectUpdateError.message?.includes('last_record_count'))
    ) {
      await appSupabase.from('supabase_projects').update(baseProjectUpdate).eq('id', project.id);
    }
  } catch {
    // If Application Database itself is unavailable, surface the failure cleanly to caller
  }

  return {
    projectId: project.id,
    projectName: project.name,
    isSystem: project.is_system,
    status: finalStatus,
    responseTimeMs,
    recordCount,
    executionDurationMs,
    errorCode,
    errorMessage,
    retryCount,
  };
}

export async function cleanupExpiredHistory(retentionDays: number): Promise<void> {
  const supabase = getAppSupabaseClient();
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();

  await supabase.from('monitoring_logs').delete().lt('started_at', cutoff);
  await supabase
    .from('scheduler_runs')
    .delete()
    .lt('started_at', cutoff)
    .neq('status', 'running');
}

export async function runMonitoringBatch(options: {
  executionType: ExecutionType;
  forceAll?: boolean;
}): Promise<{
  ok: boolean;
  status: number;
  runId: string | null;
  projectsDue: number;
  projectsChecked: number;
  successfulChecks: number;
  failedChecks: number;
  selfMonitoringHealthy: boolean;
  durationMs: number;
  message: string;
  outcomes: ProjectCheckOutcome[];
}> {
  const batchStart = performance.now();
  const now = new Date();

  let supabase;
  try {
    supabase = getAppSupabaseClient();
  } catch (err) {
    return {
      ok: false,
      status: 500,
      runId: null,
      projectsDue: 0,
      projectsChecked: 0,
      successfulChecks: 0,
      failedChecks: 0,
      selfMonitoringHealthy: false,
      durationMs: Math.round(performance.now() - batchStart),
      message: sanitizeErrorMessage(err),
      outcomes: [],
    };
  }

  // Clear stale locks older than 5 minutes
  const staleCutoff = new Date(now.getTime() - STALE_LOCK_MS).toISOString();
  await supabase
    .from('scheduler_runs')
    .update({
      status: 'failed',
      completed_at: now.toISOString(),
      error_summary: 'Previous run exceeded lock timeout and was automatically cleared.',
    })
    .eq('lock_key', LOCK_KEY)
    .eq('status', 'running')
    .lt('started_at', staleCutoff);

  // Acquire persistent execution lock
  const { data: runRow, error: lockError } = await supabase
    .from('scheduler_runs')
    .insert({
      execution_type: options.executionType,
      status: 'running',
      lock_key: LOCK_KEY,
      started_at: now.toISOString(),
    })
    .select('id')
    .single();

  if (lockError || !runRow) {
    const isConflict = lockError?.code === '23505';
    return {
      ok: false,
      status: isConflict ? 409 : 503,
      runId: null,
      projectsDue: 0,
      projectsChecked: 0,
      successfulChecks: 0,
      failedChecks: 0,
      selfMonitoringHealthy: false,
      durationMs: Math.round(performance.now() - batchStart),
      message: isConflict
        ? 'A monitoring execution is already running.'
        : 'Application database is unavailable to acquire execution lock.',
      outcomes: [],
    };
  }

  const runId = runRow.id as string;

  try {
    const settings = await getApplicationSettings();
    const systemProject = await ensureSystemProject();

    const { data: allProjectsRaw, error: projectsError } = await supabase
      .from('supabase_projects')
      .select('*')
      .eq('monitoring_enabled', true)
      .order('is_system', { ascending: false })
      .order('created_at', { ascending: true });

    if (projectsError || !allProjectsRaw) {
      throw new Error('Failed to load monitored projects.');
    }

    const allEnabled = allProjectsRaw as ProjectRow[];
    const dueProjects = options.forceAll
      ? allEnabled
      : allEnabled.filter((p) => p.is_system || isProjectDueForCheck(p, now));

    // Guarantee Application Database is checked first
    const orderedQueue = [
      ...dueProjects.filter((p) => p.is_system),
      ...dueProjects.filter((p) => !p.is_system),
    ];

    const outcomes: ProjectCheckOutcome[] = [];
    const sysTarget = orderedQueue.find((p) => p.is_system) ?? systemProject;

    // 1. Self-monitoring check BEFORE external projects
    const selfOutcome = await executeProjectHealthCheck(sysTarget, {
      executionType: options.executionType,
      schedulerRunId: runId,
      timeoutMs: settings.monitoringTimeoutMs,
      timezone: settings.timezone,
      monitoringRunTime: settings.monitoringRunTime,
    });
    outcomes.push(selfOutcome);

    if (selfOutcome.status !== 'healthy') {
      const durationMs = Math.max(1, Math.round(performance.now() - batchStart));
      await supabase
        .from('scheduler_runs')
        .update({
          status: 'failed',
          completed_at: new Date().toISOString(),
          duration_ms: durationMs,
          projects_due: orderedQueue.length,
          projects_checked: 1,
          successful_checks: 0,
          failed_checks: 1,
          error_summary: `Application Database self-monitoring failed: ${selfOutcome.errorMessage ?? selfOutcome.status}`,
        })
        .eq('id', runId);

      return {
        ok: false,
        status: 503,
        runId,
        projectsDue: orderedQueue.length,
        projectsChecked: 1,
        successfulChecks: 0,
        failedChecks: 1,
        selfMonitoringHealthy: false,
        durationMs,
        message: 'Application Database self-monitoring failed. External monitoring aborted.',
        outcomes,
      };
    }

    // 2. Process external projects in bounded concurrency batches within serverless time budget
    const externalQueue = orderedQueue.filter((p) => !p.is_system);

    for (let i = 0; i < externalQueue.length; i += BATCH_CONCURRENCY) {
      if (performance.now() - batchStart > MAX_BATCH_BUDGET_MS) {
        break;
      }

      const slice = externalQueue.slice(i, i + BATCH_CONCURRENCY);
      const batchOutcomes = await Promise.all(
        slice.map((project) =>
          executeProjectHealthCheck(project, {
            executionType: options.executionType,
            schedulerRunId: runId,
            timeoutMs: settings.monitoringTimeoutMs,
            timezone: settings.timezone,
            monitoringRunTime: settings.monitoringRunTime,
          })
        )
      );
      outcomes.push(...batchOutcomes);
    }

    const successfulChecks = outcomes.filter((o) => o.status === 'healthy').length;
    const failedChecks = outcomes.length - successfulChecks;
    const finalStatus =
      failedChecks === 0
        ? 'completed'
        : successfulChecks > 0
          ? 'partial_failure'
          : 'failed';

    const durationMs = Math.max(1, Math.round(performance.now() - batchStart));

    await supabase
      .from('scheduler_runs')
      .update({
        status: finalStatus,
        completed_at: new Date().toISOString(),
        duration_ms: durationMs,
        projects_due: orderedQueue.length,
        projects_checked: outcomes.length,
        successful_checks: successfulChecks,
        failed_checks: failedChecks,
        error_summary:
          failedChecks > 0
            ? `${failedChecks} of ${outcomes.length} monitored project checks reported issues.`
            : null,
      })
      .eq('id', runId);

    // Run retention cleanup on application database only
    await cleanupExpiredHistory(settings.historyRetentionDays);

    return {
      ok: true,
      status: 200,
      runId,
      projectsDue: orderedQueue.length,
      projectsChecked: outcomes.length,
      successfulChecks,
      failedChecks,
      selfMonitoringHealthy: true,
      durationMs,
      message:
        failedChecks === 0
          ? `Checked ${outcomes.length} project(s) successfully.`
          : `Checked ${outcomes.length} project(s): ${successfulChecks} healthy, ${failedChecks} requiring attention.`,
      outcomes,
    };
  } catch (err) {
    const durationMs = Math.max(1, Math.round(performance.now() - batchStart));
    const safeError = sanitizeErrorMessage(err);

    try {
      await supabase
        .from('scheduler_runs')
        .update({
          status: 'failed',
          completed_at: new Date().toISOString(),
          duration_ms: durationMs,
          error_summary: safeError,
        })
        .eq('id', runId);
    } catch {
      // ignore secondary DB error
    }

    return {
      ok: false,
      status: 503,
      runId,
      projectsDue: 0,
      projectsChecked: 0,
      successfulChecks: 0,
      failedChecks: 1,
      selfMonitoringHealthy: false,
      durationMs,
      message: safeError,
      outcomes: [],
    };
  }
}
