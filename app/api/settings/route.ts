import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  clearSessionCookie,
  requireApiSession,
  revokeAllSessionsForAdmin,
} from '@/lib/auth/session';
import {
  getOrCreateAdminSecurity,
  regenerateRecoveryCodesForAdmin,
  verifyTotpCode,
} from '@/lib/auth/totp';
import { getApplicationSettings } from '@/lib/monitoring/engine';
import {
  calculateNextExpectedCheck,
  getZonedParts,
  makeDateInTimeZone,
  parseTimeHHMM,
} from '@/lib/monitoring/schedule';
import { getAppSupabaseClient } from '@/lib/supabase/server';
import { settingsUpdateSchema } from '@/lib/validation/schemas';
import type { MonitoringFrequency } from '@/types';

const RECENT_AUTH_WINDOW_MS = 15 * 60 * 1000;

const sensitiveActionSchema = z.object({
  action: z.enum(['regenerate_recovery_codes', 'revoke_all_sessions']),
  totpCode: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter a 6-digit authenticator code.')
    .optional(),
});

export async function GET(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (!auth.ok) return auth.response;

  const [settings, security] = await Promise.all([
    getApplicationSettings(),
    getOrCreateAdminSecurity(auth.session.adminEmail),
  ]);

  const recoveryCodesRemaining = Array.isArray(security.recovery_code_hashes)
    ? security.recovery_code_hashes.length
    : 0;

  return NextResponse.json({
    settings: {
      adminEmail: auth.session.adminEmail,
      defaultMonitoringFrequency: settings.defaultMonitoringFrequency,
      monitoringTimeoutMs: settings.monitoringTimeoutMs,
      historyRetentionDays: settings.historyRetentionDays,
      timezone: settings.timezone,
      monitoringRunTime: settings.monitoringRunTime,
      dailyReportTime: settings.dailyReportTime,
      theme: settings.theme,
      totpEnabled: security.totp_enabled,
      recoveryCodesRemaining,
      updatedAt: settings.updatedAt,
    },
  });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json();
    const parsed = settingsUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid settings input.' },
        { status: 400 }
      );
    }

    const updates: Record<string, unknown> = {};
    if (parsed.data.defaultMonitoringFrequency !== undefined) {
      updates.default_monitoring_frequency = parsed.data.defaultMonitoringFrequency;
    }
    if (parsed.data.monitoringTimeoutMs !== undefined) {
      updates.monitoring_timeout_ms = parsed.data.monitoringTimeoutMs;
    }
    if (parsed.data.historyRetentionDays !== undefined) {
      updates.history_retention_days = parsed.data.historyRetentionDays;
    }
    if (parsed.data.timezone !== undefined) {
      updates.timezone = parsed.data.timezone;
    }
    if (parsed.data.monitoringRunTime !== undefined) {
      updates.monitoring_run_time = parsed.data.monitoringRunTime;
    }
    if (parsed.data.dailyReportTime !== undefined) {
      updates.daily_report_time = parsed.data.dailyReportTime;
    }
    if (parsed.data.theme !== undefined) {
      updates.theme = parsed.data.theme;
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'No settings fields provided.' }, { status: 400 });
    }

    const currentSettings = await getApplicationSettings();
    if (parsed.data.dailyReportTime !== undefined || parsed.data.timezone !== undefined) {
      const nextTz = parsed.data.timezone ?? currentSettings.timezone;
      const nextReportTime = parsed.data.dailyReportTime ?? currentSettings.dailyReportTime;
      const now = new Date();
      const local = getZonedParts(now, nextTz);
      const { hour, minute } = parseTimeHHMM(nextReportTime);
      const todayNewTarget = makeDateInTimeZone(
        local.year,
        local.month,
        local.day,
        hour,
        minute,
        nextTz
      );
      if (todayNewTarget.getTime() > now.getTime()) {
        updates.last_daily_report_date = null;
      }
    }

    const supabase = getAppSupabaseClient();
    const { data, error } = await supabase
      .from('app_settings')
      .upsert({ id: 1, ...updates })
      .select('*')
      .single();

    if (error || !data) {
      if (
        error?.code === 'PGRST204' ||
        error?.code === '42703' ||
        error?.message?.toLowerCase().includes('monitoring_run_time') ||
        error?.message?.toLowerCase().includes('daily_report_time')
      ) {
        return NextResponse.json(
          {
            error:
              'Database schema requires the updated app_settings timing columns. Re-run the app_settings section of supabase/schema.sql in your Supabase SQL Editor.',
          },
          { status: 409 }
        );
      }
      return NextResponse.json({ error: 'Failed to save application settings.' }, { status: 500 });
    }

    const resolvedTimezone = (data.timezone as string) || 'Asia/Kolkata';
    const resolvedRunTime = (data.monitoring_run_time as string) || '02:00';
    const resolvedReportTime = (data.daily_report_time as string) || '08:00';

    // Recompute next_expected_at for already-checked projects when schedule time or timezone changes
    if (parsed.data.monitoringRunTime !== undefined || parsed.data.timezone !== undefined) {
      const { data: projects } = await supabase
        .from('supabase_projects')
        .select('id, monitoring_frequency, last_checked_at')
        .eq('monitoring_enabled', true);

      for (const proj of projects ?? []) {
        if (proj.last_checked_at) {
          const nextExpected = calculateNextExpectedCheck(
            proj.monitoring_frequency as MonitoringFrequency,
            new Date(proj.last_checked_at as string),
            resolvedTimezone,
            resolvedRunTime
          ).toISOString();
          await supabase
            .from('supabase_projects')
            .update({ next_expected_at: nextExpected })
            .eq('id', proj.id);
        }
      }
    }

    const security = await getOrCreateAdminSecurity(auth.session.adminEmail);

    return NextResponse.json({
      settings: {
        adminEmail: auth.session.adminEmail,
        defaultMonitoringFrequency: data.default_monitoring_frequency,
        monitoringTimeoutMs: data.monitoring_timeout_ms,
        historyRetentionDays: data.history_retention_days,
        timezone: resolvedTimezone,
        monitoringRunTime: resolvedRunTime,
        dailyReportTime: resolvedReportTime,
        theme: data.theme,
        totpEnabled: security.totp_enabled,
        recoveryCodesRemaining: Array.isArray(security.recovery_code_hashes)
          ? security.recovery_code_hashes.length
          : 0,
        updatedAt: data.updated_at,
      },
    });
  } catch {
    return NextResponse.json({ error: 'Invalid settings payload.' }, { status: 400 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json();
    const parsed = sensitiveActionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid security action.' },
        { status: 400 }
      );
    }

    // Require either recent TOTP authentication (< 15 minutes) or fresh TOTP code verification
    const totpVerifiedAtMs = auth.session.totpVerifiedAt
      ? new Date(auth.session.totpVerifiedAt).getTime()
      : 0;
    const isRecentlyAuthenticated = Date.now() - totpVerifiedAtMs <= RECENT_AUTH_WINDOW_MS;

    if (!isRecentlyAuthenticated || parsed.data.totpCode) {
      if (!parsed.data.totpCode) {
        return NextResponse.json(
          {
            error: 'Recent two-factor verification required. Enter your current 6-digit authenticator code.',
            requiresRecentTotp: true,
          },
          { status: 403 }
        );
      }

      const totpCheck = await verifyTotpCode(auth.session.adminEmail, parsed.data.totpCode);
      if (!totpCheck.ok) {
        return NextResponse.json({ error: totpCheck.message }, { status: totpCheck.status });
      }
    }

    if (parsed.data.action === 'regenerate_recovery_codes') {
      const recoveryCodes = await regenerateRecoveryCodesForAdmin(auth.session.adminEmail);
      return NextResponse.json({
        ok: true,
        recoveryCodes,
        message: 'New single-use recovery codes generated. Store them safely.',
      });
    }

    await revokeAllSessionsForAdmin(auth.session.adminEmail);
    const response = NextResponse.json({
      ok: true,
      signedOut: true,
      message: 'All administrator sessions have been revoked.',
    });
    clearSessionCookie(response, req);
    return response;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to perform security action.';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
