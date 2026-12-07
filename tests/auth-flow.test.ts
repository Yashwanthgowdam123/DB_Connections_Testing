import crypto from 'crypto';
import * as OTPAuth from 'otpauth';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const state = {
  otpChallenges: [] as Array<Record<string, unknown>>,
  adminSecurity: [] as Array<Record<string, unknown>>,
  adminSessions: [] as Array<Record<string, unknown>>,
  sentEmails: [] as Array<{ to: string; otpExtracted: boolean }>,
};

function createSupabaseMock() {
  return {
    from(table: string) {
      const filters: Array<(row: Record<string, unknown>) => boolean> = [];
      let orderCol: string | null = null;
      let orderAsc = true;
      let limitCount: number | null = null;
      let operation: 'select' | 'insert' | 'update' | 'delete' = 'select';
      let payload: Record<string, unknown> | null = null;

      const builder: Record<string, unknown> = {
        select() {
          return builder;
        },
        insert(data: Record<string, unknown>) {
          operation = 'insert';
          payload = data;
          return builder;
        },
        update(data: Record<string, unknown>) {
          operation = 'update';
          payload = data;
          return builder;
        },
        delete() {
          operation = 'delete';
          return builder;
        },
        eq(col: string, val: unknown) {
          filters.push((row) => row[col] === val);
          return builder;
        },
        is(col: string, val: unknown) {
          filters.push((row) => (row[col] ?? null) === val);
          return builder;
        },
        gte(col: string, val: string) {
          filters.push((row) => String(row[col] ?? '') >= val);
          return builder;
        },
        order(col: string, opts?: { ascending?: boolean }) {
          orderCol = col;
          orderAsc = opts?.ascending ?? true;
          return builder;
        },
        limit(n: number) {
          limitCount = n;
          return builder;
        },
        async maybeSingle() {
          const res = await execute();
          return { data: res.data?.[0] ?? null, error: null };
        },
        async single() {
          const res = await execute();
          return { data: res.data?.[0] ?? null, error: null };
        },
        then(resolve: (value: { data: Record<string, unknown>[] | null; error: null }) => void) {
          return execute().then(resolve);
        },
      };

      async function execute() {
        const list =
          table === 'otp_challenges'
            ? state.otpChallenges
            : table === 'admin_security'
              ? state.adminSecurity
              : state.adminSessions;

        if (operation === 'insert' && payload) {
          const newRow = {
            id: crypto.randomUUID(),
            created_at: new Date().toISOString(),
            ...payload,
          };
          list.push(newRow);
          return { data: [newRow], error: null };
        }

        const matched = list.filter((row) => filters.every((fn) => fn(row)));

        if (operation === 'update' && payload) {
          for (const row of matched) {
            Object.assign(row, payload);
          }
          return { data: matched, error: null };
        }

        let sorted = [...matched];
        if (orderCol) {
          sorted.sort((a, b) => {
            const cmp = String(a[orderCol!] ?? '').localeCompare(String(b[orderCol!] ?? ''));
            return orderAsc ? cmp : -cmp;
          });
        }
        if (limitCount !== null) {
          sorted = sorted.slice(0, limitCount);
        }
        return { data: sorted, error: null };
      }

      return builder;
    },
  };
}

vi.mock('@/lib/supabase/server', () => ({
  getAppSupabaseClient: () => createSupabaseMock(),
}));

let lastGeneratedOtp = '';
vi.mock('@/lib/resend/otp-email', () => ({
  sendAdminOtpEmail: async (to: string, code: string) => {
    lastGeneratedOtp = code;
    state.sentEmails.push({ to, otpExtracted: /^\d{6}$/.test(code) });
  },
}));

describe('Authentication security: Email OTP, TOTP enrollment, replay prevention, and session guards', () => {
  beforeEach(() => {
    state.otpChallenges = [];
    state.adminSecurity = [];
    state.adminSessions = [];
    state.sentEmails = [];
    lastGeneratedOtp = '';

    process.env.SUPABASE_URL = 'https://appdbref.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key-1234567890';
    process.env.RESEND_API_KEY = 're_test_key';
    process.env.RESEND_FROM_EMAIL = 'monitor@example.com';
    process.env.ADMIN_EMAIL = 'admin@example.com';
    process.env.ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
    process.env.CRON_SECRET = 'super-secret-cron-token-12345';
  });

  it('enforces valid email OTP login, rejects invalid/expired/replayed OTPs, and enforces rate limits', async () => {
    const { requestEmailOtp, verifyEmailOtp } = await import('@/lib/auth/otp');

    // Wrong email rejected generically
    const wrongEmail = await requestEmailOtp('attacker@example.com');
    expect(wrongEmail.ok).toBe(false);
    expect(wrongEmail.status).toBe(401);

    // Valid request succeeds and sends 6-digit OTP
    const okReq = await requestEmailOtp('admin@example.com');
    expect(okReq.ok).toBe(true);
    expect(lastGeneratedOtp).toMatch(/^\d{6}$/);

    // Immediate resend triggers 60-second rate limit
    const rateLimited = await requestEmailOtp('admin@example.com');
    expect(rateLimited.ok).toBe(false);
    expect(rateLimited.status).toBe(429);

    // Wrong OTP fails and increments attempt count
    const wrongOtp = await verifyEmailOtp('admin@example.com', '000000');
    expect(wrongOtp.ok).toBe(false);
    expect(state.otpChallenges[0].attempts).toBe(1);

    // Valid OTP succeeds once
    const validOtp = await verifyEmailOtp('admin@example.com', lastGeneratedOtp);
    expect(validOtp.ok).toBe(true);

    // Replay of same OTP is rejected
    const replayOtp = await verifyEmailOtp('admin@example.com', lastGeneratedOtp);
    expect(replayOtp.ok).toBe(false);

    // Expired OTP is rejected
    state.otpChallenges[0].consumed_at = null;
    state.otpChallenges[0].expires_at = new Date(Date.now() - 10_000).toISOString();
    const expiredOtp = await verifyEmailOtp('admin@example.com', lastGeneratedOtp);
    expect(expiredOtp.ok).toBe(false);
  });

  it('enforces TOTP enrollment, rejects invalid codes, and blocks TOTP code replay', async () => {
    const { beginTotpEnrollment, verifyTotpCode } = await import('@/lib/auth/totp');

    const enroll = await beginTotpEnrollment('admin@example.com');
    expect(enroll.qrCodeDataUrl.startsWith('data:image/png;base64,')).toBe(true);
    expect(enroll.manualKey.length).toBeGreaterThanOrEqual(16);

    // Invalid TOTP code fails
    const badTotp = await verifyTotpCode('admin@example.com', '999999');
    expect(badTotp.ok).toBe(false);

    // Generate genuine current TOTP code
    const totp = new OTPAuth.TOTP({
      issuer: 'Supabase Health Monitor',
      label: 'admin@example.com',
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(enroll.manualKey),
    });
    const liveCode = totp.generate();

    const firstVerify = await verifyTotpCode('admin@example.com', liveCode);
    expect(firstVerify.ok).toBe(true);
    expect(firstVerify.enrolledNow).toBe(true);
    expect(firstVerify.recoveryCodes).toHaveLength(8);

    // Replaying the exact same TOTP code in the same 30s window is blocked
    const replayVerify = await verifyTotpCode('admin@example.com', liveCode);
    expect(replayVerify.ok).toBe(false);
    expect(replayVerify.status).toBe(401);
  });

  it('rejects unauthorized API access, expired sessions, pre-auth sessions, and invalid CRON_SECRET', async () => {
    const { createServerSession, requireApiSession, SESSION_COOKIE_NAME } = await import(
      '@/lib/auth/session'
    );
    const { POST: runMonitorPost } = await import('@/app/api/monitor/run/route');

    // Unauthenticated request returns 401
    const unauthReq = new NextRequest('http://localhost:3000/api/projects');
    const unauthCheck = await requireApiSession(unauthReq);
    expect(unauthCheck.ok).toBe(false);
    if (!unauthCheck.ok) {
      expect(unauthCheck.response.status).toBe(401);
    }

    // Pre-auth session (OTP verified, TOTP pending) cannot access protected APIs
    const preAuth = await createServerSession({
      adminEmail: 'admin@example.com',
      stage: 'otp_verified_pending_totp',
    });
    const preAuthReq = new NextRequest('http://localhost:3000/api/projects', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${preAuth.rawSessionToken}` },
    });
    const preAuthCheck = await requireApiSession(preAuthReq);
    expect(preAuthCheck.ok).toBe(false);
    if (!preAuthCheck.ok) {
      expect(preAuthCheck.response.status).toBe(403);
    }

    // Expired authenticated session is rejected
    const expiredSess = await createServerSession({
      adminEmail: 'admin@example.com',
      stage: 'authenticated',
    });
    state.adminSessions[1].expires_at = new Date(Date.now() - 5000).toISOString();
    const expiredReq = new NextRequest('http://localhost:3000/api/projects', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${expiredSess.rawSessionToken}` },
    });
    const expiredCheck = await requireApiSession(expiredReq);
    expect(expiredCheck.ok).toBe(false);

    // Invalid CRON_SECRET returns 401
    const badCronReq = new NextRequest('http://localhost:3000/api/monitor/run', {
      method: 'POST',
      headers: { authorization: 'Bearer wrong-cron-secret' },
    });
    const cronRes = await runMonitorPost(badCronReq);
    expect(cronRes.status).toBe(401);
  });
});
