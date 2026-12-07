'use client';

import * as React from 'react';
import Link from 'next/link';
import { ExternalLink, Pencil, Plus, Trash2, Users } from 'lucide-react';
import { toast } from 'sonner';
import { AppShell } from '@/components/layout/app-shell';
import { useApp } from '@/components/providers';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import { Input, Label, Textarea } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/status-indicator';
import { formatTimestamp } from '@/lib/utils';
import type { SupabaseAccountDTO } from '@/types';

export default function AccountsPage() {
  const { apiFetch } = useApp();
  const [accounts, setAccounts] = React.useState<SupabaseAccountDTO[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const [formOpen, setFormOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<SupabaseAccountDTO | null>(null);
  const [linkedEmail, setLinkedEmail] = React.useState('');
  const [displayName, setDisplayName] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [saving, setSaving] = React.useState(false);

  const [deleteTarget, setDeleteTarget] = React.useState<SupabaseAccountDTO | null>(null);
  const [deleting, setDeleting] = React.useState(false);

  const loadAccounts = React.useCallback(async () => {
    setError(null);
    try {
      const res = await fetch('/api/accounts', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'Failed to load Supabase accounts.');
        return;
      }
      setAccounts(data.accounts ?? []);
    } catch {
      setError('Unable to load Supabase accounts.');
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadAccounts();
  }, [loadAccounts]);

  const openCreateModal = () => {
    setEditing(null);
    setLinkedEmail('');
    setDisplayName('');
    setDescription('');
    setFormOpen(true);
  };

  const openEditModal = (account: SupabaseAccountDTO) => {
    setEditing(account);
    setLinkedEmail(account.linkedEmail);
    setDisplayName(account.displayName);
    setDescription(account.description);
    setFormOpen(true);
  };

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const url = editing ? `/api/accounts/${editing.id}` : '/api/accounts';
      const method = editing ? 'PATCH' : 'POST';

      const res = await apiFetch(url, {
        method,
        body: JSON.stringify({
          linkedEmail,
          displayName,
          description,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'Failed to save account.');
        return;
      }

      toast.success(editing ? 'Account updated.' : 'Supabase account registered.');
      setFormOpen(false);
      await loadAccounts();
    } catch {
      toast.error('Network error while saving account.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await apiFetch(`/api/accounts/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'Failed to remove account.');
        return;
      }
      toast.success('Account removed.');
      setDeleteTarget(null);
      await loadAccounts();
    } catch {
      toast.error('Network error while deleting account.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <AppShell
      title="Supabase Accounts"
      headerAction={
        <Button type="button" variant="accent" size="sm" onClick={openCreateModal}>
          <Plus className="w-4 h-4" aria-hidden="true" />
          <span>Add Account</span>
        </Button>
      }
    >
      <div className="space-y-6">
        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed max-w-3xl">
          Organize your Supabase projects by the Supabase account email associated with each
          workspace. Account email addresses are stored purely as organizational metadata and are
          never used to sign into Supabase.
        </p>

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
            ) : accounts.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-md bg-slate-100 dark:bg-slate-800 text-slate-500">
                  <Users className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="space-y-1">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    No Supabase accounts registered
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                    Add your first Supabase account profile so you can group and monitor its free-tier
                    projects.
                  </p>
                </div>
                <Button type="button" variant="accent" size="sm" onClick={openCreateModal}>
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  Add First Account
                </Button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                      <th className="py-3 pl-4 sm:pl-6 pr-4">Account Name</th>
                      <th className="py-3 px-4">Linked Email</th>
                      <th className="py-3 px-4">Description</th>
                      <th className="py-3 px-4 text-right">Projects</th>
                      <th className="py-3 px-4">Created</th>
                      <th className="py-3 px-4">Updated</th>
                      <th className="py-3 pl-4 pr-4 sm:pr-6 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                    {accounts.map((account) => (
                      <tr
                        key={account.id}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                      >
                        <td className="py-3.5 pl-6 pr-4 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {account.displayName}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-xs text-slate-600 dark:text-slate-300">
                          {account.linkedEmail}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-500 dark:text-slate-400 max-w-[260px] truncate">
                          {account.description || '—'}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono text-xs tabular-nums">
                          <span className="text-slate-900 dark:text-slate-100 font-medium">
                            {account.projectCount}
                          </span>
                          {account.projectCount > 0 && (
                            <span className="text-slate-500 dark:text-slate-400">
                              {' '}
                              ({account.healthyCount} healthy)
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-xs tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {formatTimestamp(account.createdAt)}
                        </td>
                        <td className="py-3.5 px-4 text-xs tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {formatTimestamp(account.updatedAt)}
                        </td>
                        <td className="py-3.5 pl-4 pr-6 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Link
                              href={`/projects?accountId=${account.id}`}
                              className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium text-teal-700 dark:text-teal-400 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                            >
                              Projects
                              <ExternalLink className="w-3 h-3" aria-hidden="true" />
                            </Link>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              onClick={() => openEditModal(account)}
                              aria-label={`Edit ${account.displayName}`}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              onClick={() => setDeleteTarget(account)}
                              aria-label={`Remove ${account.displayName}`}
                              className="text-red-600 hover:text-red-700 dark:text-red-400"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          </div>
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

      <Dialog
        open={formOpen}
        onOpenChange={setFormOpen}
        title={editing ? 'Edit Supabase Account' : 'Add Supabase Account'}
        description="Store organizational metadata for a Supabase account workspace."
      >
        <form onSubmit={handleSaveAccount} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="acc-name">Account Display Name</Label>
            <Input
              id="acc-name"
              required
              placeholder="Personal Sandbox Account"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="acc-email">Linked Email Address</Label>
            <Input
              id="acc-email"
              type="email"
              required
              placeholder="developer@example.com"
              value={linkedEmail}
              onChange={(e) => setLinkedEmail(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="acc-desc">Description</Label>
            <Textarea
              id="acc-desc"
              placeholder="Optional notes about projects under this account"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div className="flex flex-wrap-reverse sm:flex-row items-center justify-end gap-2.5 sm:gap-3 pt-2">
            <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="accent" disabled={saving}>
              {saving ? 'Saving...' : editing ? 'Save Changes' : 'Add Account'}
            </Button>
          </div>
        </form>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Remove Supabase Account"
        description={
          deleteTarget
            ? `Remove "${deleteTarget.displayName}" (${deleteTarget.linkedEmail}) from monitoring organization? Accounts with linked projects must have those projects removed or reassigned first.`
            : ''
        }
        confirmLabel="Remove Account"
        destructive
        loading={deleting}
        onConfirm={handleConfirmDelete}
      />
    </AppShell>
  );
}
