import { NextRequest, NextResponse } from 'next/server';
import { getEnvReadiness } from '@/lib/env';
import {
  deriveSessionCsrfToken,
  requireApiSession,
} from '@/lib/auth/session';
import { getOrCreateAdminSecurity } from '@/lib/auth/totp';

export async function GET(req: NextRequest) {
  const readiness = getEnvReadiness();
  if (!readiness.configured) {
    return NextResponse.json({
      configured: false,
      missingEnvVars: readiness.missingEnvVars,
      authenticated: false,
      stage: 'unauthenticated',
      adminEmail: null,
      totpEnabled: false,
      csrfToken: null,
      expiresAt: null,
      totpVerifiedAt: null,
    });
  }

  const auth = await requireApiSession(req, { allowPreAuth: true, requireCsrf: false });
  if (!auth.ok) {
    return NextResponse.json({
      configured: true,
      missingEnvVars: [],
      authenticated: false,
      stage: 'unauthenticated',
      adminEmail: null,
      totpEnabled: false,
      csrfToken: null,
      expiresAt: null,
      totpVerifiedAt: null,
    });
  }

  let totpEnabled = false;
  try {
    const security = await getOrCreateAdminSecurity(auth.session.adminEmail);
    totpEnabled = security.totp_enabled;
  } catch {
    totpEnabled = false;
  }

  return NextResponse.json({
    configured: true,
    missingEnvVars: [],
    authenticated: auth.session.stage === 'authenticated',
    stage: auth.session.stage,
    adminEmail: auth.session.adminEmail,
    totpEnabled,
    csrfToken: deriveSessionCsrfToken(auth.session.id),
    expiresAt: auth.session.expiresAt,
    totpVerifiedAt: auth.session.totpVerifiedAt,
  });
}
