'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Check, Copy, KeyRound, LogOut, RefreshCw, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { AppShell } from '@/components/layout/app-shell';
import { useApp } from '@/components/providers';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Input, Label, Select } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/status-indicator';
import type { AppSettingsDTO, MonitoringFrequency, ThemePreference } from '@/types';

const COMMON_TIMEZONES = [
  'Asia/Kolkata',
  'UTC',
  'America/New_York',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Singapore',
  'Asia/Tokyo',
];

export default function SettingsPage() {
  const router = useRouter();
  const { apiFetch, setThemePreference, setCsrfTokenInMemory, refreshSession } = useApp();

  const [settings, setSettings] = React.useState<AppSettingsDTO | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);

  const [defaultFrequency, setDefaultFrequency] =
    React.useState<MonitoringFrequency>('twice_weekly');
  const [timeoutMs, setTimeoutMs] = React.useState(8000);
  const [retentionDays, setRetentionDays] = React.useState(90);
  const [timezone, setTimezone] = React.useState('Asia/Kolkata');
  const [monitoringRunTime, setMonitoringRunTime] = React.useState('02:00');
  const [dailyReportTime, setDailyReportTime] = React.useState('08:00');
  const [themePref, setThemePref] = React.useState<ThemePreference>('system');

  // Sensitive security modal
  const [securityAction, setSecurityAction] = React.useState<
    'regenerate_recovery_codes' | 'revoke_all_sessions' | null
  >(null);
  const [totpCode, setTotpCode] = React.useState('');
  const [processingSecurity, setProcessingSecurity] = React.useState(false);
  const [newRecoveryCodes, setNewRecoveryCodes] = React.useState<string[] | null>(null);
  const [copied, setCopied] = React.useState(false);

  const loadSettings = React.useCallback(async () => {
    try {
      const res = await fetch('/api/settings', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'Failed to load settings.');
        return;
      }
      const s = data.settings as AppSettingsDTO;
      setSettings(s);
      setDefaultFrequency(s.defaultMonitoringFrequency);
      setTimeoutMs(s.monitoringTimeoutMs);
      setRetentionDays(s.historyRetentionDays);
      setTimezone(s.timezone);
      setMonitoringRunTime(s.monitoringRunTime || '02:00');
      setDailyReportTime(s.dailyReportTime || '08:00');
      setThemePref(s.theme);
    } catch {
      toast.error('Unable to load application settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiFetch('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          defaultMonitoringFrequency: defaultFrequency,
          monitoringTimeoutMs: Number(timeoutMs),
          historyRetentionDays: Number(retentionDays),
          timezone,
          monitoringRunTime,
          dailyReportTime,
          theme: themePref,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'Failed to save settings.');
        return;
      }
      setSettings(data.settings);
      setThemePreference(themePref);
      toast.success('Application settings saved.');
    } catch {
      toast.error('Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmSecurityAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!securityAction) return;
    setProcessingSecurity(true);

    try {
      const res = await apiFetch('/api/settings', {
        method: 'POST',
        body: JSON.stringify({
          action: securityAction,
          totpCode: totpCode.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'Verification failed.');
        return;
      }

      if (securityAction === 'regenerate_recovery_codes' && Array.isArray(data.recoveryCodes)) {
        setNewRecoveryCodes(data.recoveryCodes);
        setSecurityAction(null);
        setTotpCode('');
        toast.success('New recovery codes generated.');
        await loadSettings();
      } else if (securityAction === 'revoke_all_sessions') {
        setSecurityAction(null);
        setCsrfTokenInMemory(null);
        await refreshSession();
        toast.success('All active sessions revoked.');
        router.replace('/login');
      }
    } catch {
      toast.error('Unable to perform security action.');
    } finally {
      setProcessingSecurity(false);
    }
  };

  const handleCopyCodes = async () => {
    if (!newRecoveryCodes) return;
    await navigator.clipboard.writeText(newRecoveryCodes.join('\n'));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <AppShell title="Settings">
      <div className="max-w-4xl space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Monitoring & Interface Preferences</CardTitle>
            <CardDescription>
              Stored securely in the application database without adding extra environment variables.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="space-y-4">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : (
              <form onSubmit={handleSaveSettings} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="settings-admin-email">Administrator Email (Read-Only)</Label>
                  <Input
                    id="settings-admin-email"
                    value={settings?.adminEmail ?? ''}
                    readOnly
                    disabled
                    className="font-mono text-xs"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="settings-freq">Default Monitoring Frequency</Label>
                    <Select
                      id="settings-freq"
                      value={defaultFrequency}
                      onChange={(e) => setDefaultFrequency(e.target.value as MonitoringFrequency)}
                    >
                      <option value="twice_weekly">Twice a week (Mon & Thu)</option>
                      <option value="every_two_days">Every two days</option>
                      <option value="daily">Daily</option>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="settings-timeout">Monitoring Timeout (ms)</Label>
                    <Input
                      id="settings-timeout"
                      type="number"
                      min={1000}
                      max={20000}
                      step={500}
                      value={timeoutMs}
                      onChange={(e) => setTimeoutMs(Number(e.target.value))}
                      className="font-mono tabular-nums"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="settings-retention">History Retention (Days)</Label>
                    <Input
                      id="settings-retention"
                      type="number"
                      min={7}
                      max={365}
                      value={retentionDays}
                      onChange={(e) => setRetentionDays(Number(e.target.value))}
                      className="font-mono tabular-nums"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="settings-timezone">Timezone</Label>
                    <Select
                      id="settings-timezone"
                      value={timezone}
                      onChange={(e) => setTimezone(e.target.value)}
                    >
                      {COMMON_TIMEZONES.map((tz) => (
                        <option key={tz} value={tz}>
                          {tz}
                        </option>
                      ))}
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="settings-theme">Theme</Label>
                    <Select
                      id="settings-theme"
                      value={themePref}
                      onChange={(e) => setThemePref(e.target.value as ThemePreference)}
                    >
                      <option value="light">Light</option>
                      <option value="dark">Dark</option>
                      <option value="system">System</option>
                    </Select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                  <div className="space-y-1.5">
                    <Label htmlFor="settings-run-time">Monitoring Check Time ({timezone})</Label>
                    <Input
                      id="settings-run-time"
                      type="time"
                      required
                      value={monitoringRunTime}
                      onChange={(e) => setMonitoringRunTime(e.target.value)}
                      className="font-mono tabular-nums"
                    />
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Time of day when projects due on their configured frequency are checked.
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="settings-report-time">Daily Summary Report Time ({timezone})</Label>
                    <Input
                      id="settings-report-time"
                      type="time"
                      required
                      value={dailyReportTime}
                      onChange={(e) => setDailyReportTime(e.target.value)}
                      className="font-mono tabular-nums"
                    />
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Daily summary email is sent to <code className="font-mono">ADMIN_EMAIL</code> at this time.
                      Use <code className="font-mono">:00</code>, <code className="font-mono">:15</code>,{' '}
                      <code className="font-mono">:30</code>, or <code className="font-mono">:45</code> for cron alignment.
                    </p>
                  </div>
                </div>

                <div className="pt-2 flex justify-end">
                  <Button type="submit" variant="accent" disabled={saving}>
                    {saving ? 'Saving...' : 'Save Preferences'}
                  </Button>
                </div>
              </form>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Authentication & Session Security</CardTitle>
            <CardDescription>
              Sensitive security operations require confirmation with your current authenticator code.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {loading ? (
              <Skeleton className="h-20 w-full" />
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-slate-100">
                      <ShieldCheck className="w-4 h-4 text-emerald-600" aria-hidden="true" />
                      <span>Authenticator Two-Factor Verification</span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Status: {settings?.totpEnabled ? 'Active' : 'Pending enrollment'} ·{' '}
                      <span className="tabular-nums">
                        {settings?.recoveryCodesRemaining ?? 0} unused recovery code(s) remaining
                      </span>
                    </p>
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!settings?.totpEnabled}
                    onClick={() => {
                      setTotpCode('');
                      setSecurityAction('regenerate_recovery_codes');
                    }}
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Regenerate Recovery Codes</span>
                  </Button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      Revoke All Administrator Sessions
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Immediately invalidate every active session token across all browsers and
                      require a fresh Email OTP + TOTP sign-in.
                    </p>
                  </div>

                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    onClick={() => {
                      setTotpCode('');
                      setSecurityAction('revoke_all_sessions');
                    }}
                  >
                    <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Revoke All Sessions</span>
                  </Button>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      <Dialog
        open={securityAction !== null}
        onOpenChange={(open) => !open && setSecurityAction(null)}
        title={
          securityAction === 'regenerate_recovery_codes'
            ? 'Confirm Recovery Code Regeneration'
            : 'Confirm Session Revocation'
        }
        description="Enter your current 6-digit authenticator code to authorize this security change."
        maxWidthClassName="max-w-md"
      >
        <form onSubmit={handleConfirmSecurityAction} className="space-y-4">
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            {securityAction === 'regenerate_recovery_codes'
              ? 'Generating new recovery codes immediately invalidates all previously issued unused codes.'
              : 'Revoking all sessions will sign you out immediately across all devices.'}
          </p>

          <div className="space-y-1.5">
            <Label htmlFor="confirm-totp">Current 6-Digit Authenticator Code</Label>
            <div className="relative">
              <KeyRound
                className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none"
                aria-hidden="true"
              />
              <Input
                id="confirm-totp"
                type="text"
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                required
                autoFocus
                placeholder="000000"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                className="pl-9 font-mono tracking-[0.25em] tabular-nums"
              />
            </div>
          </div>

          <div className="flex flex-wrap-reverse sm:flex-row justify-end gap-2.5 sm:gap-3 pt-2">
            <Button type="button" variant="outline" onClick={() => setSecurityAction(null)}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant={securityAction === 'revoke_all_sessions' ? 'destructive' : 'accent'}
              disabled={processingSecurity || totpCode.length !== 6}
            >
              {processingSecurity ? 'Verifying...' : 'Confirm Action'}
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={Boolean(newRecoveryCodes)}
        onOpenChange={(open) => !open && setNewRecoveryCodes(null)}
        title="New Single-Use Recovery Codes"
        description="Save these codes immediately. They will not be displayed again."
        maxWidthClassName="max-w-md"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 min-[380px]:grid-cols-2 gap-2 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 font-mono text-xs tabular-nums">
            {(newRecoveryCodes ?? []).map((code) => (
              <div
                key={code}
                className="rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-center"
              >
                {code}
              </div>
            ))}
          </div>
          <div className="flex flex-wrap-reverse sm:flex-row justify-end gap-2.5 sm:gap-3">
            <Button type="button" variant="outline" onClick={handleCopyCodes}>
              {copied ? (
                <>
                  <Check className="w-4 h-4 text-emerald-600" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4" />
                  Copy Codes
                </>
              )}
            </Button>
            <Button type="button" variant="accent" onClick={() => setNewRecoveryCodes(null)}>
              Done
            </Button>
          </div>
        </div>
      </Dialog>
    </AppShell>
  );
}
