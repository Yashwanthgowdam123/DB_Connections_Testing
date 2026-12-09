import { NextRequest, NextResponse } from 'next/server';
import { requireApiSession } from '@/lib/auth/session';
import { getAppSupabaseClient } from '@/lib/supabase/server';
import { uuidParamSchema } from '@/lib/validation/schemas';
import type { ExecutionType, HealthStatus, MonitoringLogDTO } from '@/types';

const ALLOWED_STATUSES: ReadonlySet<string> = new Set([
  'healthy',
  'unreachable',
  'auth_failed',
  'permission_denied',
  'config_error',
  'possibly_paused',
  'unknown',
  'disabled',
  'pending',
]);

export function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (/^\s*[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

const CSV_SECURITY_HEADERS = {
  'Content-Type': 'text/csv; charset=utf-8',
  'Content-Disposition': 'attachment; filename="monitoring-history.csv"',
  'Cache-Control': 'no-store, no-cache, must-revalidate, private',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
} as const;

export async function GET(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(req.url);
  const projectId = searchParams.get('projectId') || '';
  const accountId = searchParams.get('accountId') || '';
  const status = searchParams.get('status') || '';
  const executionType = searchParams.get('executionType') || '';
  const dateFrom = searchParams.get('dateFrom') || '';
  const dateTo = searchParams.get('dateTo') || '';
  const format = searchParams.get('format') || 'json';
  const page = Math.max(1, Number.parseInt(searchParams.get('page') || '1', 10) || 1);
  const pageSize = Math.min(
    100,
    Math.max(1, Number.parseInt(searchParams.get('pageSize') || '20', 10) || 20)
  );

  if (projectId && !uuidParamSchema.safeParse(projectId).success) {
    return NextResponse.json({ error: 'Invalid project filter.' }, { status: 400 });
  }
  if (accountId && !uuidParamSchema.safeParse(accountId).success) {
    return NextResponse.json({ error: 'Invalid account filter.' }, { status: 400 });
  }
  if (status && !ALLOWED_STATUSES.has(status)) {
    return NextResponse.json({ error: 'Invalid status filter.' }, { status: 400 });
  }
  if (executionType && executionType !== 'scheduled' && executionType !== 'manual') {
    return NextResponse.json({ error: 'Invalid execution type filter.' }, { status: 400 });
  }
  if (format !== 'json' && format !== 'csv') {
    return NextResponse.json({ error: 'Invalid export format.' }, { status: 400 });
  }

  let parsedDateFrom: Date | null = null;
  if (dateFrom) {
    const candidate = new Date(dateFrom);
    if (Number.isNaN(candidate.getTime())) {
      return NextResponse.json({ error: 'Invalid start date filter.' }, { status: 400 });
    }
    parsedDateFrom = candidate;
  }

  let parsedDateTo: Date | null = null;
  if (dateTo) {
    const candidate = new Date(dateTo);
    if (Number.isNaN(candidate.getTime())) {
      return NextResponse.json({ error: 'Invalid end date filter.' }, { status: 400 });
    }
    if (dateTo.length === 10) {
      candidate.setUTCHours(23, 59, 59, 999);
    }
    parsedDateTo = candidate;
  }

  const supabase = getAppSupabaseClient();

  const [{ data: projects }, { data: accounts }] = await Promise.all([
    supabase.from('supabase_projects').select('id, name, account_id, is_system'),
    supabase.from('supabase_accounts').select('id, linked_email'),
  ]);

  const accountEmailById = new Map<string, string>();
  for (const acc of accounts ?? []) {
    accountEmailById.set(acc.id, acc.linked_email);
  }

  const projectMetaById = new Map<
    string,
    { name: string; accountId: string | null; accountEmail: string | null; isSystem: boolean }
  >();
  for (const proj of projects ?? []) {
    projectMetaById.set(proj.id, {
      name: proj.name,
      accountId: proj.account_id,
      accountEmail: proj.is_system
        ? 'System Managed'
        : proj.account_id
          ? accountEmailById.get(proj.account_id) ?? null
          : null,
      isSystem: Boolean(proj.is_system),
    });
  }

  let accountProjectIds: string[] | null = null;
  if (accountId) {
    accountProjectIds = (projects ?? [])
      .filter((p) => p.account_id === accountId)
      .map((p) => p.id);

    if (accountProjectIds.length === 0) {
      if (format === 'csv') {
        return new NextResponse(
          'Execution ID,Project Name,Account Email,Execution Type,Started At,Completed At,Execution Duration (ms),Response Time (ms),Record Count,Result Status,Error Code,Error Message,Retry Count\n',
          { headers: CSV_SECURITY_HEADERS }
        );
      }
      return NextResponse.json({ logs: [], total: 0, page, pageSize });
    }
  }

  let query = supabase
    .from('monitoring_logs')
    .select('*', { count: 'exact' })
    .order('started_at', { ascending: false });

  if (projectId) query = query.eq('project_id', projectId);
  if (accountProjectIds) query = query.in('project_id', accountProjectIds);
  if (status) query = query.eq('result_status', status);
  if (executionType === 'scheduled' || executionType === 'manual') {
    query = query.eq('execution_type', executionType);
  }
  if (parsedDateFrom) {
    query = query.gte('started_at', parsedDateFrom.toISOString());
  }
  if (parsedDateTo) {
    query = query.lte('started_at', parsedDateTo.toISOString());
  }

  if (format === 'csv') {
    const { data: csvRows, error: csvError } = await query.limit(5000);
    if (csvError) {
      return NextResponse.json({ error: 'Failed to export execution history.' }, { status: 500 });
    }

    const header = [
      'Execution ID',
      'Project Name',
      'Account Email',
      'Execution Type',
      'Started At',
      'Completed At',
      'Execution Duration (ms)',
      'Response Time (ms)',
      'Record Count',
      'Result Status',
      'Error Code',
      'Error Message',
      'Retry Count',
    ].join(',');

    const lines = (csvRows ?? []).map((row) => {
      const meta = projectMetaById.get(row.project_id);
      return [
        escapeCsvCell(row.id),
        escapeCsvCell(meta?.name ?? 'Removed Project'),
        escapeCsvCell(meta?.accountEmail ?? ''),
        escapeCsvCell(row.execution_type),
        escapeCsvCell(row.started_at),
        escapeCsvCell(row.completed_at),
        escapeCsvCell(row.execution_duration_ms),
        escapeCsvCell(row.response_time_ms),
        escapeCsvCell(row.record_count),
        escapeCsvCell(row.result_status),
        escapeCsvCell(row.error_code),
        escapeCsvCell(row.error_message),
        escapeCsvCell(row.retry_count),
      ].join(',');
    });

    return new NextResponse([header, ...lines].join('\n'), {
      headers: CSV_SECURITY_HEADERS,
    });
  }

  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;
  const { data: rows, count, error } = await query.range(from, to);

  if (error) {
    return NextResponse.json({ error: 'Failed to load execution history.' }, { status: 500 });
  }

  const logs: MonitoringLogDTO[] = (rows ?? []).map((row) => {
    const meta = projectMetaById.get(row.project_id);
    return {
      id: row.id,
      projectId: row.project_id,
      projectName: meta?.name ?? 'Unknown Project',
      accountEmail: meta?.accountEmail ?? null,
      isSystem: meta?.isSystem ?? false,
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

  return NextResponse.json({
    logs,
    total: count ?? 0,
    page,
    pageSize,
  });
}
