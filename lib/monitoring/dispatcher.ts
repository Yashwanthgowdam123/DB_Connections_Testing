import {
  hasScheduledMonitorRunToday,
  sendDailyOverallSummaryReport,
} from '@/lib/monitoring/daily-report';
import { getApplicationSettings, runMonitoringBatch } from '@/lib/monitoring/engine';
import { getLocalDateKey, isDailyScheduleDue } from '@/lib/monitoring/schedule';

export interface AutoDispatchResult {
  ok: boolean;
  statusCode: number;
  checksTriggered: boolean;
  reportTriggered: boolean;
  timezone: string;
  monitoringRunTime: string;
  dailyReportTime: string;
  monitorResult: Awaited<ReturnType<typeof runMonitoringBatch>> | null;
  dailyReport?: {
    sent: boolean;
    skippedDuplicate?: boolean;
    recipient?: string;
    hasDedicatedReportSender?: boolean;
    error?: string;
  };
  message: string;
}

export async function dispatchScheduledAutoTasks(now = new Date()): Promise<AutoDispatchResult> {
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
    return {
      ok: true,
      statusCode: 200,
      checksTriggered: false,
      reportTriggered: false,
      timezone: settings.timezone,
      monitoringRunTime: settings.monitoringRunTime,
      dailyReportTime: settings.dailyReportTime,
      monitorResult: null,
      message: 'No scheduled monitoring or daily report tasks due in this time window.',
    };
  }

  let monitorResult: Awaited<ReturnType<typeof runMonitoringBatch>> | null = null;
  if (shouldRunChecks) {
    monitorResult = await runMonitoringBatch({
      executionType: 'scheduled',
      forceAll: false,
    });
  }

  let dailyReport: AutoDispatchResult['dailyReport'];
  if (shouldSendReport) {
    dailyReport = await sendDailyOverallSummaryReport({ enforceDailyLock: true });
  }

  const reportSentOrSkipped = !dailyReport || dailyReport.sent;
  const checksOk = !monitorResult || monitorResult.ok || monitorResult.status === 409;
  const overallOk = checksOk && reportSentOrSkipped;

  const statusCode =
    monitorResult && !monitorResult.ok
      ? monitorResult.status
      : dailyReport && !dailyReport.sent
        ? 502
        : 200;

  return {
    ok: overallOk,
    statusCode,
    checksTriggered: shouldRunChecks,
    reportTriggered: Boolean(shouldSendReport && !dailyReport?.skippedDuplicate),
    timezone: settings.timezone,
    monitoringRunTime: settings.monitoringRunTime,
    dailyReportTime: settings.dailyReportTime,
    monitorResult,
    ...(dailyReport ? { dailyReport } : {}),
    message: [
      monitorResult ? monitorResult.message : null,
      dailyReport && !dailyReport.skippedDuplicate
        ? dailyReport.sent
          ? `Daily report sent to ${dailyReport.recipient}.`
          : `Daily report failed: ${dailyReport.error}`
        : null,
    ]
      .filter(Boolean)
      .join(' '),
  };
}
