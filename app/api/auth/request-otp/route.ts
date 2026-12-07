import { NextRequest, NextResponse } from 'next/server';
import { getEnvReadiness } from '@/lib/env';
import { requestEmailOtp } from '@/lib/auth/otp';
import { sanitizeErrorMessage } from '@/lib/crypto/tokens';
import { emailOtpRequestSchema } from '@/lib/validation/schemas';

export async function POST(req: NextRequest) {
  const readiness = getEnvReadiness();
  if (!readiness.configured) {
    return NextResponse.json(
      { error: 'Server environment variables are not fully configured.' },
      { status: 503 }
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
