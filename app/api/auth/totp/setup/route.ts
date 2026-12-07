import { NextRequest, NextResponse } from 'next/server';
import { requireApiSession } from '@/lib/auth/session';
import { beginTotpEnrollment } from '@/lib/auth/totp';

export async function POST(req: NextRequest) {
  const auth = await requireApiSession(req, { allowPreAuth: true, requireCsrf: true });
  if (!auth.ok) {
    return auth.response;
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
