'use client';

import * as React from 'react';
import { useSearchParams } from 'next/navigation';
import { Download, History } from 'lucide-react';
import { toast } from 'sonner';
import { AppShell } from '@/components/layout/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { Skeleton, StatusIndicator } from '@/components/ui/status-indicator';
import { formatDurationMs, formatTimestamp } from '@/lib/utils';
import type {
  HealthStatus,
  MonitoringLogDTO,
  SupabaseAccountDTO,
  SupabaseProjectDTO,
} from '@/types';

export default function HistoryPage() {
  return (
    <React.Suspense fallback={<div className="p-8 text-sm text-slate-500">Loading execution history...</div>}>
      <HistoryPageInner />
    </React.Suspense>
  );
}

function HistoryPageInner() {
  const searchParams = useSearchParams();
  const initialProjectId = searchParams.get('projectId') ?? '';

  const [logs, setLogs] = React.useState<MonitoringLogDTO[]>([]);
  const [total, setTotal] = React.useState(0);
  const [projects, setProjects] = React.useState<SupabaseProjectDTO[]>([]);
  const [accounts, setAccounts] = React.useState<SupabaseAccountDTO[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [exporting, setExporting] = React.useState(false);

  const [projectId, setProjectId] = React.useState(initialProjectId);
  const [accountId, setAccountId] = React.useState('');
  const [status, setStatus] = React.useState('');
  const [executionType, setExecutionType] = React.useState('');
  const [dateFrom, setDateFrom] = React.useState('');
  const [dateTo, setDateTo] = React.useState('');
  const [page, setPage] = React.useState(1);
  const pageSize = 20;

  React.useEffect(() => {
    void (async () => {
      try {
        const [projRes, accRes] = await Promise.all([
          fetch('/api/projects', { cache: 'no-store' }),
          fetch('/api/accounts', { cache: 'no-store' }),
        ]);
        const projJson = await projRes.json();
        const accJson = await accRes.json();
        setProjects(projJson.projects ?? []);
        setAccounts(accJson.accounts ?? []);
      } catch {
        // non-fatal filter options fetch
      }
    })();
  }, []);

  const buildQueryString = React.useCallback(
    (extra: Record<string, string | number> = {}) => {
      const params = new URLSearchParams();
      if (projectId) params.set('projectId', projectId);
      if (accountId) params.set('accountId', accountId);
      if (status) params.set('status', status);
      if (executionType) params.set('executionType', executionType);
      if (dateFrom) params.set('dateFrom', dateFrom);
      if (dateTo) params.set('dateTo', dateTo);
      for (const [k, v] of Object.entries(extra)) {
        params.set(k, String(v));
      }
      return params.toString();
    },
    [projectId, accountId, status, executionType, dateFrom, dateTo]
  );

  const loadHistory = React.useCallback(async () => {
    setLoading(true);
    try {
      const qs = buildQueryString({ page, pageSize });
      const res = await fetch(`/api/monitor/history?${qs}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'Failed to load execution history.');
        return;
      }
      setLogs(data.logs ?? []);
      setTotal(data.total ?? 0);
    } catch {
      toast.error('Unable to load execution history.');
    } finally {
      setLoading(false);
    }
  }, [buildQueryString, page]);

  React.useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const qs = buildQueryString({ format: 'csv' });
      const res = await fetch(`/api/monitor/history?${qs}`, { cache: 'no-store' });
      if (!res.ok) {
        toast.error('Failed to export CSV.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `supabase-monitoring-history-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success('Execution history exported.');
    } catch {
      toast.error('Unable to export CSV file.');
    } finally {
      setExporting(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <AppShell
      title="Execution History"
      headerAction={
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handleExportCsv}
          disabled={exporting}
        >
          <Download className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{exporting ? 'Exporting...' : 'Export CSV'}</span>
        </Button>
      }
    >
      <div className="space-y-6">
        {/* Filters */}
        <Card>
          <CardContent className="p-3.5 sm:p-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
              <Select
                aria-label="Filter by project"
                value={projectId}
                onChange={(e) => {
                  setProjectId(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All Projects</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>

              <Select
                aria-label="Filter by account"
                value={accountId}
                onChange={(e) => {
                  setAccountId(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All Accounts</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.displayName} ({a.linkedEmail})
                  </option>
                ))}
              </Select>

              <Select
                aria-label="Filter by status"
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All Statuses</option>
                {(
                  [
                    'healthy',
                    'unreachable',
                    'auth_failed',
                    'permission_denied',
                    'config_error',
                    'possibly_paused',
                    'unknown',
                  ] as HealthStatus[]
                ).map((s) => (
                  <option key={s} value={s}>
                    {s.replace('_', ' ')}
                  </option>
                ))}
              </Select>

              <Select
                aria-label="Filter by execution type"
                value={executionType}
                onChange={(e) => {
                  setExecutionType(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All Types</option>
                <option value="scheduled">Scheduled</option>
                <option value="manual">Manual</option>
              </Select>

              <Input
                type="date"
                aria-label="Start date"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setPage(1);
                }}
              />

              <Input
                type="date"
                aria-label="End date"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setPage(1);
                }}
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-0">
            {loading ? (
              <div className="p-6 space-y-3">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : logs.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-md bg-slate-100 dark:bg-slate-800 text-slate-500">
                  <History className="w-5 h-5" aria-hidden="true" />
                </div>
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  No execution logs match the active filters
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Execution logs are retained in the application database according to your retention
                  setting (default 90 days) and never touch external monitored databases.
                </p>
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[840px] text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                        <th className="py-3 pl-6 pr-3">Execution ID</th>
                        <th className="py-3 px-3">Project</th>
                        <th className="py-3 px-3">Type</th>
                        <th className="py-3 px-3">Result</th>
                        <th className="py-3 px-3 text-right">Records</th>
                        <th className="py-3 px-3 text-right">Response</th>
                        <th className="py-3 px-3 text-right">Duration</th>
                        <th className="py-3 px-3 text-right">Retries</th>
                        <th className="py-3 px-3">Started</th>
                        <th className="py-3 pl-3 pr-6">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                      {logs.map((log) => (
                        <tr
                          key={log.id}
                          className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                        >
                          <td
                            className="py-3 pl-6 pr-3 font-mono text-[11px] text-slate-500 dark:text-slate-400"
                            title={log.id}
                          >
                            {log.id.slice(0, 8)}
                          </td>
                          <td className="py-3 px-3">
                            <div className="font-medium text-slate-900 dark:text-slate-100">
                              {log.projectName}
                            </div>
                            {log.accountEmail && (
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                                {log.accountEmail}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 capitalize text-slate-600 dark:text-slate-300">
                            {log.executionType}
                          </td>
                          <td className="py-3 px-3">
                            <StatusIndicator status={log.resultStatus} />
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {typeof log.recordCount === 'number'
                              ? log.recordCount.toLocaleString()
                              : '—'}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {formatDurationMs(log.responseTimeMs)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {formatDurationMs(log.executionDurationMs)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {log.retryCount}
                          </td>
                          <td className="py-3 px-3 tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            {formatTimestamp(log.startedAt)}
                          </td>
                          <td className="py-3 pl-3 pr-6 max-w-[260px]">
                            {log.errorMessage ? (
                              <span className="text-red-700 dark:text-red-400 line-clamp-2">
                                {log.errorCode ? `${log.errorCode}: ` : ''}
                                {log.errorMessage}
                              </span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="px-4 sm:px-6 py-3.5 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row flex-wrap sm:items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
                  <span className="tabular-nums">
                    Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}{' '}
                    executions
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </Button>
                    <span className="tabular-nums">
                      Page {page} of {totalPages}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={page >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
