import { NextRequest, NextResponse } from 'next/server';
import { getEnvConfig, getEnvReadiness } from '@/lib/env';
import { requireApiSession } from '@/lib/auth/session';
import { constantTimeEqualStrings } from '@/lib/crypto/tokens';
import { sendDailyOverallSummaryReport } from '@/lib/monitoring/daily-report';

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
  } else {
    const auth = await requireApiSession(req);
    if (!auth.ok) return auth.response;
  }

  const result = await sendDailyOverallSummaryReport();
  if (!result.sent) {
    return NextResponse.json(
      {
        ok: false,
        error: result.error ?? 'Failed to send daily summary report.',
      },
      { status: 502 }
    );
  }

  return NextResponse.json({
    ok: true,
    sent: true,
    recipient: result.recipient,
    hasDedicatedReportSender: Boolean(result.hasDedicatedReportSender),
    message: `Daily summary report sent to ${result.recipient}.`,
  });
}
