import { Resend } from 'resend';
import { sanitizeErrorMessage } from '@/lib/crypto/tokens';
import { getEnvConfig } from '@/lib/env';
import { formatDurationMs, formatFrequencyLabel, formatStatusLabel, formatTimestamp } from '@/lib/utils';
import type { HealthStatus, MonitoringFrequency } from '@/types';

export interface DailyReportProjectSummary {
  id: string;
  name: string;
  isSystem: boolean;
  accountLabel: string;
  monitoringTable: string;
  frequency: MonitoringFrequency;
  monitoringEnabled: boolean;
  healthStatus: HealthStatus;
  lastResponseTimeMs: number | null;
  lastRecordCount?: number | null;
  lastCheckedAt: string | null;
  nextExpectedAt: string | null;
  lastErrorMessage: string | null;
}

export interface DailyOverallReportData {
  generatedAt: string;
  timezone: string;
  monitoringRunTime: string;
  dailyReportTime: string;
  totalProjects: number;
  enabledProjects: number;
  disabledProjects: number;
  healthyProjects: number;
  attentionProjects: number;
  pendingProjects: number;
  checksLast24h: number;
  passedLast24h: number;
  failedLast24h: number;
  availabilityRate24h: number | null;
  averageResponseTimeMs: number | null;
  latestRun: {
    executionType: 'scheduled' | 'manual';
    status: string;
    projectsDue: number;
    projectsChecked: number;
    successfulChecks: number;
    failedChecks: number;
    durationMs: number | null;
    startedAt: string;
    message?: string;
  } | null;
  attentionList: DailyReportProjectSummary[];
  projects: DailyReportProjectSummary[];
  degradedReason?: string | null;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function getStatusBadgeColors(status: HealthStatus): { bg: string; fg: string; border: string } {
  switch (status) {
    case 'healthy':
      return { bg: '#ecfdf5', fg: '#065f46', border: '#a7f3d0' };
    case 'disabled':
    case 'pending':
      return { bg: '#f1f5f9', fg: '#475569', border: '#cbd5e1' };
    case 'possibly_paused':
    case 'config_error':
    case 'permission_denied':
      return { bg: '#fffbeb', fg: '#92400e', border: '#fde68a' };
    default:
      return { bg: '#fef2f2', fg: '#991b1b', border: '#fecaca' };
  }
}

export async function sendDailySummaryEmail(report: DailyOverallReportData): Promise<{
  sent: boolean;
  recipient: string;
  from: string;
  hasDedicatedReportSender: boolean;
}> {
  const { resendApiKey, resendFromReportEmail, hasDedicatedReportSender, adminEmail } = getEnvConfig();
  const resend = new Resend(resendApiKey);

  const dateTitle = new Intl.DateTimeFormat('en-IN', {
    timeZone: report.timezone,
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  }).format(new Date(report.generatedAt));

  const overallBannerText = report.degradedReason
    ? 'Action Required: Self-Monitoring Issue'
    : report.attentionProjects > 0
      ? `${report.attentionProjects} Project(s) Require Attention`
      : 'All Monitored Projects Healthy';

  const subject = `[Supabase Health Monitor] Daily Summary (${dateTitle}) — ${
    report.attentionProjects > 0 || report.degradedReason
      ? `${report.attentionProjects} Attention / ${report.healthyProjects} Healthy`
      : `${report.healthyProjects}/${report.totalProjects} Healthy`
  }`;

  const availabilityDisplay =
    report.availabilityRate24h === null ? 'N/A' : `${report.availabilityRate24h}%`;
  const avgLatencyDisplay =
    report.averageResponseTimeMs === null ? '—' : `${report.averageResponseTimeMs} ms`;

  const textLines: string[] = [
    `Supabase Health Monitor — Daily Overall Summary (${dateTitle})`,
    `Generated: ${formatTimestamp(report.generatedAt, report.timezone)} (${report.timezone})`,
    `Status: ${overallBannerText}`,
    '',
    'OVERALL METRICS',
    `- Total Projects: ${report.totalProjects} (${report.enabledProjects} enabled, ${report.disabledProjects} disabled)`,
    `- Healthy: ${report.healthyProjects}`,
    `- Requiring Attention: ${report.attentionProjects}`,
    `- Pending: ${report.pendingProjects}`,
    `- Checks (Last 24h): ${report.checksLast24h} total (${report.passedLast24h} passed, ${report.failedLast24h} failed, Availability: ${availabilityDisplay})`,
    `- Average Latency: ${avgLatencyDisplay}`,
  ];

  if (report.degradedReason) {
    textLines.push('', `CRITICAL NOTICE: ${sanitizeErrorMessage(report.degradedReason)}`);
  }

  if (report.latestRun) {
    textLines.push(
      '',
      'LATEST SCHEDULER EXECUTION',
      `- Type: ${report.latestRun.executionType} | Status: ${report.latestRun.status}`,
      `- Checked: ${report.latestRun.projectsChecked} (Due: ${report.latestRun.projectsDue}) | Passed: ${report.latestRun.successfulChecks} | Failed: ${report.latestRun.failedChecks}`,
      `- Duration: ${formatDurationMs(report.latestRun.durationMs)} | Started: ${formatTimestamp(report.latestRun.startedAt, report.timezone)}`
    );
  }

  if (report.attentionList.length > 0) {
    textLines.push('', 'PROJECTS REQUIRING ATTENTION');
    for (const proj of report.attentionList) {
      textLines.push(
        `- ${proj.name} (${proj.accountLabel}) — ${formatStatusLabel(proj.healthStatus)} [table: ${proj.monitoringTable}]${
          proj.lastErrorMessage ? `: ${sanitizeErrorMessage(proj.lastErrorMessage)}` : ''
        }`
      );
    }
  }

  textLines.push('', 'ALL MONITORED PROJECTS');
  for (const proj of report.projects) {
    const recordsText =
      typeof proj.lastRecordCount === 'number'
        ? `${proj.lastRecordCount.toLocaleString()} records`
        : '— records';
    textLines.push(
      `- ${proj.name} | ${proj.accountLabel} | ${formatFrequencyLabel(proj.frequency)} | ${formatStatusLabel(proj.healthStatus)} | ${recordsText} | ${
        proj.lastResponseTimeMs !== null ? `${proj.lastResponseTimeMs} ms` : '—'
      } | Last checked: ${formatTimestamp(proj.lastCheckedAt, report.timezone)} | Next: ${formatTimestamp(
        proj.nextExpectedAt,
        report.timezone
      )}`
    );
  }

  const projectRowsHtml = report.projects
    .map((proj) => {
      const badge = getStatusBadgeColors(proj.healthStatus);
      const recordsHtml =
        typeof proj.lastRecordCount === 'number'
          ? escapeHtml(proj.lastRecordCount.toLocaleString())
          : '—';
      return `<tr>
        <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-size:13px;color:#0f172a;">
          <strong>${escapeHtml(proj.name)}</strong>${
            proj.isSystem
              ? ' <span style="font-size:11px;color:#0f766e;font-weight:600;">(Self)</span>'
              : ''
          }<br/>
          <span style="font-size:11px;color:#64748b;">${escapeHtml(proj.accountLabel)} · table: <code>${escapeHtml(
            proj.monitoringTable
          )}</code></span>
        </td>
        <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#475569;">
          ${escapeHtml(formatFrequencyLabel(proj.frequency))}
        </td>
        <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;">
          <span style="display:inline-block;padding:3px 8px;border-radius:4px;font-size:11px;font-weight:600;background-color:${
            badge.bg
          };color:${badge.fg};border:1px solid ${badge.border};">
            ${escapeHtml(formatStatusLabel(proj.healthStatus))}
          </span>
        </td>
        <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;font-family:monospace;color:#0f172a;text-align:right;">
          ${recordsHtml}
        </td>
        <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;font-family:monospace;color:#0f172a;text-align:right;">
          ${proj.lastResponseTimeMs !== null ? `${proj.lastResponseTimeMs} ms` : '—'}
        </td>
        <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#475569;">
          ${escapeHtml(formatTimestamp(proj.lastCheckedAt, report.timezone))}
        </td>
        <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#475569;">
          ${escapeHtml(formatTimestamp(proj.nextExpectedAt, report.timezone))}
        </td>
      </tr>`;
    })
    .join('');

  const attentionSectionHtml =
    report.attentionList.length > 0
      ? `<div style="margin:20px 0;padding:16px;background-color:#fef2f2;border:1px solid #fecaca;border-radius:6px;">
          <p style="margin:0 0 8px;font-size:13px;font-weight:700;color:#991b1b;">
            Projects Requiring Attention (${report.attentionList.length})
          </p>
          <ul style="margin:0;padding-left:18px;font-size:12px;line-height:1.6;color:#7f1d1d;">
            ${report.attentionList
              .map(
                (proj) =>
                  `<li><strong>${escapeHtml(proj.name)}</strong> (${escapeHtml(
                    formatStatusLabel(proj.healthStatus)
                  )}): ${escapeHtml(
                    sanitizeErrorMessage(proj.lastErrorMessage || 'Check failed during monitoring.')
                  )}</li>`
              )
              .join('')}
          </ul>
        </div>`
      : '';

  const degradedHtml = report.degradedReason
    ? `<div style="margin:20px 0;padding:16px;background-color:#fffbeb;border:1px solid #fde68a;border-radius:6px;">
        <p style="margin:0 0 4px;font-size:13px;font-weight:700;color:#92400e;">Monitoring Alert</p>
        <p style="margin:0;font-size:12px;line-height:1.5;color:#78350f;">${escapeHtml(
          sanitizeErrorMessage(report.degradedReason)
        )}</p>
      </div>`
    : '';

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(subject)}</title>
  </head>
  <body style="margin:0;padding:0;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:28px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:740px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">
            <tr>
              <td style="padding:22px 26px;background-color:#0f172a;color:#ffffff;">
                <p style="margin:0;font-size:15px;font-weight:600;">Supabase Health Monitor — Daily Overall Summary</p>
                <p style="margin:6px 0 0;font-size:12px;color:#cbd5e1;">
                  Report Date: ${escapeHtml(dateTitle)} · Generated ${escapeHtml(
                    formatTimestamp(report.generatedAt, report.timezone)
                  )} (${escapeHtml(report.timezone)})
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:24px 26px;">
                <p style="margin:0 0 16px;font-size:14px;font-weight:600;color:#0f172a;">
                  ${escapeHtml(overallBannerText)}
                </p>

                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:separate;border-spacing:8px 0;margin:0 -8px 16px;">
                  <tr>
                    <td style="width:25%;padding:12px;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;">
                      <div style="font-size:11px;color:#64748b;">Total Projects</div>
                      <div style="margin-top:4px;font-size:20px;font-weight:700;color:#0f172a;">${report.totalProjects}</div>
                      <div style="margin-top:2px;font-size:11px;color:#64748b;">${report.enabledProjects} enabled</div>
                    </td>
                    <td style="width:25%;padding:12px;background-color:#ecfdf5;border:1px solid #a7f3d0;border-radius:6px;">
                      <div style="font-size:11px;color:#065f46;">Healthy</div>
                      <div style="margin-top:4px;font-size:20px;font-weight:700;color:#065f46;">${report.healthyProjects}</div>
                      <div style="margin-top:2px;font-size:11px;color:#047857;">Avg ${escapeHtml(avgLatencyDisplay)}</div>
                    </td>
                    <td style="width:25%;padding:12px;background-color:${
                      report.attentionProjects > 0 ? '#fef2f2' : '#f8fafc'
                    };border:1px solid ${
                      report.attentionProjects > 0 ? '#fecaca' : '#e2e8f0'
                    };border-radius:6px;">
                      <div style="font-size:11px;color:${
                        report.attentionProjects > 0 ? '#991b1b' : '#64748b'
                      };">Attention Needed</div>
                      <div style="margin-top:4px;font-size:20px;font-weight:700;color:${
                        report.attentionProjects > 0 ? '#991b1b' : '#0f172a'
                      };">${report.attentionProjects}</div>
                      <div style="margin-top:2px;font-size:11px;color:#64748b;">${report.disabledProjects} disabled</div>
                    </td>
                    <td style="width:25%;padding:12px;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;">
                      <div style="font-size:11px;color:#64748b;">24h Availability</div>
                      <div style="margin-top:4px;font-size:20px;font-weight:700;color:#0f172a;">${escapeHtml(
                        availabilityDisplay
                      )}</div>
                      <div style="margin-top:2px;font-size:11px;color:#64748b;">${report.passedLast24h}/${report.checksLast24h} checks</div>
                    </td>
                  </tr>
                </table>

                ${degradedHtml}
                ${attentionSectionHtml}

                ${
                  report.latestRun
                    ? `<div style="margin:16px 0;padding:12px 14px;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;font-size:12px;color:#334155;">
                        <strong>Latest Run (${escapeHtml(report.latestRun.executionType)}):</strong>
                        Status <strong>${escapeHtml(report.latestRun.status.replace('_', ' '))}</strong> ·
                        Checked ${report.latestRun.projectsChecked} of ${report.latestRun.projectsDue} due ·
                        Passed ${report.latestRun.successfulChecks}, Failed ${report.latestRun.failedChecks} ·
                        Duration ${escapeHtml(formatDurationMs(report.latestRun.durationMs))}
                      </div>`
                    : ''
                }

                <p style="margin:20px 0 8px;font-size:13px;font-weight:600;color:#0f172a;">
                  Project Status Breakdown
                </p>

                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #e2e8f0;border-radius:6px;border-collapse:collapse;">
                  <thead>
                    <tr style="background-color:#f8fafc;text-align:left;font-size:11px;color:#475569;">
                      <th style="padding:10px 12px;border-bottom:1px solid #e2e8f0;">Project</th>
                      <th style="padding:10px 12px;border-bottom:1px solid #e2e8f0;">Frequency</th>
                      <th style="padding:10px 12px;border-bottom:1px solid #e2e8f0;">Status</th>
                      <th style="padding:10px 12px;border-bottom:1px solid #e2e8f0;text-align:right;">Records</th>
                      <th style="padding:10px 12px;border-bottom:1px solid #e2e8f0;text-align:right;">Latency</th>
                      <th style="padding:10px 12px;border-bottom:1px solid #e2e8f0;">Last Checked</th>
                      <th style="padding:10px 12px;border-bottom:1px solid #e2e8f0;">Next Expected (${escapeHtml(report.monitoringRunTime)})</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${
                      projectRowsHtml ||
                      `<tr><td colspan="7" style="padding:16px;text-align:center;font-size:12px;color:#64748b;">No projects registered yet.</td></tr>`
                    }
                  </tbody>
                </table>

                <p style="margin:20px 0 0;font-size:11px;color:#64748b;">
                  Scheduled health checks trigger at ${escapeHtml(report.monitoringRunTime)} (${escapeHtml(
                    report.timezone
                  )}) per each project's configured frequency; daily summary reports are scheduled for ${escapeHtml(
                    report.dailyReportTime
                  )} (${escapeHtml(report.timezone)}). No credentials or API keys are included in this automated summary.
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const { error } = await resend.emails.send({
    from: resendFromReportEmail,
    to: [adminEmail],
    subject,
    html,
    text: textLines.join('\n'),
  });

  if (error) {
    throw new Error(
      sanitizeErrorMessage(error.message || 'Unable to deliver daily summary report email.')
    );
  }

  return {
    sent: true,
    recipient: adminEmail,
    from: resendFromReportEmail,
    hasDedicatedReportSender,
  };
}
