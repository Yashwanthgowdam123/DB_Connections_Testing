import crypto from 'crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { classifyMonitoringResult } from '@/lib/monitoring/classifier';

const dbState = {
  accounts: [] as Array<Record<string, unknown>>,
  projects: [] as Array<Record<string, unknown>>,
  logs: [] as Array<Record<string, unknown>>,
  schedulerRuns: [] as Array<Record<string, unknown>>,
  settings: [{ id: 1, default_monitoring_frequency: 'twice_weekly', monitoring_timeout_ms: 2000, history_retention_days: 90, timezone: 'Asia/Kolkata', theme: 'light', updated_at: new Date().toISOString() }] as Array<Record<string, unknown>>,
  selfCheckShouldFail: false,
  selfCheckCount: 1 as number | null,
  observedSelectOptions: [] as Array<unknown>,
  externalBehaviorByUrl: new Map<
    string,
    { error: { message: string; code?: string } | null; status: number; count?: number | null }
  >(),
  simulateActiveLockConflict: false,
  sentReportEmails: [] as Array<{ from: string; to: string[]; subject: string; text: string; html: string }>,
};

vi.mock('resend', () => ({
  Resend: class {
    emails = {
      send: async (payload: { from: string; to: string[]; subject: string; text: string; html: string }) => {
        dbState.sentReportEmails.push(payload);
        return { data: { id: 'mock-report-id' }, error: null };
      },
    };
  },
}));

vi.mock('@/lib/supabase/server', () => ({
  getAppSupabaseClient: () => ({
    from(table: string) {
      const filters: Array<(row: Record<string, unknown>) => boolean> = [];
      let op: 'select' | 'insert' | 'update' | 'delete' | 'upsert' = 'select';
      let payload: Record<string, unknown> | null = null;
      let isProbe = false;

      const builder: Record<string, unknown> = {
        select(_columns?: string, options?: { count?: string }) {
          if (options) dbState.observedSelectOptions.push(options);
          return builder;
        },
        insert(data: Record<string, unknown>) {
          op = 'insert';
          payload = data;
          return builder;
        },
        update(data: Record<string, unknown>) {
          op = 'update';
          payload = data;
          return builder;
        },
        upsert(data: Record<string, unknown>) {
          op = 'upsert';
          payload = data;
          return builder;
        },
        delete() {
          op = 'delete';
          return builder;
        },
        eq(col: string, val: unknown) {
          filters.push((r) => r[col] === val);
          return builder;
        },
        is(col: string, val: unknown) {
          filters.push((r) => (r[col] ?? null) === val);
          return builder;
        },
        in(col: string, vals: unknown[]) {
          filters.push((r) => vals.includes(r[col]));
          return builder;
        },
        neq(col: string, val: unknown) {
          filters.push((r) => r[col] !== val);
          return builder;
        },
        lt(col: string, val: string) {
          filters.push((r) => String(r[col] ?? '') < val);
          return builder;
        },
        gte(col: string, val: string) {
          filters.push((r) => String(r[col] ?? '') >= val);
          return builder;
        },
        order() {
          return builder;
        },
        limit(rows?: number) {
          if (rows === 0) isProbe = true;
          return builder;
        },
        async maybeSingle() {
          const res = await exec();
          return { data: res.data?.[0] ?? null, error: res.error };
        },
        async single() {
          const res = await exec();
          return { data: res.data?.[0] ?? null, error: res.error };
        },
        then(resolve: (v: { data: unknown; error: unknown; status?: number }) => void) {
          return exec().then(resolve);
        },
      };

      async function exec(): Promise<{ data: Record<string, unknown>[] | null; error: { code?: string; message?: string } | null; status?: number; count?: number | null }> {
        if (isProbe && table === 'app_settings') {
          if (dbState.selfCheckShouldFail) {
            return {
              data: null,
              error: { code: '503', message: 'Application database unavailable' },
              status: 503,
              count: null,
            };
          }
          return { data: null, error: null, status: 200, count: dbState.selfCheckCount };
        }

        if (op === 'insert' && payload && table === 'scheduler_runs') {
          const hasRunning = dbState.schedulerRuns.some((r) => r.status === 'running');
          if (dbState.simulateActiveLockConflict || hasRunning) {
            return {
              data: null,
              error: { code: '23505', message: 'duplicate key value violates unique constraint' },
            };
          }
        }

        const list =
          table === 'supabase_accounts'
            ? dbState.accounts
            : table === 'supabase_projects'
              ? dbState.projects
              : table === 'monitoring_logs'
                ? dbState.logs
                : table === 'scheduler_runs'
                  ? dbState.schedulerRuns
                  : dbState.settings;

        if ((op === 'insert' || op === 'upsert') && payload) {
          const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...payload };
          list.push(row);
          return { data: [row], error: null };
        }

        const matched = list.filter((r) => filters.every((fn) => fn(r)));
        if (op === 'update' && payload) {
          for (const r of matched) Object.assign(r, payload);
          return { data: matched, error: null };
        }

        if (op === 'delete') {
          return { data: matched, error: null };
        }

        return { data: matched, error: null };
      }

      return builder;
    },
  }),
}));

vi.mock('@/lib/supabase/external', () => ({
  createMonitoredSupabaseClient: (projectUrl: string) => ({
    from() {
      return {
        select(_columns?: string, options?: { count?: string }) {
          if (options) dbState.observedSelectOptions.push(options);
          return {
            limit: async () => {
              const behavior = dbState.externalBehaviorByUrl.get(projectUrl);
              if (!behavior) return { error: null, status: 200, count: 0 };
              return { count: behavior.count ?? null, ...behavior };
            },
          };
        },
      };
    },
  }),
}));

describe('Monitoring error classification & batch execution', () => {
  beforeEach(() => {
    dbState.accounts = [];
    dbState.projects = [];
    dbState.logs = [];
    dbState.schedulerRuns = [];
    dbState.selfCheckShouldFail = false;
    dbState.selfCheckCount = 1;
    dbState.observedSelectOptions = [];
    dbState.simulateActiveLockConflict = false;
    dbState.externalBehaviorByUrl.clear();
    dbState.sentReportEmails = [];
    process.env.SUPABASE_URL = 'https://appdb.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-placeholder-key-1234567890';
    process.env.RESEND_API_KEY = 're_test_key';
    process.env.RESEND_FROM_EMAIL = 'otp@example.com';
    process.env.RESEND_FROM_ReportEMAIL = 'reports@example.com';
    process.env.ADMIN_EMAIL = 'admin@example.com';
    process.env.CRON_SECRET = 'cron-secret-placeholder-1234567890';
    process.env.ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
  });

  it('accurately classifies healthy, auth failure, missing table, RLS permission denied, and timeout', () => {
    expect(classifyMonitoringResult({ error: null, httpStatus: 200 }).status).toBe('healthy');
    expect(
      classifyMonitoringResult({
        error: { message: 'Invalid API key', code: 'PGRST301' },
        httpStatus: 401,
      }).status
    ).toBe('auth_failed');
    expect(
      classifyMonitoringResult({
        error: { message: "Could not find the table 'public.missing_tbl' in the schema cache", code: 'PGRST205' },
        httpStatus: 404,
      }).status
    ).toBe('config_error');
    expect(
      classifyMonitoringResult({
        error: { message: 'permission denied for table secrets', code: '42501' },
        httpStatus: 403,
      }).status
    ).toBe('permission_denied');
    expect(
      classifyMonitoringResult({
        thrown: new Error('AbortError: Request timed out'),
      }).status
    ).toBe('unreachable');
  });

  it('monitors multiple projects with partial failure isolation', async () => {
    const { encryptSecret } = await import('@/lib/crypto/encryption');
    const { runMonitoringBatch } = await import('@/lib/monitoring/engine');

    const key = encryptSecret('anon-key-placeholder-1234567890', 'project-credentials-v1');
    dbState.projects.push(
      {
        id: crypto.randomUUID(),
        account_id: 'acc-1',
        name: 'Healthy Project',
        project_url: 'https://healthyproj.supabase.co',
        encrypted_anon_key: key,
        encrypted_service_role_key: null,
        use_service_role_fallback: false,
        monitoring_table: 'items',
        monitoring_frequency: 'daily',
        monitoring_enabled: true,
        is_system: false,
        health_status: 'pending',
      },
      {
        id: crypto.randomUUID(),
        account_id: 'acc-1',
        name: 'Missing Table Project',
        project_url: 'https://brokenproj.supabase.co',
        encrypted_anon_key: key,
        encrypted_service_role_key: null,
        use_service_role_fallback: false,
        monitoring_table: 'missing_tbl',
        monitoring_frequency: 'daily',
        monitoring_enabled: true,
        is_system: false,
        health_status: 'pending',
      }
    );

    dbState.externalBehaviorByUrl.set('https://healthyproj.supabase.co', {
      error: null,
      status: 200,
      count: 42,
    });
    dbState.externalBehaviorByUrl.set('https://brokenproj.supabase.co', {
      error: { message: 'Could not find the table', code: 'PGRST205' },
      status: 404,
      count: null,
    });

    const result = await runMonitoringBatch({ executionType: 'manual', forceAll: true });

    expect(result.ok).toBe(true);
    expect(result.selfMonitoringHealthy).toBe(true);
    expect(result.projectsChecked).toBe(3); // Application Database + 2 external
    expect(result.successfulChecks).toBe(2);
    expect(result.failedChecks).toBe(1);

    // Ensure count: 'exact' query was used across both self and external checks
    expect(
      dbState.observedSelectOptions.filter(
        (opt) => typeof opt === 'object' && opt !== null && (opt as { count?: string }).count === 'exact'
      ).length
    ).toBeGreaterThanOrEqual(3);

    const healthyProj = dbState.projects.find((p) => p.name === 'Healthy Project');
    expect(healthyProj?.last_record_count).toBe(42);
    const healthyLog = dbState.logs.find((l) => l.project_id === healthyProj?.id);
    expect(healthyLog?.record_count).toBe(42);

    const brokenProj = dbState.projects.find((p) => p.name === 'Missing Table Project');
    expect(brokenProj?.last_record_count).toBeUndefined();
    const brokenLog = dbState.logs.find((l) => l.project_id === brokenProj?.id);
    expect(brokenLog?.record_count).toBeNull();

    // Also verify scheduled runs store record counts using the exact same query
    dbState.observedSelectOptions = [];
    if (healthyProj) {
      healthyProj.next_expected_at = new Date(Date.now() - 60_000).toISOString();
    }
    dbState.externalBehaviorByUrl.set('https://healthyproj.supabase.co', {
      error: null,
      status: 200,
      count: 99,
    });
    const scheduledResult = await runMonitoringBatch({ executionType: 'scheduled', forceAll: false });
    expect(scheduledResult.ok).toBe(true);
    expect(healthyProj?.last_record_count).toBe(99);
    expect(
      dbState.observedSelectOptions.some(
        (opt) => typeof opt === 'object' && opt !== null && (opt as { count?: string }).count === 'exact'
      )
    ).toBe(true);
  });

  it('rejects duplicate concurrent scheduler runs with 409 conflict', async () => {
    const { runMonitoringBatch } = await import('@/lib/monitoring/engine');
    dbState.simulateActiveLockConflict = true;

    const result = await runMonitoringBatch({ executionType: 'scheduled', forceAll: false });
    expect(result.ok).toBe(false);
    expect(result.status).toBe(409);
  });

  it('fails loudly with 503 when Application Database self-monitoring fails', async () => {
    const { runMonitoringBatch } = await import('@/lib/monitoring/engine');
    dbState.selfCheckShouldFail = true;

    const result = await runMonitoringBatch({ executionType: 'scheduled', forceAll: false });
    expect(result.ok).toBe(false);
    expect(result.status).toBe(503);
    expect(result.selfMonitoringHealthy).toBe(false);
    expect(result.projectsChecked).toBe(1);
  });

  it('preserves PostgREST 404 missing-table errors as config_error and parses exact totalRecords with limit(0)', async () => {
    const { createClient } = await import('@supabase/supabase-js');
    const missingClient = createClient('https://exampleproj.supabase.co', 'anon-key-placeholder-1234567890', {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: {
        fetch: async (_input, init) => {
          expect(init?.method ?? 'GET').toBe('GET');
          return new Response(
            JSON.stringify({
              code: 'PGRST205',
              details: null,
              hint: null,
              message: "Could not find the table 'public.random_missing_table' in the schema cache",
            }),
            {
              status: 404,
              headers: { 'Content-Type': 'application/json' },
            }
          );
        },
      },
    });

    const { error, status, count: missingCount } = await missingClient
      .from('random_missing_table')
      .select('*', { count: 'exact' })
      .limit(0);
    const classified = classifyMonitoringResult({ error, httpStatus: status });
    expect(classified.status).toBe('config_error');
    expect(classified.errorCode).toBe('PGRST205');
    expect(missingCount).toBeNull();

    const healthyClient = createClient('https://exampleproj.supabase.co', 'anon-key-placeholder-1234567890', {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: {
        fetch: async (_input, init) => {
          expect(init?.method ?? 'GET').toBe('GET');
          const headers = new Headers(init?.headers);
          expect(headers.get('prefer')).toContain('count=exact');
          return new Response(JSON.stringify([]), {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'Content-Range': '*/157',
            },
          });
        },
      },
    });

    const { error: okError, status: okStatus, count: totalRecords } = await healthyClient
      .from('profiles')
      .select('*', { count: 'exact' })
      .limit(0);
    expect(classifyMonitoringResult({ error: okError, httpStatus: okStatus }).status).toBe('healthy');
    expect(totalRecords).toBe(157);
  });

  it('schedules project checks and daily reports using configurable times and timezone', async () => {
    const {
      calculateNextExpectedCheck,
      getNextDailyReportRun,
      getNextDispatcherRun,
      getZonedParts,
      isDailyScheduleDue,
    } = await import('@/lib/monitoring/schedule');

    // Monday Dec 7, 2026 at 02:05 AM IST
    const mondayMorningIst = new Date('2026-12-06T20:35:00.000Z');

    const dailyNext = getZonedParts(
      calculateNextExpectedCheck('daily', mondayMorningIst, 'Asia/Kolkata', '02:00'),
      'Asia/Kolkata'
    );
    expect(dailyNext).toMatchObject({ year: 2026, month: 12, day: 8, hour: 2, minute: 0 });

    const customDailyNext = getZonedParts(
      calculateNextExpectedCheck('daily', mondayMorningIst, 'Asia/Kolkata', '06:30'),
      'Asia/Kolkata'
    );
    expect(customDailyNext).toMatchObject({ year: 2026, month: 12, day: 8, hour: 6, minute: 30 });

    const twoDaysNext = getZonedParts(
      calculateNextExpectedCheck('every_two_days', mondayMorningIst, 'Asia/Kolkata', '02:00'),
      'Asia/Kolkata'
    );
    expect(twoDaysNext).toMatchObject({ year: 2026, month: 12, day: 9, hour: 2, minute: 0 });

    const twiceWeeklyNext = getZonedParts(
      calculateNextExpectedCheck('twice_weekly', mondayMorningIst, 'Asia/Kolkata', '04:30'),
      'Asia/Kolkata'
    );
    expect(twiceWeeklyNext).toMatchObject({ year: 2026, month: 12, day: 10, weekday: 4, hour: 4, minute: 30 });

    const nextDispatch = getZonedParts(
      getNextDispatcherRun(mondayMorningIst, 'Asia/Kolkata', '06:30'),
      'Asia/Kolkata'
    );
    expect(nextDispatch).toMatchObject({ year: 2026, month: 12, day: 7, hour: 6, minute: 30 });

    const nextReport = getZonedParts(
      getNextDailyReportRun(mondayMorningIst, 'Asia/Kolkata', '19:30'),
      'Asia/Kolkata'
    );
    expect(nextReport).toMatchObject({ year: 2026, month: 12, day: 7, hour: 19, minute: 30 });

    expect(
      isDailyScheduleDue({
        now: mondayMorningIst,
        timeZone: 'Asia/Kolkata',
        targetTimeHHMM: '02:00',
        alreadyRanToday: false,
      })
    ).toBe(true);
    expect(
      isDailyScheduleDue({
        now: mondayMorningIst,
        timeZone: 'Asia/Kolkata',
        targetTimeHHMM: '02:00',
        alreadyRanToday: true,
      })
    ).toBe(false);
    expect(
      isDailyScheduleDue({
        now: mondayMorningIst,
        timeZone: 'Asia/Kolkata',
        targetTimeHHMM: '08:00',
        alreadyRanToday: false,
      })
    ).toBe(false);
  });

  it('sends daily overall summary report to ADMIN_EMAIL from RESEND_FROM_ReportEMAIL', async () => {
    const { sendDailyOverallSummaryReport } = await import('@/lib/monitoring/daily-report');

    dbState.accounts.push({
      id: 'acc-1',
      display_name: 'Primary Lab',
      linked_email: 'owner@example.com',
    });
    dbState.projects.push(
      {
        id: 'proj-sys',
        account_id: null,
        name: 'Application Database',
        project_url: 'internal://application-database',
        monitoring_table: 'app_settings',
        monitoring_frequency: 'daily',
        monitoring_enabled: true,
        is_system: true,
        health_status: 'healthy',
        last_response_time_ms: 42,
        last_checked_at: new Date().toISOString(),
        next_expected_at: new Date(Date.now() + 86400000).toISOString(),
        last_error_message: null,
      },
      {
        id: 'proj-2',
        account_id: 'acc-1',
        name: 'Staging DB',
        project_url: 'https://stagingproj.supabase.co',
        monitoring_table: 'profiles',
        monitoring_frequency: 'twice_weekly',
        monitoring_enabled: true,
        is_system: false,
        health_status: 'config_error',
        last_response_time_ms: null,
        last_checked_at: new Date().toISOString(),
        next_expected_at: new Date(Date.now() + 86400000).toISOString(),
        last_error_message: 'Table not found in schema cache',
      }
    );

    const delivery = await sendDailyOverallSummaryReport();
    expect(delivery.sent).toBe(true);
    expect(delivery.recipient).toBe('admin@example.com');
    expect(delivery.hasDedicatedReportSender).toBe(true);
    expect(dbState.sentReportEmails).toHaveLength(1);
    expect(dbState.sentReportEmails[0].from).toBe('reports@example.com');
    expect(dbState.sentReportEmails[0].to).toEqual(['admin@example.com']);
    expect(dbState.sentReportEmails[0].subject).toContain('1 Attention / 1 Healthy');
    expect(dbState.sentReportEmails[0].text).toContain('Staging DB');
    expect(dbState.sentReportEmails[0].text).toContain('Requiring Attention: 1');
  });

  it('dispatches monitoring at configured check time, sends report once at configured report time, and prevents duplicates', async () => {
    const { dispatchScheduledAutoTasks } = await import('@/lib/monitoring/dispatcher');

    dbState.settings[0] = {
      id: 1,
      default_monitoring_frequency: 'daily',
      monitoring_timeout_ms: 2000,
      history_retention_days: 90,
      timezone: 'Asia/Kolkata',
      monitoring_run_time: '02:00',
      daily_report_time: '08:00',
      last_daily_report_date: null,
      theme: 'light',
      updated_at: new Date().toISOString(),
    };

    // 02:03 AM IST on Dec 10, 2026 -> checks run, report waits for 08:00 AM IST
    const twoAmIst = new Date('2026-12-09T20:33:00.000Z');
    const first = await dispatchScheduledAutoTasks(twoAmIst);
    expect(first.ok).toBe(true);
    expect(first.checksTriggered).toBe(true);
    expect(first.reportTriggered).toBe(false);
    expect(dbState.sentReportEmails).toHaveLength(0);
    for (const run of dbState.schedulerRuns) {
      run.started_at = twoAmIst.toISOString();
    }

    // 07:45 AM IST on Dec 10, 2026 -> neither reruns checks nor sends report early
    const beforeEightAmIst = new Date('2026-12-10T02:15:00.000Z');
    const mid = await dispatchScheduledAutoTasks(beforeEightAmIst);
    expect(mid.checksTriggered).toBe(false);
    expect(mid.reportTriggered).toBe(false);

    // 08:03 AM IST on Dec 10, 2026 -> report sends once
    const eightAmIst = new Date('2026-12-10T02:33:00.000Z');
    const reportPass = await dispatchScheduledAutoTasks(eightAmIst);
    expect(reportPass.ok).toBe(true);
    expect(reportPass.checksTriggered).toBe(false);
    expect(reportPass.reportTriggered).toBe(true);
    expect(dbState.sentReportEmails).toHaveLength(1);

    // 08:18 AM IST on Dec 10, 2026 -> duplicate report suppressed
    const repeatPass = await dispatchScheduledAutoTasks(new Date('2026-12-10T02:48:00.000Z'));
    expect(repeatPass.checksTriggered).toBe(false);
    expect(repeatPass.reportTriggered).toBe(false);
    expect(dbState.sentReportEmails).toHaveLength(1);
  });
});

