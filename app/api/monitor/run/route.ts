import { NextRequest, NextResponse } from 'next/server';
import { getEnvConfig, getEnvReadiness } from '@/lib/env';
import { requireApiSession } from '@/lib/auth/session';
import { constantTimeEqualStrings } from '@/lib/crypto/tokens';
import { sendDailyOverallSummaryReport } from '@/lib/monitoring/daily-report';
import { dispatchScheduledAutoTasks } from '@/lib/monitoring/dispatcher';
import { runMonitoringBatch } from '@/lib/monitoring/engine';

export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const readiness = getEnvReadiness();
  if (!readiness.configured) {
    return NextResponse.json(
      { ok: false, error: 'Application environment configuration is incomplete.' },
      { status: 503 }
    );
  }

  const authHeader = req.headers.get('authorization');
  if (!authHeader || !authHeader.toLowerCase().startsWith('bearer ')) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  const token = authHeader.slice(7).trim();
  const { cronSecret } = getEnvConfig();
  if (!token || !constantTimeEqualStrings(token, cronSecret)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  const result = await dispatchScheduledAutoTasks();
  return NextResponse.json(
    {
      ok: result.ok,
      action: 'auto',
      checksTriggered: result.checksTriggered,
      reportTriggered: result.reportTriggered,
      timezone: result.timezone,
      monitoringRunTime: result.monitoringRunTime,
      dailyReportTime: result.dailyReportTime,
      ...(result.monitorResult ? { monitorResult: result.monitorResult } : {}),
      ...(result.dailyReport ? { dailyReport: result.dailyReport } : {}),
      message: result.message,
    },
    { status: result.statusCode }
  );
}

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
      const dispatch = await dispatchScheduledAutoTasks();
      return NextResponse.json(
        {
          ok: dispatch.ok,
          action: 'auto',
          checksTriggered: dispatch.checksTriggered,
          reportTriggered: dispatch.reportTriggered,
          timezone: dispatch.timezone,
          monitoringRunTime: dispatch.monitoringRunTime,
          dailyReportTime: dispatch.dailyReportTime,
          ...(dispatch.monitorResult ? { monitorResult: dispatch.monitorResult } : {}),
          ...(dispatch.dailyReport ? { dailyReport: dispatch.dailyReport } : {}),
          message: dispatch.message,
        },
        { status: dispatch.statusCode }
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

