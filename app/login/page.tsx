'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Copy,
  Database,
  KeyRound,
  Mail,
  Moon,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { toast } from 'sonner';
import { useApp } from '@/components/providers';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/status-indicator';

type LoginStep = 'email' | 'otp' | 'totp_enroll' | 'totp_verify' | 'recovery_codes';

export default function LoginPage() {
  const router = useRouter();
  const {
    session,
    loadingSession,
    refreshSession,
    setCsrfTokenInMemory,
    apiFetch,
    theme,
    toggleTheme,
  } = useApp();

  const [step, setStep] = React.useState<LoginStep>('email');
  const [email, setEmail] = React.useState('');
  const [otp, setOtp] = React.useState('');
  const [totpCode, setTotpCode] = React.useState('');
  const [recoveryInput, setRecoveryInput] = React.useState('');
  const [useRecoveryMode, setUseRecoveryMode] = React.useState(false);

  const [cooldown, setCooldown] = React.useState(0);
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const [enrollData, setEnrollData] = React.useState<{
    qrCodeDataUrl: string;
    manualKey: string;
    issuer: string;
    accountName: string;
  } | null>(null);
  const [recoveryCodes, setRecoveryCodes] = React.useState<string[]>([]);
  const [copiedKey, setCopiedKey] = React.useState(false);
  const [copiedCodes, setCopiedCodes] = React.useState(false);

  React.useEffect(() => {
    if (loadingSession || !session) return;
    if (session.authenticated) {
      router.replace('/dashboard');
      return;
    }
    if (session.stage === 'otp_verified_pending_totp' && step === 'email') {
      if (session.totpEnabled) {
        setStep('totp_verify');
      } else {
        setStep('totp_enroll');
      }
    }
  }, [loadingSession, session, router, step]);

  React.useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => {
      setCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  const startTotpEnrollment = React.useCallback(async () => {
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/auth/totp/setup', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error ?? 'Failed to initialize authenticator setup.');
        return;
      }
      setEnrollData({
        qrCodeDataUrl: data.qrCodeDataUrl,
        manualKey: data.manualKey,
        issuer: data.issuer,
        accountName: data.accountName,
      });
    } catch {
      setErrorMsg('Unable to start authenticator enrollment.');
    }
  }, [apiFetch]);

  React.useEffect(() => {
    if (step === 'totp_enroll' && !enrollData) {
      void startTotpEnrollment();
    }
  }, [step, enrollData, startTotpEnrollment]);

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);

    try {
      const res = await fetch('/api/auth/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error ?? 'Failed to send verification code.');
        if (typeof data.retryAfterSeconds === 'number') {
          setCooldown(data.retryAfterSeconds);
        }
        return;
      }

      setCooldown(data.cooldownSeconds ?? 60);
      setStep('otp');
      toast.success('Verification code sent to your administrator email.');
    } catch {
      setErrorMsg('Network error while requesting verification code.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendOtp = async () => {
    if (cooldown > 0 || submitting) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error ?? 'Unable to resend code.');
        if (typeof data.retryAfterSeconds === 'number') {
          setCooldown(data.retryAfterSeconds);
        }
        return;
      }
      setCooldown(data.cooldownSeconds ?? 60);
      toast.success('A new verification code has been sent.');
    } catch {
      setErrorMsg('Network error while resending verification code.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);

    try {
      const res = await fetch('/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, otp }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error ?? 'Invalid or expired verification code.');
        return;
      }

      if (data.csrfToken) {
        setCsrfTokenInMemory(data.csrfToken);
      }
      await refreshSession();

      if (data.totpEnabled) {
        setStep('totp_verify');
      } else {
        setStep('totp_enroll');
      }
    } catch {
      setErrorMsg('Network error while verifying code.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyTotp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);

    try {
      if (useRecoveryMode) {
        const res = await apiFetch('/api/auth/recovery', {
          method: 'POST',
          body: JSON.stringify({ recoveryCode: recoveryInput }),
        });
        const data = await res.json();
        if (!res.ok) {
          setErrorMsg(data.error ?? 'Invalid recovery code.');
          return;
        }
        if (data.csrfToken) setCsrfTokenInMemory(data.csrfToken);
        await refreshSession();
        toast.success(
          `Signed in with recovery code. ${data.remainingCount ?? 0} recovery code(s) remaining.`
        );
        router.replace('/dashboard');
        return;
      }

      const res = await apiFetch('/api/auth/totp/verify', {
        method: 'POST',
        body: JSON.stringify({ code: totpCode }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error ?? 'Invalid authenticator code.');
        return;
      }

      if (data.csrfToken) {
        setCsrfTokenInMemory(data.csrfToken);
      }
      await refreshSession();

      if (data.enrolledNow && Array.isArray(data.recoveryCodes)) {
        setRecoveryCodes(data.recoveryCodes);
        setStep('recovery_codes');
        toast.success('Authenticator verification enabled.');
      } else {
        toast.success('Administrator session authenticated.');
        router.replace('/dashboard');
      }
    } catch {
      setErrorMsg('Unable to complete two-factor verification.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyManualKey = async () => {
    if (!enrollData?.manualKey) return;
    await navigator.clipboard.writeText(enrollData.manualKey);
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 2000);
  };

  const handleCopyRecoveryCodes = async () => {
    await navigator.clipboard.writeText(recoveryCodes.join('\n'));
    setCopiedCodes(true);
    setTimeout(() => setCopiedCodes(false), 2000);
  };

  const handleResetToEmail = async () => {
    setErrorMsg(null);
    await apiFetch('/api/auth/logout', { method: 'POST' });
    setCsrfTokenInMemory(null);
    await refreshSession();
    setOtp('');
    setTotpCode('');
    setEnrollData(null);
    setStep('email');
  };

  return (
    <div className="min-h-dvh flex flex-col bg-[var(--background)] text-[var(--foreground)]">
      <header className="min-h-16 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 sm:px-6 py-2.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 font-semibold text-slate-900 dark:text-slate-100 min-w-0">
          <span className="flex h-8 w-8 items-center justify-center rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shrink-0">
            <Database className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="text-sm truncate">Supabase Health Monitor</span>
        </div>

        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={toggleTheme}
          aria-label="Toggle color theme"
        >
          {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </Button>
      </header>

      <main className="flex-1 flex items-center justify-center p-3.5 sm:p-8">
        <div className="w-full max-w-md space-y-5 my-auto">
          {loadingSession ? (
            <Card>
              <CardHeader>
                <Skeleton className="h-5 w-48" />
                <Skeleton className="h-4 w-64" />
              </CardHeader>
              <CardContent className="space-y-4">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </CardContent>
            </Card>
          ) : session && !session.configured ? (
            <Card>
              <CardHeader>
                <div className="flex items-center gap-2 text-amber-700 dark:text-amber-400">
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <CardTitle>Environment Configuration Required</CardTitle>
                </div>
                <CardDescription>
                  Configure the required server environment variables before administrator sign-in can begin.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Add the missing variables below to your environment or Vercel project settings, execute{' '}
                  <code className="font-mono text-slate-900 dark:text-slate-100">supabase/schema.sql</code>{' '}
                  against your application database, and reload this page.
                </p>
                <ul className="space-y-1.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 font-mono text-xs text-slate-700 dark:text-slate-300">
                  {session.missingEnvVars.map((item) => (
                    <li key={item}>• {item}</li>
                  ))}
                </ul>
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  onClick={() => void refreshSession()}
                >
                  Re-check Configuration
                </Button>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Administrator Sign-In</CardTitle>
                <CardDescription>
                  Passwordless two-factor authentication via Email OTP and Authenticator TOTP.
                </CardDescription>
              </CardHeader>

              <CardContent className="space-y-5">
                {errorMsg && (
                  <div
                    role="alert"
                    className="rounded-md border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300"
                  >
                    {errorMsg}
                  </div>
                )}

                {step === 'email' && (
                  <form onSubmit={handleRequestOtp} className="space-y-4">
                    <div className="space-y-2">
                      <Label htmlFor="admin-email">Administrator Email</Label>
                      <div className="relative">
                        <Mail
                          className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none"
                          aria-hidden="true"
                        />
                        <Input
                          id="admin-email"
                          type="email"
                          required
                          autoComplete="email"
                          placeholder="admin@example.com"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          className="pl-9"
                        />
                      </div>
                    </div>

                    <Button type="submit" className="w-full" disabled={submitting}>
                      {submitting ? 'Sending verification code...' : 'Send Verification Code'}
                      <ArrowRight className="w-4 h-4" aria-hidden="true" />
                    </Button>
                  </form>
                )}

                {step === 'otp' && (
                  <form onSubmit={handleVerifyOtp} className="space-y-4">
                    <div className="text-xs text-slate-600 dark:text-slate-300">
                      Enter the 6-digit single-use verification code sent to{' '}
                      <span className="font-medium text-slate-900 dark:text-slate-100">{email}</span>.
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="email-otp">6-Digit Email Code</Label>
                      <Input
                        id="email-otp"
                        type="text"
                        inputMode="numeric"
                        pattern="\d{6}"
                        maxLength={6}
                        required
                        autoFocus
                        placeholder="000000"
                        value={otp}
                        onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        className="font-mono text-center text-lg tracking-[0.22em] sm:tracking-[0.35em] tabular-nums"
                      />
                    </div>

                    <Button type="submit" className="w-full" disabled={submitting || otp.length !== 6}>
                      {submitting ? 'Verifying code...' : 'Verify Email Code'}
                    </Button>

                    <div className="flex items-center justify-between pt-2 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          setStep('email');
                          setErrorMsg(null);
                        }}
                        className="text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 underline underline-offset-4 cursor-pointer"
                      >
                        Change email
                      </button>

                      <button
                        type="button"
                        onClick={handleResendOtp}
                        disabled={cooldown > 0 || submitting}
                        className="text-teal-700 dark:text-teal-400 disabled:text-slate-400 hover:underline underline-offset-4 tabular-nums cursor-pointer disabled:cursor-not-allowed"
                      >
                        {cooldown > 0 ? `Resend available in ${cooldown}s` : 'Resend code'}
                      </button>
                    </div>
                  </form>
                )}

                {step === 'totp_enroll' && (
                  <form onSubmit={handleVerifyTotp} className="space-y-4">
                    <div className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      <ShieldCheck className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
                      <span>
                        Scan this QR code in Google Authenticator, Microsoft Authenticator, or Authy to
                        enable mandatory two-factor verification.
                      </span>
                    </div>

                    {enrollData ? (
                      <div className="space-y-3">
                        <div className="flex justify-center p-4 rounded-md border border-slate-200 dark:border-slate-800 bg-white">
                          <img
                            src={enrollData.qrCodeDataUrl}
                            alt="TOTP Authenticator Enrollment QR Code"
                            width={180}
                            height={180}
                            className="block"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <Label>Manual Setup Key</Label>
                          <div className="flex items-center gap-2">
                            <code className="flex-1 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono text-xs text-slate-800 dark:text-slate-200 break-all">
                              {enrollData.manualKey}
                            </code>
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              onClick={handleCopyManualKey}
                              aria-label="Copy manual setup key"
                            >
                              {copiedKey ? (
                                <Check className="w-4 h-4 text-emerald-600" />
                              ) : (
                                <Copy className="w-4 h-4" />
                              )}
                            </Button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="flex justify-center py-6">
                        <Skeleton className="h-[180px] w-[180px]" />
                      </div>
                    )}

                    <div className="space-y-2">
                      <Label htmlFor="enroll-totp">Verify 6-Digit Authenticator Code</Label>
                      <Input
                        id="enroll-totp"
                        type="text"
                        inputMode="numeric"
                        pattern="\d{6}"
                        maxLength={6}
                        required
                        placeholder="000000"
                        value={totpCode}
                        onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        className="font-mono text-center text-lg tracking-[0.22em] sm:tracking-[0.35em] tabular-nums"
                      />
                    </div>

                    <Button
                      type="submit"
                      className="w-full"
                      disabled={submitting || totpCode.length !== 6 || !enrollData}
                    >
                      {submitting ? 'Activating authenticator...' : 'Activate & Complete Sign-In'}
                    </Button>
                  </form>
                )}

                {step === 'totp_verify' && (
                  <form onSubmit={handleVerifyTotp} className="space-y-4">
                    <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                      <KeyRound className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
                      <span>
                        {useRecoveryMode
                          ? 'Enter one of your unused single-use recovery codes.'
                          : 'Enter the 6-digit verification code from your authenticator app.'}
                      </span>
                    </div>

                    {!useRecoveryMode ? (
                      <div className="space-y-2">
                        <Label htmlFor="totp-code">Authenticator Code</Label>
                        <Input
                          id="totp-code"
                          type="text"
                          inputMode="numeric"
                          pattern="\d{6}"
                          maxLength={6}
                          required
                          autoFocus
                          placeholder="000000"
                          value={totpCode}
                          onChange={(e) =>
                            setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                          }
                          className="font-mono text-center text-lg tracking-[0.22em] sm:tracking-[0.35em] tabular-nums"
                        />
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <Label htmlFor="recovery-code">Single-Use Recovery Code</Label>
                        <Input
                          id="recovery-code"
                          type="text"
                          required
                          autoFocus
                          placeholder="XXXX-XXXX-XXXX"
                          value={recoveryInput}
                          onChange={(e) => setRecoveryInput(e.target.value.toUpperCase())}
                          className="font-mono text-center tracking-wider"
                        />
                      </div>
                    )}

                    <Button
                      type="submit"
                      className="w-full"
                      disabled={
                        submitting ||
                        (!useRecoveryMode ? totpCode.length !== 6 : recoveryInput.trim().length < 10)
                      }
                    >
                      {submitting ? 'Verifying...' : 'Complete Sign-In'}
                    </Button>

                    <div className="flex items-center justify-between pt-2 text-xs">
                      <button
                        type="button"
                        onClick={handleResetToEmail}
                        className="text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 underline underline-offset-4 cursor-pointer"
                      >
                        Start over
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setErrorMsg(null);
                          setUseRecoveryMode((prev) => !prev);
                        }}
                        className="text-teal-700 dark:text-teal-400 hover:underline underline-offset-4 cursor-pointer"
                      >
                        {useRecoveryMode ? 'Use authenticator code' : 'Use a recovery code'}
                      </button>
                    </div>
                  </form>
                )}

                {step === 'recovery_codes' && (
                  <div className="space-y-4">
                    <div className="space-y-1">
                      <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Save Your Single-Use Recovery Codes
                      </h2>
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        Store these codes in a secure password manager. Each code can be used once if
                        your authenticator device is unavailable. They will not be shown again.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 min-[380px]:grid-cols-2 gap-2 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 font-mono text-xs tabular-nums">
                      {recoveryCodes.map((code) => (
                        <div
                          key={code}
                          className="rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-center text-slate-800 dark:text-slate-200"
                        >
                          {code}
                        </div>
                      ))}
                    </div>

                    <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3">
                      <Button
                        type="button"
                        variant="outline"
                        className="w-full sm:flex-1"
                        onClick={handleCopyRecoveryCodes}
                      >
                        {copiedCodes ? (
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

                      <Button
                        type="button"
                        variant="accent"
                        className="w-full sm:flex-1"
                        onClick={() => router.replace('/dashboard')}
                      >
                        Continue to Dashboard
                      </Button>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      </main>
    </div>
  );
}
