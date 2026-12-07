import { cookies, headers } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';
import { getEnvConfig, getEnvReadiness } from '@/lib/env';
import { constantTimeEqualStrings, generateOpaqueToken, hmacDigest } from '@/lib/crypto/tokens';
import { getAppSupabaseClient } from '@/lib/supabase/server';

export const SESSION_COOKIE_NAME = 'shm_session';
const PRE_AUTH_TTL_MS = 10 * 60 * 1000;
const AUTHENTICATED_TTL_MS = 12 * 60 * 60 * 1000;

export type SessionStage = 'otp_verified_pending_totp' | 'authenticated';

export interface ActiveSession {
  id: string;
  adminEmail: string;
  stage: SessionStage;
  csrfTokenHash: string;
  totpVerifiedAt: string | null;
  expiresAt: string;
}

function isHttpsRequest(req?: NextRequest | Headers): boolean {
  if (process.env.NODE_ENV === 'production') {
    return true;
  }
  if (!req) return false;
  const h = req instanceof Headers ? req : req.headers;
  const proto = h.get('x-forwarded-proto');
  if (proto === 'https') return true;
  const origin = h.get('origin') ?? '';
  if (origin.startsWith('https://')) return true;
  return false;
}

export function attachSessionCookie(
  res: NextResponse,
  rawToken: string,
  expiresAt: Date,
  req: NextRequest
): void {
  const secure = isHttpsRequest(req);
  res.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: rawToken,
    httpOnly: true,
    secure,
    sameSite: secure ? 'none' : 'lax',
    partitioned: secure ? true : undefined,
    path: '/',
    expires: expiresAt,
  });
}

export function clearSessionCookie(res: NextResponse, req: NextRequest): void {
  const secure = isHttpsRequest(req);
  res.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: '',
    httpOnly: true,
    secure,
    sameSite: secure ? 'none' : 'lax',
    partitioned: secure ? true : undefined,
    path: '/',
    maxAge: 0,
  });
}

export function deriveSessionCsrfToken(sessionId: string): string {
  return hmacDigest(`session-csrf:${sessionId}`, 'csrf-hmac-v1');
}

export async function createServerSession(params: {
  adminEmail: string;
  stage: SessionStage;
  userAgent?: string | null;
}): Promise<{
  session: ActiveSession;
  rawSessionToken: string;
  rawCsrfToken: string;
  expiresAt: Date;
}> {
  const supabase = getAppSupabaseClient();
  const now = new Date();
  const ttlMs = params.stage === 'authenticated' ? AUTHENTICATED_TTL_MS : PRE_AUTH_TTL_MS;
  const expiresAt = new Date(now.getTime() + ttlMs);

  const rawSessionToken = generateOpaqueToken(32);
  const sessionTokenHash = hmacDigest(rawSessionToken, 'session-hmac-v1');
  const placeholderCsrfHash = hmacDigest(generateOpaqueToken(16), 'csrf-hmac-v1');

  const { data, error } = await supabase
    .from('admin_sessions')
    .insert({
      admin_email: params.adminEmail.trim().toLowerCase(),
      session_token_hash: sessionTokenHash,
      csrf_token_hash: placeholderCsrfHash,
      auth_stage: params.stage,
      totp_verified_at: params.stage === 'authenticated' ? now.toISOString() : null,
      expires_at: expiresAt.toISOString(),
      user_agent: (params.userAgent ?? '').slice(0, 250) || null,
    })
    .select('id, admin_email, auth_stage, csrf_token_hash, totp_verified_at, expires_at')
    .single();

  if (error || !data) {
    throw new Error('Failed to create administrator session.');
  }

  const rawCsrfToken = deriveSessionCsrfToken(data.id);
  const csrfTokenHash = hmacDigest(rawCsrfToken, 'csrf-hmac-v1');

  await supabase
    .from('admin_sessions')
    .update({ csrf_token_hash: csrfTokenHash })
    .eq('id', data.id);

  return {
    session: {
      id: data.id,
      adminEmail: data.admin_email,
      stage: data.auth_stage as SessionStage,
      csrfTokenHash,
      totpVerifiedAt: data.totp_verified_at,
      expiresAt: data.expires_at,
    },
    rawSessionToken,
    rawCsrfToken,
    expiresAt,
  };
}

export async function revokeSessionById(sessionId: string): Promise<void> {
  const supabase = getAppSupabaseClient();
  await supabase
    .from('admin_sessions')
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', sessionId);
}

export async function revokeAllSessionsForAdmin(adminEmail: string): Promise<void> {
  const supabase = getAppSupabaseClient();
  await supabase
    .from('admin_sessions')
    .update({ revoked_at: new Date().toISOString() })
    .eq('admin_email', adminEmail.trim().toLowerCase())
    .is('revoked_at', null);
}

async function resolveSessionFromToken(rawToken: string | undefined): Promise<ActiveSession | null> {
  if (!rawToken || rawToken.trim().length < 16) return null;
  if (!getEnvReadiness().configured) return null;

  const config = getEnvConfig();
  const tokenHash = hmacDigest(rawToken.trim(), 'session-hmac-v1');
  const supabase = getAppSupabaseClient();

  const { data, error } = await supabase
    .from('admin_sessions')
    .select('id, admin_email, auth_stage, csrf_token_hash, totp_verified_at, expires_at, revoked_at')
    .eq('session_token_hash', tokenHash)
    .is('revoked_at', null)
    .maybeSingle();

  if (error || !data) return null;

  if (new Date(data.expires_at).getTime() <= Date.now()) {
    await revokeSessionById(data.id);
    return null;
  }

  if (!constantTimeEqualStrings(data.admin_email.toLowerCase(), config.adminEmail)) {
    return null;
  }

  return {
    id: data.id,
    adminEmail: data.admin_email,
    stage: data.auth_stage as SessionStage,
    csrfTokenHash: data.csrf_token_hash,
    totpVerifiedAt: data.totp_verified_at,
    expiresAt: data.expires_at,
  };
}

export async function getServerComponentSession(): Promise<ActiveSession | null> {
  try {
    const cookieStore = await cookies();
    const raw = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    return await resolveSessionFromToken(raw);
  } catch {
    return null;
  }
}

export function verifyRequestOrigin(req: NextRequest): boolean {
  const rawHost = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
  const host = rawHost?.split(',')[0]?.trim().toLowerCase();
  if (!host) {
    return true;
  }

  const origin = req.headers.get('origin');
  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      return originHost === host;
    } catch {
      return false;
    }
  }

  const referer = req.headers.get('referer');
  if (referer) {
    try {
      const refererHost = new URL(referer).host.toLowerCase();
      return refererHost === host;
    } catch {
      return false;
    }
  }

  return true;
}

export function verifyCsrfHeader(req: NextRequest, session: ActiveSession): boolean {
  const headerToken = req.headers.get('x-csrf-token');
  if (!headerToken || headerToken.trim().length < 16) {
    return false;
  }
  const expectedRaw = deriveSessionCsrfToken(session.id);
  const candidateHash = hmacDigest(headerToken.trim(), 'csrf-hmac-v1');
  return (
    constantTimeEqualStrings(headerToken.trim(), expectedRaw) &&
    constantTimeEqualStrings(candidateHash, session.csrfTokenHash)
  );
}

export async function requireApiSession(
  req: NextRequest,
  options: {
    allowPreAuth?: boolean;
    requireCsrf?: boolean;
  } = {}
): Promise<
  | { ok: true; session: ActiveSession }
  | { ok: false; response: NextResponse }
> {
  if (!getEnvReadiness().configured) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Application environment configuration is incomplete.' },
        { status: 503 }
      ),
    };
  }

  const rawToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = await resolveSessionFromToken(rawToken);

  if (!session) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    };
  }

  if (!options.allowPreAuth && session.stage !== 'authenticated') {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Two-factor authentication verification required.' },
        { status: 403 }
      ),
    };
  }

  const isMutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase());
  const shouldCheckCsrf = options.requireCsrf ?? isMutating;

  if (shouldCheckCsrf) {
    if (!verifyRequestOrigin(req) || !verifyCsrfHeader(req, session)) {
      return {
        ok: false,
        response: NextResponse.json({ error: 'Invalid security token or origin.' }, { status: 403 }),
      };
    }
  }

  const supabase = getAppSupabaseClient();
  await supabase
    .from('admin_sessions')
    .update({ last_active_at: new Date().toISOString() })
    .eq('id', session.id);

  return { ok: true, session };
}

export async function getRequestHeadersSafe(): Promise<Headers> {
  return await headers();
}
