import { NextRequest, NextResponse } from 'next/server';
import { getEnvConfig, getEnvReadiness } from '@/lib/env';
import { requireApiSession } from '@/lib/auth/session';
import { constantTimeEqualStrings } from '@/lib/crypto/tokens';
import { runMonitoringBatch } from '@/lib/monitoring/engine';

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

    const result = await runMonitoringBatch({
      executionType: 'scheduled',
      forceAll: false,
    });

    return NextResponse.json(result, { status: result.status });
  }

  // Manual execution requires valid administrator session and CSRF verification
  const auth = await requireApiSession(req);
  if (!auth.ok) return auth.response;

  let mode: 'all' | 'due' = 'all';
  try {
    const rawBody = await req.text();
    if (rawBody.trim().length > 0) {
      const parsed = JSON.parse(rawBody) as { mode?: string };
      if (parsed.mode === 'due') {
        mode = 'due';
      }
    }
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const result = await runMonitoringBatch({
    executionType: 'manual',
    forceAll: mode === 'all',
  });

  return NextResponse.json(result, { status: result.status });
}
