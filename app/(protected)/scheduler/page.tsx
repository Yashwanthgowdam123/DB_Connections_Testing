'use client';

import * as React from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Info,
  Mail,
  Play,
  RefreshCw,
} from 'lucide-react';
import { toast } from 'sonner';
import { AppShell } from '@/components/layout/app-shell';
import { useApp } from '@/components/providers';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton, StatusIndicator } from '@/components/ui/status-indicator';
import { formatDurationMs, formatTimestamp } from '@/lib/utils';
import type { HealthStatus, SchedulerRunDTO } from '@/types';

interface SchedulerStatusResponse {
  schedulerHealth: 'healthy' | 'degraded' | 'failing' | 'idle';
  schedulerHealthNote: string;
  lastExecution: SchedulerRunDTO | null;
  lastScheduledExecution: SchedulerRunDTO | null;
  lastSuccessfulExecution: SchedulerRunDTO | null;
  nextExpectedExecutionAt: string;
  nextDailyReportAt?: string;
  monitoringRunTime?: string;
  dailyReportTime?: string;
  projectsDueCount: number;
  overdueCount: number;
  overdueProjects: Array<{
    id: string;
    name: string;
    nextExpectedAt: string | null;
    healthStatus: HealthStatus;
  }>;
  timezone: string;
  dailyReportSenderConfigured?: boolean;
  runs: SchedulerRunDTO[];
}

export default function SchedulerPage() {
  const { apiFetch } = useApp();
  const [data, setData] = React.useState<SchedulerStatusResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [runningMode, setRunningMode] = React.useState<'due' | 'all' | null>(null);
  const [sendingReport, setSendingReport] = React.useState(false);

  const loadStatus = React.useCallback(async () => {
    try {
      const res = await fetch('/api/monitor/status', { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error ?? 'Failed to load scheduler status.');
        return;
      }
      setData(json as SchedulerStatusResponse);
    } catch {
      toast.error('Unable to load scheduler status.');
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleManualRun = async (mode: 'due' | 'all') => {
    setRunningMode(mode);
    try {
      const res = await apiFetch('/api/monitor/run', {
        method: 'POST',
        body: JSON.stringify({ mode }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.message ?? json.error ?? 'Manual scheduler run failed.');
      } else if (json.failedChecks > 0) {
        toast.warning(json.message);
      } else {
        toast.success(json.message);
      }
      await loadStatus();
    } catch {
      toast.error('Unable to start scheduler execution.');
    } finally {
      setRunningMode(null);
    }
  };

  const handleSendDailyReport = async () => {
    setSendingReport(true);
    try {
      const res = await apiFetch('/api/monitor/report', { method: 'POST' });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error ?? 'Failed to send daily summary report.');
        return;
      }
      toast.success(json.message ?? 'Daily summary report sent to administrator email.');
    } catch {
      toast.error('Unable to deliver daily summary report.');
    } finally {
      setSendingReport(false);
    }
  };

  const tz = data?.timezone ?? 'Asia/Kolkata';

  return (
    <AppShell
      title="Scheduler"
      lastExecutionAt={data?.lastExecution?.startedAt}
      timezone={tz}
      headerAction={
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={sendingReport || runningMode !== null || loading}
            onClick={() => void handleSendDailyReport()}
          >
            {sendingReport ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Mail className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{sendingReport ? 'Sending Report...' : 'Send Daily Report'}</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={runningMode !== null || loading}
            onClick={() => void handleManualRun('due')}
          >
            {runningMode === 'due' ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <CalendarClock className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>Run Due Checks</span>
          </Button>
          <Button
            type="button"
            variant="accent"
            size="sm"
            disabled={runningMode !== null || loading}
            onClick={() => void handleManualRun('all')}
          >
            {runningMode === 'all' ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>Run All Now</span>
          </Button>
        </div>
      }
    >
      <div className="space-y-6">
        {/* Summary Metrics */}
        {loading ? (
          <div className="grid grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <Card key={i}>
                <CardContent className="p-4 sm:p-5 space-y-2">
                  <Skeleton className="h-3.5 w-28" />
                  <Skeleton className="h-6 w-24" />
                </CardContent>
              </Card>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <Card>
              <CardContent className="p-4 sm:p-5">
                <p className="text-xs text-slate-500 dark:text-slate-400">Observed Scheduler Status</p>
                <p className="mt-1.5 text-base font-semibold capitalize text-slate-900 dark:text-slate-100">
                  {data?.schedulerHealth ?? 'idle'}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {data?.schedulerHealthNote}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-5">
                <p className="text-xs text-slate-500 dark:text-slate-400">Last Scheduler Execution</p>
                <p className="mt-1.5 text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {formatTimestamp(data?.lastExecution?.startedAt, tz)}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 capitalize">
                  {data?.lastExecution ? `${data.lastExecution.executionType} · ${data.lastExecution.status.replace('_', ' ')}` : 'No runs yet'}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-5">
                <p className="text-xs text-slate-500 dark:text-slate-400">Last Successful Execution</p>
                <p className="mt-1.5 text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {formatTimestamp(data?.lastSuccessfulExecution?.startedAt, tz)}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  Duration: {formatDurationMs(data?.lastSuccessfulExecution?.durationMs)}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-5">
                <p className="text-xs text-slate-500 dark:text-slate-400">Next Scheduled Windows</p>
                <div className="mt-1.5 space-y-1 text-xs">
                  <p className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    Checks ({data?.monitoringRunTime ?? '02:00'}): {formatTimestamp(data?.nextExpectedExecutionAt, tz)}
                  </p>
                  <p className="font-medium tabular-nums text-slate-700 dark:text-slate-300">
                    Report ({data?.dailyReportTime ?? '08:00'}): {formatTimestamp(data?.nextDailyReportAt, tz)}
                  </p>
                </div>
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Editable in Settings · {tz}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-5">
                <p className="text-xs text-slate-500 dark:text-slate-400">Projects Currently Due</p>
                <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {data?.projectsDueCount ?? 0}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-5">
                <p className="text-xs text-slate-500 dark:text-slate-400">Last Run Checked / Passed</p>
                <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {data?.lastExecution
                    ? `${data.lastExecution.projectsChecked} / ${data.lastExecution.successfulChecks}`
                    : '0 / 0'}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-5">
                <p className="text-xs text-slate-500 dark:text-slate-400">Last Run Failed Checks</p>
                <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {data?.lastExecution?.failedChecks ?? 0}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-5">
                <p className="text-xs text-slate-500 dark:text-slate-400">Overdue Projects</p>
                <p
                  className={`mt-1.5 text-2xl font-semibold font-mono tabular-nums ${
                    (data?.overdueCount ?? 0) > 0
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-slate-900 dark:text-slate-100'
                  }`}
                >
                  {data?.overdueCount ?? 0}
                </p>
              </CardContent>
            </Card>
          </div>
        )}

        {/* Overdue Projects */}
        {!loading && data && data.overdueProjects.length > 0 && (
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2 text-amber-700 dark:text-amber-400">
                <AlertTriangle className="w-4 h-4" aria-hidden="true" />
                <CardTitle>Missed or Overdue Checks</CardTitle>
              </div>
              <CardDescription>
                Enabled projects whose next expected execution timestamp has passed without a recorded run.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.overdueProjects.map((proj) => (
                  <div
                    key={proj.id}
                    className="px-4 sm:px-6 py-3 flex flex-col min-[420px]:flex-row min-[420px]:items-center justify-between gap-2.5 sm:gap-4 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-sm text-slate-900 dark:text-slate-100 truncate">
                        {proj.name}
                      </p>
                      <p className="text-slate-500 dark:text-slate-400 tabular-nums">
                        Expected by: {formatTimestamp(proj.nextExpectedAt, tz)}
                      </p>
                    </div>
                    <StatusIndicator status={proj.healthStatus} />
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Batch Run History */}
        <Card>
          <CardHeader>
            <CardTitle>Batch Scheduler Runs</CardTitle>
            <CardDescription>
              History of automated GitHub Actions dispatches and manual batch runs.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {loading ? (
              <div className="p-6 space-y-3">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : !data || data.runs.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No batch scheduler runs have been recorded yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[780px] text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                      <th className="py-3 pl-6 pr-3">Run ID</th>
                      <th className="py-3 px-3">Type</th>
                      <th className="py-3 px-3">Status</th>
                      <th className="py-3 px-3 text-right">Due</th>
                      <th className="py-3 px-3 text-right">Checked</th>
                      <th className="py-3 px-3 text-right">Passed</th>
                      <th className="py-3 px-3 text-right">Failed</th>
                      <th className="py-3 px-3 text-right">Duration</th>
                      <th className="py-3 px-3">Started</th>
                      <th className="py-3 pl-3 pr-6">Summary</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                    {data.runs.map((run) => (
                      <tr key={run.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-3 pl-6 pr-3 font-mono text-[11px] text-slate-500">
                          {run.id.slice(0, 8)}
                        </td>
                        <td className="py-3 px-3 capitalize text-slate-700 dark:text-slate-300">
                          {run.executionType}
                        </td>
                        <td className="py-3 px-3 capitalize font-medium text-slate-900 dark:text-slate-100">
                          {run.status.replace('_', ' ')}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">
                          {run.projectsDue}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">
                          {run.projectsChecked}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                          {run.successfulChecks}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-red-700 dark:text-red-400">
                          {run.failedChecks}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">
                          {formatDurationMs(run.durationMs)}
                        </td>
                        <td className="py-3 px-3 tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {formatTimestamp(run.startedAt, tz)}
                        </td>
                        <td className="py-3 pl-3 pr-6 text-slate-500 dark:text-slate-400 max-w-[240px] truncate">
                          {run.errorSummary ?? 'All checks completed'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        {/* GitHub Actions Operational Guidance */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-4 flex items-start gap-3 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          <Info className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <p>
              Automated scheduling runs every 60 seconds in-process on persistent Node.js deployments, and via{' '}
              <code className="font-mono">.github/workflows/supabase-monitor.yml</code> polling every 15 minutes at
              off-peak minutes (<code className="font-mono">3,18,33,48 * * * *</code> UTC) so checks run at{' '}
              <strong>{data?.monitoringRunTime ?? '02:00'}</strong> and the daily summary report sends at{' '}
              <strong>{data?.dailyReportTime ?? '08:00'}</strong> ({tz}) to <code className="font-mono">ADMIN_EMAIL</code>{' '}
              via{' '}
              <code className="font-mono">
                {data?.dailyReportSenderConfigured
                  ? 'RESEND_FROM_ReportEMAIL'
                  : 'RESEND_FROM_EMAIL (fallback until RESEND_FROM_ReportEMAIL is set)'}
              </code>
              . You can adjust both timings anytime in <strong>Settings</strong>.
            </p>
            <p>
              For exact-minute execution on serverless hosts (avoiding GitHub Actions free-runner queue jitter), you may
              optionally configure an external cron service to call{' '}
              <code className="font-mono">GET</code> or <code className="font-mono">POST /api/monitor/run</code> with{' '}
              <code className="font-mono">Authorization: Bearer CRON_SECRET</code>. Keep your GitHub repository{' '}
              <strong>private</strong> so scheduled workflows stay active.
            </p>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
