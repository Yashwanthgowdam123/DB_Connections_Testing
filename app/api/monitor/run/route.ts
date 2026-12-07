import { NextRequest, NextResponse } from 'next/server';
import { getEnvConfig, getEnvReadiness } from '@/lib/env';
import { requireApiSession } from '@/lib/auth/session';
import { constantTimeEqualStrings } from '@/lib/crypto/tokens';
import {
  hasScheduledMonitorRunToday,
  sendDailyOverallSummaryReport,
} from '@/lib/monitoring/daily-report';
import { getApplicationSettings, runMonitoringBatch } from '@/lib/monitoring/engine';
import { getLocalDateKey, isDailyScheduleDue } from '@/lib/monitoring/schedule';

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const readiness = getEnvReadiness();
  if (!readiness.configured) {
    return NextResponse.json(
      { ok: false, error: 'Application environment configuration is incomplete.' },
      { status: 503 }
    );
  }

  const authHeader = req.headers.get('authorization');

  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    const { cronSecret } = getEnvConfig();

    if (!token || !constantTimeEqualStrings(token, cronSecret)) {
      return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
    }

    let action: 'auto' | 'monitor' | 'daily_report' | 'both' = 'auto';
    try {
      const rawBody = await req.text();
      if (rawBody.trim().length > 0) {
        const parsed = JSON.parse(rawBody) as { action?: string };
        if (
          parsed.action === 'monitor' ||
          parsed.action === 'daily_report' ||
          parsed.action === 'both' ||
          parsed.action === 'auto'
        ) {
          action = parsed.action;
        }
      }
    } catch {
      return NextResponse.json({ ok: false, error: 'Invalid JSON request body.' }, { status: 400 });
    }

    if (action === 'auto') {
      const now = new Date();
      const settings = await getApplicationSettings();
      const todayKey = getLocalDateKey(now, settings.timezone);
      const ranMonitorToday = await hasScheduledMonitorRunToday(settings.timezone, now);

      const shouldRunChecks = isDailyScheduleDue({
        now,
        timeZone: settings.timezone,
        targetTimeHHMM: settings.monitoringRunTime,
        alreadyRanToday: ranMonitorToday,
      });

      const shouldSendReport = isDailyScheduleDue({
        now,
        timeZone: settings.timezone,
        targetTimeHHMM: settings.dailyReportTime,
        alreadyRanToday: settings.lastDailyReportDate === todayKey,
      });

      if (!shouldRunChecks && !shouldSendReport) {
        return NextResponse.json({
          ok: true,
          action: 'auto',
          checksTriggered: false,
          reportTriggered: false,
          timezone: settings.timezone,
          monitoringRunTime: settings.monitoringRunTime,
          dailyReportTime: settings.dailyReportTime,
          message: 'No scheduled monitoring or daily report tasks due in this time window.',
        });
      }

      let monitorResult: Awaited<ReturnType<typeof runMonitoringBatch>> | null = null;
      if (shouldRunChecks) {
        monitorResult = await runMonitoringBatch({
          executionType: 'scheduled',
          forceAll: false,
        });
      }

      let dailyReport:
        | { sent: boolean; recipient?: string; hasDedicatedReportSender?: boolean; error?: string }
        | undefined;
      if (shouldSendReport) {
        dailyReport = await sendDailyOverallSummaryReport();
      }

      const overallOk =
        (!monitorResult || monitorResult.ok) && (!dailyReport || dailyReport.sent);
      const statusCode =
        monitorResult && !monitorResult.ok
          ? monitorResult.status
          : dailyReport && !dailyReport.sent
            ? 502
            : 200;

      return NextResponse.json(
        {
          ok: overallOk,
          action: 'auto',
          checksTriggered: shouldRunChecks,
          reportTriggered: shouldSendReport,
          ...(monitorResult ? { monitorResult } : {}),
          ...(dailyReport ? { dailyReport } : {}),
          message: [
            monitorResult ? monitorResult.message : null,
            dailyReport
              ? dailyReport.sent
                ? `Daily report sent to ${dailyReport.recipient}.`
                : `Daily report failed: ${dailyReport.error}`
              : null,
          ]
            .filter(Boolean)
            .join(' '),
        },
        { status: statusCode }
      );
    }

    if (action === 'daily_report') {
      const dailyReport = await sendDailyOverallSummaryReport();
      if (!dailyReport.sent) {
        return NextResponse.json(
          {
            ok: false,
            action,
            dailyReport,
            error: dailyReport.error ?? 'Failed to deliver daily summary report.',
          },
          { status: 502 }
        );
      }

      return NextResponse.json({
        ok: true,
        action,
        dailyReport,
        message: `Daily summary report sent to ${dailyReport.recipient}.`,
      });
    }

    const startedAt = new Date().toISOString();
    const result = await runMonitoringBatch({
      executionType: 'scheduled',
      forceAll: false,
    });

    if (action === 'both' && result.status !== 409) {
      const dailyReport = await sendDailyOverallSummaryReport({
        latestRunOverride: {
          executionType: 'scheduled',
          status: result.ok
            ? result.failedChecks > 0
              ? 'partial_failure'
              : 'completed'
            : 'failed',
          projectsDue: result.projectsDue,
          projectsChecked: result.projectsChecked,
          successfulChecks: result.successfulChecks,
          failedChecks: result.failedChecks,
          durationMs: result.durationMs,
          startedAt,
          message: result.message,
        },
        degradedReason: !result.ok ? result.message : null,
      });

      return NextResponse.json({ ...result, action, dailyReport }, { status: result.status });
    }

    return NextResponse.json({ ...result, action }, { status: result.status });
  }

  // Manual execution requires valid administrator session and CSRF verification
  const auth = await requireApiSession(req);
  if (!auth.ok) return auth.response;

  let mode: 'all' | 'due' = 'all';
  let sendReport = false;
  try {
    const rawBody = await req.text();
    if (rawBody.trim().length > 0) {
      const parsed = JSON.parse(rawBody) as { mode?: string; sendReport?: boolean };
      if (parsed.mode === 'due') {
        mode = 'due';
      }
      if (parsed.sendReport === true) {
        sendReport = true;
      }
    }
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const startedAt = new Date().toISOString();
  const result = await runMonitoringBatch({
    executionType: 'manual',
    forceAll: mode === 'all',
  });

  let dailyReport:
    | { sent: boolean; recipient?: string; hasDedicatedReportSender?: boolean; error?: string }
    | undefined;

  if (sendReport && result.status !== 409) {
    dailyReport = await sendDailyOverallSummaryReport({
      latestRunOverride: {
        executionType: 'manual',
        status: result.ok
          ? result.failedChecks > 0
            ? 'partial_failure'
            : 'completed'
          : 'failed',
        projectsDue: result.projectsDue,
        projectsChecked: result.projectsChecked,
        successfulChecks: result.successfulChecks,
        failedChecks: result.failedChecks,
        durationMs: result.durationMs,
        startedAt,
        message: result.message,
      },
      degradedReason: !result.ok ? result.message : null,
    });
  }

  return NextResponse.json(
    sendReport ? { ...result, dailyReport } : result,
    { status: result.status }
  );
}

