'use client';

import * as React from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  ArrowUpDown,
  FolderKanban,
  History,
  Pencil,
  Play,
  Plus,
  Power,
  Search,
  Trash2,
  Wifi,
} from 'lucide-react';
import { toast } from 'sonner';
import { AppShell } from '@/components/layout/app-shell';
import { ProjectFormDialog } from '@/components/projects/project-form-dialog';
import { useApp } from '@/components/providers';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { Skeleton, StatusIndicator } from '@/components/ui/status-indicator';
import { formatDurationMs, formatFrequencyLabel, formatTimestamp } from '@/lib/utils';
import type {
  HealthStatus,
  MonitoringFrequency,
  SupabaseAccountDTO,
  SupabaseProjectDTO,
} from '@/types';

type SortField = 'name' | 'healthStatus' | 'lastResponseTimeMs' | 'lastSuccessfulAt' | 'nextExpectedAt';

export default function ProjectsPage() {
  return (
    <React.Suspense fallback={<div className="p-8 text-sm text-slate-500">Loading projects...</div>}>
      <ProjectsPageInner />
    </React.Suspense>
  );
}

function ProjectsPageInner() {
  const searchParams = useSearchParams();
  const initialAccountId = searchParams.get('accountId') ?? '';
  const { apiFetch } = useApp();

  const [projects, setProjects] = React.useState<SupabaseProjectDTO[]>([]);
  const [accounts, setAccounts] = React.useState<SupabaseAccountDTO[]>([]);
  const [defaultFrequency, setDefaultFrequency] =
    React.useState<MonitoringFrequency>('twice_weekly');
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  // Filters, sorting, pagination
  const [search, setSearch] = React.useState('');
  const [accountFilter, setAccountFilter] = React.useState(initialAccountId);
  const [statusFilter, setStatusFilter] = React.useState<string>('all');
  const [monitoringFilter, setMonitoringFilter] = React.useState<'all' | 'enabled' | 'disabled'>('all');
  const [sortField, setSortField] = React.useState<SortField>('name');
  const [sortAsc, setSortAsc] = React.useState(true);
  const [page, setPage] = React.useState(1);
  const pageSize = 10;

  // Modals & row action spinners
  const [formOpen, setFormOpen] = React.useState(false);
  const [editingProject, setEditingProject] = React.useState<SupabaseProjectDTO | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<SupabaseProjectDTO | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  const [busyProjectId, setBusyProjectId] = React.useState<string | null>(null);
  const [lastTestByProject, setLastTestByProject] = React.useState<
    Record<
      string,
      {
        totalRecords: number | null;
        responseTimeMs: number | null;
        monitoringTable: string;
      }
    >
  >({});

  const loadData = React.useCallback(async () => {
    setError(null);
    try {
      const [projRes, accRes, setRes] = await Promise.all([
        fetch('/api/projects', { cache: 'no-store' }),
        fetch('/api/accounts', { cache: 'no-store' }),
        fetch('/api/settings', { cache: 'no-store' }),
      ]);

      const projJson = await projRes.json();
      const accJson = await accRes.json();
      const setJson = await setRes.json();

      if (!projRes.ok) {
        setError(projJson.error ?? 'Failed to load projects.');
        return;
      }

      setProjects(projJson.projects ?? []);
      setAccounts(accJson.accounts ?? []);
      if (setJson.settings?.defaultMonitoringFrequency) {
        setDefaultFrequency(setJson.settings.defaultMonitoringFrequency);
      }
    } catch {
      setError('Unable to load monitored projects.');
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredProjects = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = projects.filter((p) => {
      if (accountFilter && p.accountId !== accountFilter) return false;
      if (statusFilter !== 'all' && p.healthStatus !== statusFilter) return false;
      if (monitoringFilter === 'enabled' && !p.monitoringEnabled) return false;
      if (monitoringFilter === 'disabled' && p.monitoringEnabled) return false;
      if (q) {
        const hay = `${p.name} ${p.projectUrl} ${p.accountEmail ?? ''} ${p.monitoringTable}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      // Keep system project pinned first when sorting by name ascending
      if (sortField === 'name' && sortAsc && a.isSystem !== b.isSystem) {
        return a.isSystem ? -1 : 1;
      }
      let cmp = 0;
      if (sortField === 'name') {
        cmp = a.name.localeCompare(b.name);
      } else if (sortField === 'healthStatus') {
        cmp = a.healthStatus.localeCompare(b.healthStatus);
      } else if (sortField === 'lastResponseTimeMs') {
        cmp = (a.lastResponseTimeMs ?? Number.MAX_SAFE_INTEGER) - (b.lastResponseTimeMs ?? Number.MAX_SAFE_INTEGER);
      } else if (sortField === 'lastSuccessfulAt') {
        cmp = (a.lastSuccessfulAt ?? '').localeCompare(b.lastSuccessfulAt ?? '');
      } else if (sortField === 'nextExpectedAt') {
        cmp = (a.nextExpectedAt ?? '').localeCompare(b.nextExpectedAt ?? '');
      }
      return sortAsc ? cmp : -cmp;
    });

    return list;
  }, [projects, search, accountFilter, statusFilter, monitoringFilter, sortField, sortAsc]);

  const totalPages = Math.max(1, Math.ceil(filteredProjects.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const paginatedProjects = filteredProjects.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize
  );

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortAsc((prev) => !prev);
    } else {
      setSortField(field);
      setSortAsc(true);
    }
  };

  const handleTestProject = async (project: SupabaseProjectDTO) => {
    setBusyProjectId(project.id);
    try {
      const res = await apiFetch(`/api/projects/${project.id}/test`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'Connection test failed.');
        return;
      }
      if (data.result.status === 'healthy') {
        const table = data.result.monitoringTable || project.monitoringTable;
        const totalRecords =
          typeof data.result.totalRecords === 'number' ? data.result.totalRecords : null;
        setLastTestByProject((prev) => ({
          ...prev,
          [project.id]: {
            totalRecords,
            responseTimeMs: data.result.responseTimeMs ?? null,
            monitoringTable: table,
          },
        }));
        const countPart =
          totalRecords !== null
            ? ` · ${totalRecords.toLocaleString()} total ${
                totalRecords === 1 ? 'record' : 'records'
              } in ${table}`
            : '';
        toast.success(
          `${project.name}: connection verified (${data.result.responseTimeMs} ms)${countPart}.`
        );
      } else {
        setLastTestByProject((prev) => {
          const next = { ...prev };
          delete next[project.id];
          return next;
        });
        toast.warning(
          `${project.name}: ${data.result.errorMessage ?? data.result.status}`
        );
      }
    } catch {
      toast.error('Failed to test connection.');
    } finally {
      setBusyProjectId(null);
    }
  };

  const handleCheckProject = async (project: SupabaseProjectDTO) => {
    setBusyProjectId(project.id);
    try {
      const res = await apiFetch(`/api/projects/${project.id}/check`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'Health check failed.');
        return;
      }
      if (data.outcome.status === 'healthy') {
        const countPart =
          typeof data.outcome.recordCount === 'number'
            ? ` · ${data.outcome.recordCount.toLocaleString()} ${
                data.outcome.recordCount === 1 ? 'record' : 'records'
              }`
            : '';
        toast.success(
          `${project.name}: healthy (${data.outcome.responseTimeMs} ms${countPart}).`
        );
      } else {
        toast.warning(
          `${project.name}: ${data.outcome.errorMessage ?? data.outcome.status}`
        );
      }
      await loadData();
    } catch {
      toast.error('Failed to run health check.');
    } finally {
      setBusyProjectId(null);
    }
  };

  const handleToggleMonitoring = async (project: SupabaseProjectDTO) => {
    setBusyProjectId(project.id);
    try {
      const res = await apiFetch(`/api/projects/${project.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ monitoringEnabled: !project.monitoringEnabled }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'Failed to update monitoring status.');
        return;
      }
      toast.success(
        `${project.name}: monitoring ${!project.monitoringEnabled ? 'enabled' : 'disabled'}.`
      );
      await loadData();
    } catch {
      toast.error('Unable to toggle monitoring.');
    } finally {
      setBusyProjectId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await apiFetch(`/api/projects/${deleteTarget.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'Failed to remove project.');
        return;
      }
      toast.success(`"${deleteTarget.name}" removed from monitoring.`);
      setDeleteTarget(null);
      await loadData();
    } catch {
      toast.error('Failed to remove project.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <AppShell
      title="Projects"
      headerAction={
        <Button
          type="button"
          variant="accent"
          size="sm"
          onClick={() => {
            if (accounts.length === 0) {
              toast.info('Register a Supabase account first before adding an external project.');
              return;
            }
            setEditingProject(null);
            setFormOpen(true);
          }}
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          <span>Add Project</span>
        </Button>
      }
    >
      <div className="space-y-6">
        {/* Filters Bar */}
        <Card>
          <CardContent className="p-3.5 sm:p-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
              <div className="relative">
                <Search
                  className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none"
                  aria-hidden="true"
                />
                <Input
                  placeholder="Search name, URL, email, table..."
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  className="pl-9"
                />
              </div>

              <Select
                aria-label="Filter by Supabase account"
                value={accountFilter}
                onChange={(e) => {
                  setAccountFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All Supabase Accounts</option>
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.displayName} ({acc.linkedEmail})
                  </option>
                ))}
              </Select>

              <Select
                aria-label="Filter by health status"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="all">All Health Statuses</option>
                {(
                  [
                    'healthy',
                    'unreachable',
                    'auth_failed',
                    'permission_denied',
                    'config_error',
                    'possibly_paused',
                    'pending',
                    'disabled',
                    'unknown',
                  ] as HealthStatus[]
                ).map((st) => (
                  <option key={st} value={st}>
                    {st.replace('_', ' ')}
                  </option>
                ))}
              </Select>

              <Select
                aria-label="Filter by monitoring state"
                value={monitoringFilter}
                onChange={(e) => {
                  setMonitoringFilter(e.target.value as 'all' | 'enabled' | 'disabled');
                  setPage(1);
                }}
              >
                <option value="all">All Monitoring States</option>
                <option value="enabled">Monitoring Enabled</option>
                <option value="disabled">Monitoring Disabled</option>
              </Select>
            </div>
          </CardContent>
        </Card>

        {error && (
          <div
            role="alert"
            className="rounded-md border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300"
          >
            {error}
          </div>
        )}

        <Card>
          <CardContent className="p-0">
            {loading ? (
              <div className="p-6 space-y-3">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : paginatedProjects.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-md bg-slate-100 dark:bg-slate-800 text-slate-500">
                  <FolderKanban className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="space-y-1">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    No matching projects found
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Adjust your search filters or register a new Supabase project for monitoring.
                  </p>
                </div>
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[920px] text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                        <th className="py-3 pl-6 pr-3">
                          <button
                            type="button"
                            onClick={() => toggleSort('name')}
                            className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                          >
                            Project Name
                            <ArrowUpDown className="w-3 h-3" />
                          </button>
                        </th>
                        <th className="py-3 px-3">Linked Account</th>
                        <th className="py-3 px-3">
                          <button
                            type="button"
                            onClick={() => toggleSort('healthStatus')}
                            className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                          >
                            Health Status
                            <ArrowUpDown className="w-3 h-3" />
                          </button>
                        </th>
                        <th className="py-3 px-3">Monitoring</th>
                        <th className="py-3 px-3 text-right">Records</th>
                        <th className="py-3 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => toggleSort('lastResponseTimeMs')}
                            className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                          >
                            Response Time
                            <ArrowUpDown className="w-3 h-3" />
                          </button>
                        </th>
                        <th className="py-3 px-3">Last Successful</th>
                        <th className="py-3 px-3">Next Expected</th>
                        <th className="py-3 px-3">Frequency</th>
                        <th className="py-3 pl-3 pr-6 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                      {paginatedProjects.map((project) => {
                        const busy = busyProjectId === project.id;
                        return (
                          <tr
                            key={project.id}
                            className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                          >
                            <td className="py-3.5 pl-6 pr-3 min-w-[180px]">
                              <div className="font-medium text-sm text-slate-900 dark:text-slate-100">
                                {project.name}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate max-w-[220px]">
                                {project.isSystem ? 'Self-monitored' : project.projectUrl} ·{' '}
                                {project.monitoringTable}
                              </div>
                              {lastTestByProject[project.id] && (
                                <div className="mt-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400 tabular-nums">
                                  Test passed:{' '}
                                  {lastTestByProject[project.id].totalRecords !== null
                                    ? `${lastTestByProject[project.id].totalRecords!.toLocaleString()} total ${
                                        lastTestByProject[project.id].totalRecords === 1
                                          ? 'record'
                                          : 'records'
                                      }`
                                    : 'verified'}{' '}
                                  ({lastTestByProject[project.id].responseTimeMs ?? '—'} ms)
                                </div>
                              )}
                            </td>
                            <td className="py-3.5 px-3 text-slate-600 dark:text-slate-300 font-mono">
                              {project.accountEmail ?? '—'}
                            </td>
                            <td className="py-3.5 px-3">
                              <StatusIndicator status={project.healthStatus} />
                              {project.lastErrorMessage && (
                                <p className="mt-1 text-[11px] text-red-600 dark:text-red-400 max-w-[200px] truncate">
                                  {project.lastErrorMessage}
                                </p>
                              )}
                            </td>
                            <td className="py-3.5 px-3 text-slate-700 dark:text-slate-300">
                              {project.monitoringEnabled ? 'Enabled' : 'Disabled'}
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {(() => {
                                const displayCount =
                                  lastTestByProject[project.id]?.totalRecords ?? project.lastRecordCount;
                                return typeof displayCount === 'number'
                                  ? displayCount.toLocaleString()
                                  : '—';
                              })()}
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {formatDurationMs(project.lastResponseTimeMs)}
                            </td>
                            <td className="py-3.5 px-3 tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {formatTimestamp(project.lastSuccessfulAt)}
                            </td>
                            <td className="py-3.5 px-3 tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {project.monitoringEnabled
                                ? formatTimestamp(project.nextExpectedAt)
                                : 'Paused'}
                            </td>
                            <td className="py-3.5 px-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                              {formatFrequencyLabel(project.monitoringFrequency)}
                            </td>
                            <td className="py-3.5 pl-3 pr-6 text-right">
                              <div className="inline-flex items-center gap-1">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  disabled={busy}
                                  title="Test Connection"
                                  aria-label={`Test connection for ${project.name}`}
                                  onClick={() => void handleTestProject(project)}
                                >
                                  <Wifi className="w-3.5 h-3.5" />
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  disabled={busy}
                                  title="Run Health Check"
                                  aria-label={`Run health check for ${project.name}`}
                                  onClick={() => void handleCheckProject(project)}
                                >
                                  <Play className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  disabled={busy}
                                  title={
                                    project.monitoringEnabled
                                      ? 'Disable Monitoring'
                                      : 'Enable Monitoring'
                                  }
                                  aria-label={`Toggle monitoring for ${project.name}`}
                                  onClick={() => void handleToggleMonitoring(project)}
                                >
                                  <Power
                                    className={`w-3.5 h-3.5 ${
                                      project.monitoringEnabled
                                        ? 'text-emerald-600'
                                        : 'text-slate-400'
                                    }`}
                                  />
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  title="Edit Project & Credentials"
                                  aria-label={`Edit ${project.name}`}
                                  onClick={() => {
                                    setEditingProject(project);
                                    setFormOpen(true);
                                  }}
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </Button>
                                <Link
                                  href={`/history?projectId=${project.id}`}
                                  title="View Execution History"
                                  aria-label={`View execution history for ${project.name}`}
                                  className="inline-flex items-center justify-center h-9 w-9 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                                >
                                  <History className="w-3.5 h-3.5" />
                                </Link>
                                {!project.isSystem && (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    title="Remove Project from Monitoring"
                                    aria-label={`Remove ${project.name}`}
                                    className="text-red-600 hover:text-red-700 dark:text-red-400"
                                    onClick={() => setDeleteTarget(project)}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </Button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="px-4 sm:px-6 py-3.5 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row flex-wrap sm:items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
                  <span className="tabular-nums">
                    Showing {(currentPage - 1) * pageSize + 1}–
                    {Math.min(currentPage * pageSize, filteredProjects.length)} of{' '}
                    {filteredProjects.length} projects
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={currentPage <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </Button>
                    <span className="tabular-nums">
                      Page {currentPage} of {totalPages}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={currentPage >= totalPages}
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

      <ProjectFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        accounts={accounts}
        editingProject={editingProject}
        defaultFrequency={defaultFrequency}
        onSaved={loadData}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Remove Project from Monitoring"
        description={
          deleteTarget
            ? `Remove "${deleteTarget.name}" from Supabase Health Monitor? This only removes monitoring configuration and execution logs from this application — it will never delete or modify your actual Supabase project or database.`
            : ''
        }
        confirmLabel="Remove from Monitor"
        destructive
        loading={deleting}
        onConfirm={handleConfirmDelete}
      />
    </AppShell>
  );
}
