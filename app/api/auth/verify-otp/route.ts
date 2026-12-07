import { NextRequest, NextResponse } from 'next/server';
import { getEnvReadiness } from '@/lib/env';
import { verifyEmailOtp } from '@/lib/auth/otp';
import {
  attachSessionCookie,
  createServerSession,
  verifyRequestOrigin,
} from '@/lib/auth/session';
import { checkSlidingWindowRateLimit, extractClientIp } from '@/lib/security/rate-limit';
import { emailOtpVerifySchema } from '@/lib/validation/schemas';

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
    bucket: 'auth-verify-otp',
    key: extractClientIp(req),
    maxRequests: 25,
    windowMs: 15 * 60 * 1000,
  });
  if (!ipRate.allowed) {
    return NextResponse.json(
      { error: 'Too many verification attempts. Please wait a few minutes and try again.' },
      { status: 429, headers: { 'Retry-After': String(ipRate.retryAfterSeconds) } }
    );
  }

  try {
    const body = await req.json();
    const parsed = emailOtpVerifySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid verification input.' },
        { status: 400 }
      );
    }

    const result = await verifyEmailOtp(parsed.data.email, parsed.data.otp);
    if (!result.ok || !result.adminEmail) {
      return NextResponse.json({ error: result.message }, { status: result.status });
    }

    // Create pre-auth session requiring TOTP enrollment/verification before dashboard access
    const { rawSessionToken, rawCsrfToken, expiresAt } = await createServerSession({
      adminEmail: result.adminEmail,
      stage: 'otp_verified_pending_totp',
      userAgent: req.headers.get('user-agent'),
    });

    const response = NextResponse.json({
      ok: true,
      stage: 'otp_verified_pending_totp',
      totpEnabled: Boolean(result.totpEnabled),
      csrfToken: rawCsrfToken,
      message: result.totpEnabled
        ? 'Email verified. Enter your authenticator code to complete sign-in.'
        : 'Email verified. Configure your authenticator app to finish setup.',
    });

    attachSessionCookie(response, rawSessionToken, expiresAt, req);
    return response;
  } catch {
    return NextResponse.json(
      { error: 'Authentication verification failed.' },
      { status: 500 }
    );
  }
}
