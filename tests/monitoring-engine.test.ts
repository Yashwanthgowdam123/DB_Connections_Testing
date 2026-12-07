import crypto from 'crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { classifyMonitoringResult } from '@/lib/monitoring/classifier';

const dbState = {
  projects: [] as Array<Record<string, unknown>>,
  logs: [] as Array<Record<string, unknown>>,
  schedulerRuns: [] as Array<Record<string, unknown>>,
  settings: [{ id: 1, default_monitoring_frequency: 'twice_weekly', monitoring_timeout_ms: 2000, history_retention_days: 90, timezone: 'Asia/Kolkata', theme: 'light', updated_at: new Date().toISOString() }] as Array<Record<string, unknown>>,
  selfCheckShouldFail: false,
  externalBehaviorByUrl: new Map<string, { error: { message: string; code?: string } | null; status: number }>(),
  simulateActiveLockConflict: false,
};

vi.mock('@/lib/supabase/server', () => ({
  getAppSupabaseClient: () => ({
    from(table: string) {
      const filters: Array<(row: Record<string, unknown>) => boolean> = [];
      let op: 'select' | 'insert' | 'update' | 'delete' | 'upsert' = 'select';
      let payload: Record<string, unknown> | null = null;
      let isProbe = false;

      const builder: Record<string, unknown> = {
        select() {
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
        neq(col: string, val: unknown) {
          filters.push((r) => r[col] !== val);
          return builder;
        },
        lt(col: string, val: string) {
          filters.push((r) => String(r[col] ?? '') < val);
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

      async function exec(): Promise<{ data: Record<string, unknown>[] | null; error: { code?: string; message?: string } | null; status?: number }> {
        if (isProbe && table === 'app_settings') {
          if (dbState.selfCheckShouldFail) {
            return {
              data: null,
              error: { code: '503', message: 'Application database unavailable' },
              status: 503,
            };
          }
          return { data: null, error: null, status: 200 };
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
          table === 'supabase_projects'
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
        select() {
          return {
            limit: async () => {
              const behavior = dbState.externalBehaviorByUrl.get(projectUrl);
              if (!behavior) return { error: null, status: 200 };
              return behavior;
            },
          };
        },
      };
    },
  }),
}));

describe('Monitoring error classification & batch execution', () => {
  beforeEach(() => {
    dbState.projects = [];
    dbState.logs = [];
    dbState.schedulerRuns = [];
    dbState.selfCheckShouldFail = false;
    dbState.simulateActiveLockConflict = false;
    dbState.externalBehaviorByUrl.clear();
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
    });
    dbState.externalBehaviorByUrl.set('https://brokenproj.supabase.co', {
      error: { message: 'Could not find the table', code: 'PGRST205' },
      status: 404,
    });

    const result = await runMonitoringBatch({ executionType: 'manual', forceAll: true });

    expect(result.ok).toBe(true);
    expect(result.selfMonitoringHealthy).toBe(true);
    expect(result.projectsChecked).toBe(3); // Application Database + 2 external
    expect(result.successfulChecks).toBe(2);
    expect(result.failedChecks).toBe(1);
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

  it('preserves PostgREST 404 missing-table errors as config_error instead of treating them as healthy', async () => {
    const { createClient } = await import('@supabase/supabase-js');
    const client = createClient('https://exampleproj.supabase.co', 'anon-key-placeholder-1234567890', {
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

    const { error, status } = await client.from('random_missing_table').select('*').limit(0);
    const classified = classifyMonitoringResult({ error, httpStatus: status });
    expect(classified.status).toBe('config_error');
    expect(classified.errorCode).toBe('PGRST205');
  });
});

