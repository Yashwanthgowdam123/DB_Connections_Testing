import { NextRequest, NextResponse } from 'next/server';
import { getEnvReadiness } from '@/lib/env';
import { requestEmailOtp } from '@/lib/auth/otp';
import { verifyRequestOrigin } from '@/lib/auth/session';
import { sanitizeErrorMessage } from '@/lib/crypto/tokens';
import { checkSlidingWindowRateLimit, extractClientIp } from '@/lib/security/rate-limit';
import { emailOtpRequestSchema } from '@/lib/validation/schemas';

export async function POST(req: NextRequest) {
  const readiness = getEnvReadiness();
  if (!readiness.configured) {
    return NextResponse.json(
      { error: 'Server environment variables are not fully configured.' },
      { status: 503 }
    );
  }

  if (!verifyRequestOrigin(req)) {
    return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 });
  }

  const ipRate = checkSlidingWindowRateLimit({
    bucket: 'auth-request-otp',
    key: extractClientIp(req),
    maxRequests: 15,
    windowMs: 15 * 60 * 1000,
  });
  if (!ipRate.allowed) {
    return NextResponse.json(
      {
        error: `Too many requests. Please wait ${ipRate.retryAfterSeconds} seconds before trying again.`,
        retryAfterSeconds: ipRate.retryAfterSeconds,
      },
      { status: 429, headers: { 'Retry-After': String(ipRate.retryAfterSeconds) } }
    );
  }

  try {
    const body = await req.json();
    const parsed = emailOtpRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid email address.' },
        { status: 400 }
      );
    }

    const result = await requestEmailOtp(parsed.data.email);
    return NextResponse.json(
      {
        ok: result.ok,
        message: result.message,
        ...(result.cooldownSeconds ? { cooldownSeconds: result.cooldownSeconds } : {}),
        ...(result.retryAfterSeconds ? { retryAfterSeconds: result.retryAfterSeconds } : {}),
      },
      { status: result.status }
    );
  } catch (err) {
    const safeMsg = sanitizeErrorMessage(err);
    console.error('[api/auth/request-otp] error:', safeMsg);
    return NextResponse.json(
      {
        error:
          safeMsg && safeMsg !== 'Unexpected error'
            ? safeMsg
            : 'Unable to process verification request.',
      },
      { status: 500 }
    );
  }
}
