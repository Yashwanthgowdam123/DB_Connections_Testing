import { NextRequest, NextResponse } from 'next/server';
import {
  attachSessionCookie,
  createServerSession,
  requireApiSession,
  revokeSessionById,
} from '@/lib/auth/session';
import { verifyAndConsumeRecoveryCode } from '@/lib/auth/totp';
import { recoveryVerifySchema } from '@/lib/validation/schemas';

export async function POST(req: NextRequest) {
  const auth = await requireApiSession(req, { allowPreAuth: true, requireCsrf: true });
  if (!auth.ok) {
    return auth.response;
  }

  try {
    const body = await req.json();
    const parsed = recoveryVerifySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid recovery code.' },
        { status: 400 }
      );
    }

    const result = await verifyAndConsumeRecoveryCode(
      auth.session.adminEmail,
      parsed.data.recoveryCode
    );
    if (!result.ok) {
      return NextResponse.json({ error: result.message }, { status: result.status });
    }

    await revokeSessionById(auth.session.id);

    const { rawSessionToken, rawCsrfToken, expiresAt } = await createServerSession({
      adminEmail: auth.session.adminEmail,
      stage: 'authenticated',
      userAgent: req.headers.get('user-agent'),
    });

    const response = NextResponse.json({
      ok: true,
      authenticated: true,
      remainingCount: result.remainingCount ?? 0,
      csrfToken: rawCsrfToken,
      message: 'Recovery code accepted.',
    });

    attachSessionCookie(response, rawSessionToken, expiresAt, req);
    return response;
  } catch {
    return NextResponse.json(
      { error: 'Unable to verify recovery code.' },
      { status: 500 }
    );
  }
}
