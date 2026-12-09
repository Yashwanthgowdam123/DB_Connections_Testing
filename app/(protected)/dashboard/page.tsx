'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  Info,
  Play,
  RefreshCw,
} from 'lucide-react';
import { toast } from 'sonner';
import { OverviewCharts } from '@/components/dashboard/overview-charts';
import { AppShell } from '@/components/layout/app-shell';
import { useApp } from '@/components/providers';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton, StatusIndicator } from '@/components/ui/status-indicator';
import { formatDurationMs, formatTimestamp } from '@/lib/utils';
import type { DashboardSummaryDTO } from '@/types';

const SCHEDULER_HEALTH_LABELS: Record<
  DashboardSummaryDTO['metrics']['schedulerHealth'],
  { label: string; colorClass: string }
> = {
  healthy: { label: 'Nominal', colorClass: 'text-emerald-700 dark:text-emerald-400' },
  degraded: { label: 'Attention Required', colorClass: 'text-amber-700 dark:text-amber-400' },
  failing: { label: 'Failing', colorClass: 'text-red-700 dark:text-red-400' },
  idle: { label: 'Awaiting Scheduled Run', colorClass: 'text-slate-600 dark:text-slate-400' },
};

export default function DashboardPage() {
  const { apiFetch } = useApp();
  const [data, setData] = React.useState<DashboardSummaryDTO | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [runningAll, setRunningAll] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const loadDashboard = React.useCallback(async () => {
    setError(null);
    try {
      const res = await fetch('/api/dashboard', { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? 'Failed to load dashboard metrics.');
        return;
      }
      setData(json as DashboardSummaryDTO);
    } catch {
      setError('Unable to reach the monitoring API.');
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const handleRunAllChecks = async () => {
    setRunningAll(true);
    try {
      const res = await apiFetch('/api/monitor/run', {
        method: 'POST',
        body: JSON.stringify({ mode: 'all' }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.message ?? json.error ?? 'Batch monitoring execution failed.');
      } else if (json.failedChecks > 0) {
        toast.warning(`${json.message} Table counts and statuses updated on dashboard.`);
      } else {
        toast.success(`${json.message} Table counts and statuses updated on dashboard.`);
      }
      await loadDashboard();
    } catch {
      toast.error('Failed to trigger monitoring checks.');
    } finally {
      setRunningAll(false);
    }
  };

  const tz = data?.timezone ?? 'Asia/Kolkata';

  return (
    <AppShell
      title="Overview"
      lastExecutionAt={data?.metrics.lastMonitoringExecutionAt}
      timezone={tz}
      headerAction={
        <Button
          type="button"
          variant="accent"
          size="sm"
          onClick={handleRunAllChecks}
          disabled={runningAll || loading}
        >
          {runningAll ? (
            <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>{runningAll ? 'Running Checks...' : 'Run All Checks'}</span>
        </Button>
      }
    >
      <div className="space-y-6">
        {error && (
          <div
            role="alert"
            className="rounded-md border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300 flex items-center justify-between gap-4"
          >
            <span>{error}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void loadDashboard()}>
              Retry
            </Button>
          </div>
        )}

        {/* Primary Summary Metrics */}
        <section aria-label="Monitoring summary metrics">
          {loading ? (
            <div className="grid grid-cols-1 min-[360px]:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              {Array.from({ length: 8 }).map((_, idx) => (
                <Card key={idx}>
                  <CardContent className="p-4 sm:p-5 space-y-2">
                    <Skeleton className="h-3.5 w-28" />
                    <Skeleton className="h-7 w-14" />
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 min-[360px]:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              <KpiTile label="Total Supabase Accounts" value={data?.counts.totalAccounts ?? 0} />
              <KpiTile label="Total Registered Projects" value={data?.counts.totalProjects ?? 0} />
              <KpiTile
                label="Healthy Projects"
                value={data?.counts.healthyProjects ?? 0}
                valueClass="text-emerald-700 dark:text-emerald-400"
              />
              <KpiTile
                label="Unreachable Projects"
                value={data?.counts.unreachableProjects ?? 0}
                valueClass={
                  (data?.counts.unreachableProjects ?? 0) > 0
                    ? 'text-red-700 dark:text-red-400'
                    : undefined
                }
              />
              <KpiTile
                label="Authentication Failures"
                value={data?.counts.authFailedProjects ?? 0}
                valueClass={
                  (data?.counts.authFailedProjects ?? 0) > 0
                    ? 'text-red-700 dark:text-red-400'
                    : undefined
                }
              />
              <KpiTile label="Monitoring Disabled" value={data?.counts.disabledProjects ?? 0} />
              <KpiTile
                label="Successful Checks (14d)"
                value={data?.counts.successfulChecks ?? 0}
                valueClass="text-emerald-700 dark:text-emerald-400"
              />
              <KpiTile
                label="Failed Checks (14d)"
                value={data?.counts.failedChecks ?? 0}
                valueClass={
                  (data?.counts.failedChecks ?? 0) > 0
                    ? 'text-red-700 dark:text-red-400'
                    : undefined
                }
              />
            </div>
          )}
        </section>

        {/* Operational Telemetry Strip */}
        <section aria-label="Operational telemetry">
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
            <Card>
              <CardContent className="p-4 sm:p-5">
                <p className="text-xs text-slate-500 dark:text-slate-400">Average Response Time</p>
                <p className="mt-1.5 text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {loading ? '—' : formatDurationMs(data?.metrics.averageResponseTimeMs)}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4 sm:p-5">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Last Successful Database Query
                </p>
                <p className="mt-1.5 text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {loading ? '—' : formatTimestamp(data?.metrics.lastSuccessfulQueryAt, tz)}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4 sm:p-5">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Next Scheduled Monitoring Time
                </p>
                <p className="mt-1.5 text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {loading ? '—' : formatTimestamp(data?.metrics.nextScheduledMonitoringAt, tz)}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4 sm:p-5">
                <p className="text-xs text-slate-500 dark:text-slate-400">Observed Scheduler Health</p>
                <p
                  className={`mt-1.5 text-sm font-semibold ${
                    data
                      ? SCHEDULER_HEALTH_LABELS[data.metrics.schedulerHealth].colorClass
                      : 'text-slate-700'
                  }`}
                >
                  {loading
                    ? '—'
                    : data
                      ? SCHEDULER_HEALTH_LABELS[data.metrics.schedulerHealth].label
                      : 'Unknown'}
                </p>
                {data && (
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                    {data.metrics.schedulerHealthNote}
                  </p>
                )}
              </CardContent>
            </Card>
          </div>
        </section>

        {/* Visualizations */}
        {!loading && data && <OverviewCharts trend={data.availabilityTrend} />}

        {/* Stored Table Record Counts */}
        <Card className="min-w-0">
          <CardHeader className="px-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4">
            <div className="min-w-0">
              <CardTitle>Monitored Tables &amp; Stored Record Counts</CardTitle>
              <CardDescription>
                Latest row counts verified via read-only count queries from scheduled and manual checks.
              </CardDescription>
            </div>
            {!loading && data && (
              <div className="flex items-center gap-3 shrink-0">
                <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs">
                  <span className="text-slate-500 dark:text-slate-400">Total Records: </span>
                  <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {data.counts.totalRecordsObserved.toLocaleString()}
                  </span>
                </div>
                <Link
                  href="/projects"
                  className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-1 whitespace-nowrap"
                >
                  Projects
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </div>
            )}
          </CardHeader>
          <CardContent className="p-0">
            {loading ? (
              <div className="p-4 sm:p-6 space-y-3">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : !data || data.projectRecordCounts.length === 0 ? (
              <div className="p-4 sm:p-6 text-xs text-slate-500 dark:text-slate-400">
                No projects registered yet. Add a project or click &ldquo;Run All Checks&rdquo; to store table counts.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-100 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 pl-4 sm:pl-6 pr-3">Project</th>
                      <th className="py-2.5 px-3">Table</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3 text-right">Stored Records</th>
                      <th className="py-2.5 px-3 text-right">Latency</th>
                      <th className="py-2.5 pl-3 pr-4 sm:pr-6 text-right">Last Checked</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                    {data.projectRecordCounts.map((proj) => (
                      <tr
                        key={proj.id}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                      >
                        <td className="py-2.5 pl-4 sm:pl-6 pr-3 min-w-[160px]">
                          <div className="font-medium text-slate-900 dark:text-slate-100 truncate max-w-[220px]">
                            {proj.name}
                          </div>
                          {proj.accountEmail && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[220px]">
                              {proj.accountEmail}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-700 dark:text-slate-300">
                          {proj.monitoringTable}
                        </td>
                        <td className="py-2.5 px-3">
                          <StatusIndicator status={proj.healthStatus} />
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          {typeof proj.lastRecordCount === 'number'
                            ? proj.lastRecordCount.toLocaleString()
                            : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {formatDurationMs(proj.lastResponseTimeMs)}
                        </td>
                        <td className="py-2.5 pl-3 pr-4 sm:pr-6 text-right tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {formatTimestamp(proj.lastCheckedAt, tz)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Projects Requiring Attention & Recent Executions */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 sm:gap-6">
          <Card className="min-w-0">
            <CardHeader className="px-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4">
              <div className="min-w-0">
                <CardTitle>Projects Requiring Attention</CardTitle>
                <CardDescription>
                  Enabled projects reporting connectivity, credential, or permission issues.
                </CardDescription>
              </div>
              <Link
                href="/projects"
                className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                Manage Projects
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            </CardHeader>
            <CardContent className="p-0">
              {loading ? (
                <div className="p-4 sm:p-6 space-y-3">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                </div>
              ) : !data || data.attentionProjects.length === 0 ? (
                <div className="p-4 sm:p-6 text-xs text-slate-500 dark:text-slate-400">
                  All enabled projects are healthy or awaiting their initial check.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {data.attentionProjects.map((project) => (
                    <div
                      key={project.id}
                      className="px-4 sm:px-6 py-3.5 flex flex-col min-[420px]:flex-row items-start justify-between gap-2.5 sm:gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-slate-100">
                          <AlertTriangle
                            className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0"
                            aria-hidden="true"
                          />
                          <span className="truncate">{project.name}</span>
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {project.accountEmail ?? 'Unassigned'} · Table:{' '}
                          <span className="font-mono">{project.monitoringTable}</span>
                        </p>
                        {project.lastErrorMessage && (
                          <p className="text-xs text-red-700 dark:text-red-400 line-clamp-2">
                            {project.lastErrorMessage}
                          </p>
                        )}
                      </div>
                      <StatusIndicator status={project.healthStatus} />
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="min-w-0">
            <CardHeader className="px-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4">
              <div className="min-w-0">
                <CardTitle>Recent Monitoring Executions</CardTitle>
                <CardDescription>
                  Latest read-only database probes across registered Supabase projects.
                </CardDescription>
              </div>
              <Link
                href="/history"
                className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                View Full History
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            </CardHeader>
            <CardContent className="p-0">
              {loading ? (
                <div className="p-4 sm:p-6 space-y-3">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                </div>
              ) : !data || data.recentExecutions.length === 0 ? (
                <div className="p-4 sm:p-6 text-xs text-slate-500 dark:text-slate-400">
                  No executions recorded yet. Click &ldquo;Run All Checks&rdquo; to verify connectivity.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[600px] text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-100 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                        <th className="py-2.5 pl-4 sm:pl-6 pr-3">Project</th>
                        <th className="py-2.5 px-3">Type</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-3 text-right">Records</th>
                        <th className="py-2.5 px-3 text-right">Latency</th>
                        <th className="py-2.5 pl-3 pr-4 sm:pr-6 text-right">Timestamp</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                      {data.recentExecutions.map((log) => (
                        <tr
                          key={log.id}
                          className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                        >
                          <td className="py-2.5 pl-4 sm:pl-6 pr-3 font-medium text-slate-900 dark:text-slate-100 max-w-[160px] truncate">
                            {log.projectName}
                          </td>
                          <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400 capitalize">
                            {log.executionType}
                          </td>
                          <td className="py-2.5 px-3">
                            <StatusIndicator status={log.resultStatus} />
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {typeof log.recordCount === 'number'
                              ? log.recordCount.toLocaleString()
                              : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {formatDurationMs(log.responseTimeMs)}
                          </td>
                          <td className="py-2.5 pl-3 pr-4 sm:pr-6 text-right tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            {formatTimestamp(log.startedAt, tz)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Scope & Accuracy Notice */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 sm:px-5 py-4 flex items-start gap-3 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          <Info className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            Health statuses reflect direct read-only database query connectivity observed by this monitor
            and do not represent official Supabase platform status. Periodic queries reduce inactivity
            idle periods, but do not guarantee protection against Supabase free-tier project pausing.
          </div>
        </div>
      </div>
    </AppShell>
  );
}

function KpiTile({
  label,
  value,
  valueClass,
}: {
  label: string;
  value: number;
  valueClass?: string;
}) {
  return (
    <Card>
      <CardContent className="p-4 sm:p-5">
        <p className="text-xs text-slate-500 dark:text-slate-400 leading-snug">{label}</p>
        <p
          className={`mt-2 text-2xl font-semibold font-mono tabular-nums ${
            valueClass ?? 'text-slate-900 dark:text-slate-100'
          }`}
        >
          {value}
        </p>
      </CardContent>
    </Card>
  );
}
