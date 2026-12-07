import { NextRequest, NextResponse } from 'next/server';
import {
  attachSessionCookie,
  createServerSession,
  requireApiSession,
  revokeSessionById,
} from '@/lib/auth/session';
import { verifyTotpCode } from '@/lib/auth/totp';
import { totpVerifySchema } from '@/lib/validation/schemas';

export async function POST(req: NextRequest) {
  const auth = await requireApiSession(req, { allowPreAuth: true, requireCsrf: true });
  if (!auth.ok) {
    return auth.response;
  }

  try {
    const body = await req.json();
    const parsed = totpVerifySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid authenticator code.' },
        { status: 400 }
      );
    }

    const result = await verifyTotpCode(auth.session.adminEmail, parsed.data.code);
    if (!result.ok) {
      return NextResponse.json({ error: result.message }, { status: result.status });
    }

    // Rotate session token when upgrading to full authenticated session
    await revokeSessionById(auth.session.id);

    const { rawSessionToken, rawCsrfToken, expiresAt } = await createServerSession({
      adminEmail: auth.session.adminEmail,
      stage: 'authenticated',
      userAgent: req.headers.get('user-agent'),
    });

    const response = NextResponse.json({
      ok: true,
      authenticated: true,
      enrolledNow: Boolean(result.enrolledNow),
      ...(result.recoveryCodes ? { recoveryCodes: result.recoveryCodes } : {}),
      csrfToken: rawCsrfToken,
      message: result.message,
    });

    attachSessionCookie(response, rawSessionToken, expiresAt, req);
    return response;
  } catch {
    return NextResponse.json(
      { error: 'Unable to verify authenticator code.' },
      { status: 500 }
    );
  }
}
