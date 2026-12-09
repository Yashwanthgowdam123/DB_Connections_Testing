'use client';

import * as React from 'react';
import { CheckCircle2, ShieldAlert, Wifi } from 'lucide-react';
import { toast } from 'sonner';
import { useApp } from '@/components/providers';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input, Label, Select, Textarea } from '@/components/ui/input';
import { StatusIndicator } from '@/components/ui/status-indicator';
import type {
  HealthStatus,
  MonitoringFrequency,
  SupabaseAccountDTO,
  SupabaseProjectDTO,
} from '@/types';

interface ProjectFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accounts: SupabaseAccountDTO[];
  editingProject: SupabaseProjectDTO | null;
  defaultFrequency: MonitoringFrequency;
  onSaved: () => Promise<void> | void;
}

export function ProjectFormDialog({
  open,
  onOpenChange,
  accounts,
  editingProject,
  defaultFrequency,
  onSaved,
}: ProjectFormDialogProps) {
  const { apiFetch } = useApp();

  const [accountId, setAccountId] = React.useState('');
  const [name, setName] = React.useState('');
  const [projectUrl, setProjectUrl] = React.useState('');
  const [anonKey, setAnonKey] = React.useState('');
  const [serviceRoleKey, setServiceRoleKey] = React.useState('');
  const [clearServiceRoleKey, setClearServiceRoleKey] = React.useState(false);
  const [useServiceRoleFallback, setUseServiceRoleFallback] = React.useState(false);
  const [description, setDescription] = React.useState('');
  const [monitoringTable, setMonitoringTable] = React.useState('');
  const [monitoringFrequency, setMonitoringFrequency] =
    React.useState<MonitoringFrequency>('twice_weekly');
  const [monitoringEnabled, setMonitoringEnabled] = React.useState(true);

  const [saving, setSaving] = React.useState(false);
  const [testing, setTesting] = React.useState(false);
  const [testResult, setTestResult] = React.useState<{
    status: HealthStatus;
    responseTimeMs: number | null;
    totalRecords?: number | null;
    monitoringTable?: string;
    errorMessage: string | null;
  } | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setTestResult(null);
    setClearServiceRoleKey(false);

    if (editingProject) {
      setAccountId(editingProject.accountId ?? accounts[0]?.id ?? '');
      setName(editingProject.name);
      setProjectUrl(editingProject.projectUrl);
      setAnonKey('');
      setServiceRoleKey('');
      setUseServiceRoleFallback(editingProject.useServiceRoleFallback);
      setDescription(editingProject.description);
      setMonitoringTable(editingProject.monitoringTable);
      setMonitoringFrequency(editingProject.monitoringFrequency);
      setMonitoringEnabled(editingProject.monitoringEnabled);
    } else {
      setAccountId(accounts[0]?.id ?? '');
      setName('');
      setProjectUrl('');
      setAnonKey('');
      setServiceRoleKey('');
      setUseServiceRoleFallback(false);
      setDescription('');
      setMonitoringTable('');
      setMonitoringFrequency(defaultFrequency);
      setMonitoringEnabled(true);
    }
  }, [open, editingProject, accounts, defaultFrequency]);

  const isSystem = Boolean(editingProject?.isSystem);

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);

    try {
      const endpoint = editingProject
        ? `/api/projects/${editingProject.id}/test`
        : '/api/projects/test';

      const payload = editingProject
        ? {
            ...(isSystem ? {} : { projectUrl }),
            ...(anonKey.trim().length > 0 ? { apiKey: anonKey.trim() } : {}),
            monitoringTable: monitoringTable.trim(),
          }
        : {
            projectUrl: projectUrl.trim(),
            apiKey: anonKey.trim(),
            monitoringTable: monitoringTable.trim(),
          };

      const res = await apiFetch(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'Connection test could not be executed.');
        return;
      }

      setTestResult(data.result);
      if (data.result.status === 'healthy') {
        const countLabel =
          typeof data.result.totalRecords === 'number'
            ? ` · ${data.result.totalRecords.toLocaleString()} total record(s)`
            : '';
        toast.success(`Connection verified (${data.result.responseTimeMs} ms)${countLabel}.`);
      } else {
        toast.warning(data.result.errorMessage ?? `Check returned ${data.result.status}.`);
      }
    } catch {
      toast.error('Failed to test database connection.');
    } finally {
      setTesting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);

    try {
      if (editingProject) {
        const body = isSystem
          ? {
              description,
              monitoringTable: monitoringTable.trim(),
              monitoringFrequency,
              monitoringEnabled,
            }
          : {
              accountId,
              name,
              projectUrl,
              ...(anonKey.trim() ? { anonKey: anonKey.trim() } : {}),
              ...(serviceRoleKey.trim() ? { serviceRoleKey: serviceRoleKey.trim() } : {}),
              ...(clearServiceRoleKey ? { clearServiceRoleKey: true } : {}),
              useServiceRoleFallback,
              description,
              monitoringTable: monitoringTable.trim(),
              monitoringFrequency,
              monitoringEnabled,
            };

        const res = await apiFetch(`/api/projects/${editingProject.id}`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        });
        const data = await res.json();
        if (!res.ok) {
          toast.error(data.error ?? 'Failed to update project.');
          return;
        }
        toast.success('Project configuration updated.');
      } else {
        const res = await apiFetch('/api/projects', {
          method: 'POST',
          body: JSON.stringify({
            accountId,
            name,
            projectUrl,
            anonKey: anonKey.trim(),
            serviceRoleKey: serviceRoleKey.trim(),
            useServiceRoleFallback,
            description,
            monitoringTable: monitoringTable.trim(),
            monitoringFrequency,
            monitoringEnabled,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          toast.error(data.error ?? 'Failed to register project.');
          return;
        }
        toast.success('Supabase project registered for monitoring.');
      }

      onOpenChange(false);
      await onSaved();
    } catch {
      toast.error('Network error while saving project.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        editingProject
          ? isSystem
            ? 'Configure Application Database Self-Monitoring'
            : `Edit Project: ${editingProject.name}`
          : 'Register Supabase Project'
      }
      description={
        isSystem
          ? 'System-managed self-monitoring uses the existing application database credentials without duplicating secrets.'
          : 'Credentials are encrypted on the server using AES-256-GCM before storage.'
      }
      maxWidthClassName="max-w-2xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {!isSystem && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="proj-account">Linked Supabase Account</Label>
              <Select
                id="proj-account"
                required
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.displayName} ({acc.linkedEmail})
                  </option>
                ))}
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="proj-name">Project Name</Label>
              <Input
                id="proj-name"
                required
                placeholder="Portfolio App DB"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
          </div>
        )}

        {!isSystem && (
          <div className="space-y-1.5">
            <Label htmlFor="proj-url">Project URL (HTTPS Supabase Domain Only)</Label>
            <Input
              id="proj-url"
              type="url"
              required
              placeholder="https://your-project-ref.supabase.co"
              value={projectUrl}
              onChange={(e) => setProjectUrl(e.target.value)}
              className="font-mono text-xs"
            />
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="proj-table">Existing Monitoring Table</Label>
            <Input
              id="proj-table"
              required
              placeholder="e.g. profiles or app_settings"
              value={monitoringTable}
              onChange={(e) => setMonitoringTable(e.target.value)}
              className="font-mono text-xs"
            />
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Select an existing table readable by the configured key. No tables are ever created automatically.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="proj-freq">Monitoring Frequency</Label>
            <Select
              id="proj-freq"
              value={monitoringFrequency}
              onChange={(e) => setMonitoringFrequency(e.target.value as MonitoringFrequency)}
            >
              <option value="twice_weekly">Twice a week — Mon & Thu (Default)</option>
              <option value="every_two_days">Every two days</option>
              <option value="daily">Daily (Recommended for active keep-alive)</option>
            </Select>
          </div>
        </div>

        {!isSystem && (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="proj-anon">
                Public Anon Key{' '}
                {editingProject?.hasAnonKey && (
                  <span className="font-mono text-slate-400">(stored: {editingProject.maskedAnonKey})</span>
                )}
              </Label>
              <Input
                id="proj-anon"
                type="password"
                autoComplete="off"
                required={!editingProject}
                placeholder={
                  editingProject
                    ? 'Leave blank to keep existing encrypted key, or paste new anon key'
                    : 'Paste project public anon key'
                }
                value={anonKey}
                onChange={(e) => setAnonKey(e.target.value)}
                className="font-mono text-xs"
              />
            </div>

            <div className="space-y-2 rounded-md border border-slate-200 dark:border-slate-800 p-4 bg-slate-50/70 dark:bg-slate-950/60">
              <div className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300">
                <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <span>
                  Prefer the public anon key wherever possible. Service role keys bypass Row Level
                  Security and are only needed if no table permits anon read-only access.
                </span>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="proj-srk">
                  Service Role Key (Optional){' '}
                  {editingProject?.hasServiceRoleKey && (
                    <span className="font-mono text-slate-400">
                      (stored: {editingProject.maskedServiceRoleKey})
                    </span>
                  )}
                </Label>
                <Input
                  id="proj-srk"
                  type="password"
                  autoComplete="off"
                  placeholder={
                    editingProject?.hasServiceRoleKey
                      ? 'Leave blank to keep existing key, or paste replacement'
                      : 'Optional service role key'
                  }
                  value={serviceRoleKey}
                  onChange={(e) => {
                    setServiceRoleKey(e.target.value);
                    if (e.target.value) setClearServiceRoleKey(false);
                  }}
                  className="font-mono text-xs"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useServiceRoleFallback}
                    onChange={(e) => setUseServiceRoleFallback(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>Enable service role fallback only when anon query is blocked by RLS</span>
                </label>

                {editingProject?.hasServiceRoleKey && (
                  <label className="inline-flex items-center gap-2 text-xs text-red-600 dark:text-red-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={clearServiceRoleKey}
                      onChange={(e) => setClearServiceRoleKey(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <span>Remove stored service role key</span>
                  </label>
                )}
              </div>
            </div>
          </>
        )}

        <div className="space-y-1.5">
          <Label htmlFor="proj-desc">Description</Label>
          <Textarea
            id="proj-desc"
            placeholder="Optional notes about this Supabase project"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={monitoringEnabled}
            onChange={(e) => setMonitoringEnabled(e.target.checked)}
            className="rounded border-slate-300"
          />
          <span>Enable periodic read-only monitoring for this project</span>
        </label>

        {testResult && (
          <div className="rounded-md border border-slate-200 dark:border-slate-800 px-4 py-3 text-xs flex items-start justify-between gap-4 bg-slate-50 dark:bg-slate-950">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <StatusIndicator status={testResult.status} />
                {testResult.responseTimeMs !== null && (
                  <span className="font-mono tabular-nums text-slate-500">
                    · {testResult.responseTimeMs} ms
                  </span>
                )}
              </div>
              {testResult.status === 'healthy' && (
                <p className="text-emerald-700 dark:text-emerald-400 font-medium tabular-nums">
                  Table{' '}
                  <span className="font-mono">
                    {testResult.monitoringTable || monitoringTable.trim()}
                  </span>
                  :{' '}
                  {typeof testResult.totalRecords === 'number'
                    ? `${testResult.totalRecords.toLocaleString()} total ${
                        testResult.totalRecords === 1 ? 'record' : 'records'
                      }`
                    : 'Query succeeded (exact row count unavailable)'}
                </p>
              )}
              {testResult.errorMessage && (
                <p className="text-slate-600 dark:text-slate-300">{testResult.errorMessage}</p>
              )}
            </div>
            {testResult.status === 'healthy' && (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            )}
          </div>
        )}

        <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <Button
            type="button"
            variant="outline"
            className="w-full sm:w-auto"
            onClick={handleTestConnection}
            disabled={testing || (!isSystem && (!projectUrl || !monitoringTable || (!editingProject && !anonKey)))}
          >
            <Wifi className="w-4 h-4" aria-hidden="true" />
            <span>{testing ? 'Testing...' : 'Test Connection'}</span>
          </Button>

          <div className="flex flex-wrap-reverse sm:flex-row items-center justify-end gap-2.5 sm:gap-3">
            <Button type="button" variant="outline" className="flex-1 sm:flex-initial" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="accent" className="flex-1 sm:flex-initial" disabled={saving}>
              {saving ? 'Saving...' : editingProject ? 'Save Changes' : 'Register Project'}
            </Button>
          </div>
        </div>
      </form>
    </Dialog>
  );
}
