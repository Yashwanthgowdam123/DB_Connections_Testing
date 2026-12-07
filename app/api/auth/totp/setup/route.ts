import { NextRequest, NextResponse } from 'next/server';
import { requireApiSession } from '@/lib/auth/session';
import { beginTotpEnrollment } from '@/lib/auth/totp';
import { checkSlidingWindowRateLimit, extractClientIp } from '@/lib/security/rate-limit';

export async function POST(req: NextRequest) {
  const auth = await requireApiSession(req, { allowPreAuth: true, requireCsrf: true });
  if (!auth.ok) {
    return auth.response;
  }

  const ipRate = checkSlidingWindowRateLimit({
    bucket: 'auth-totp-setup',
    key: extractClientIp(req),
    maxRequests: 10,
    windowMs: 15 * 60 * 1000,
  });
  if (!ipRate.allowed) {
    return NextResponse.json(
      { error: 'Too many authenticator enrollment requests. Please wait and try again.' },
      { status: 429, headers: { 'Retry-After': String(ipRate.retryAfterSeconds) } }
    );
  }

  try {
    const setupData = await beginTotpEnrollment(auth.session.adminEmail);
    return NextResponse.json({
      ok: true,
      ...setupData,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Unable to start authenticator enrollment.';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
