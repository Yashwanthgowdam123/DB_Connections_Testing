import { NextRequest, NextResponse } from 'next/server';
import {
  clearSessionCookie,
  requireApiSession,
  revokeSessionById,
} from '@/lib/auth/session';

export async function POST(req: NextRequest) {
  const auth = await requireApiSession(req, { allowPreAuth: true, requireCsrf: true });
  if (auth.ok) {
    await revokeSessionById(auth.session.id);
  }

  const response = NextResponse.json({ ok: true });
  clearSessionCookie(response, req);
  return response;
}
