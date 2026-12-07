import crypto from 'crypto';
import dns from 'dns/promises';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const securityRows = [
  {
    id: 'sec-1',
    admin_email: 'admin@example.com',
    totp_enabled: true,
    encrypted_totp_secret: 'v1:mock:mock:mock',
    pending_encrypted_totp_secret: null,
    last_totp_step: null,
    recovery_code_hashes: [] as string[],
    failed_totp_attempts: 0,
    totp_locked_until: null as string | null,
  },
];

vi.mock('@/lib/supabase/server', () => ({
  getAppSupabaseClient: () => ({
    from(table: string) {
      let emailFilter: string | null = null;
      let idFilter: string | null = null;
      let op: 'select' | 'update' | 'insert' = 'select';
      let updatePayload: Record<string, unknown> | null = null;

      const builder: Record<string, unknown> = {
        select() {
          return builder;
        },
        update(data: Record<string, unknown>) {
          op = 'update';
          updatePayload = data;
          return builder;
        },
        insert() {
          op = 'insert';
          return builder;
        },
        eq(col: string, val: string) {
          if (col === 'admin_email') emailFilter = val;
          if (col === 'id') idFilter = val;
          return builder;
        },
        async maybeSingle() {
          return exec();
        },
        async single() {
          return exec();
        },
        then(resolve: (v: { data: unknown; error: unknown }) => void) {
          return exec().then(resolve);
        },
      };

      async function exec() {
        if (table !== 'admin_security') {
          return { data: null, error: null };
        }
        const matched = securityRows.filter((row) => {
          if (emailFilter && row.admin_email !== emailFilter) return false;
          if (idFilter && row.id !== idFilter) return false;
          return true;
        });
        if (op === 'update' && updatePayload) {
          for (const row of matched) Object.assign(row, updatePayload);
          return { data: matched[0] ?? null, error: null };
        }
        return { data: matched[0] ?? null, error: null };
      }

      return builder;
    },
  }),
}));

describe('Enterprise security hardening controls', () => {
  beforeEach(() => {
    process.env.ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
    process.env.SUPABASE_URL = 'https://appdb.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-placeholder-key-1234567890';
    process.env.RESEND_API_KEY = 're_test_key';
    process.env.RESEND_FROM_EMAIL = 'otp@example.com';
    process.env.ADMIN_EMAIL = 'admin@example.com';
    process.env.CRON_SECRET = 'cron-secret-placeholder-1234567890';
    securityRows[0].failed_totp_attempts = 0;
    securityRows[0].totp_locked_until = null;
  });

  it('blocks SSRF targets via URL rules and DNS resolution checks', async () => {
    const {
      assertSafeResolvedTarget,
      isPrivateOrReservedIp,
      validateSupabaseProjectUrl,
    } = await import('@/lib/validation/ssrf');

    expect(validateSupabaseProjectUrl('http://proj.supabase.co').valid).toBe(false);
    expect(validateSupabaseProjectUrl('https://localhost').valid).toBe(false);
    expect(validateSupabaseProjectUrl('https://169.254.169.254').valid).toBe(false);
    expect(validateSupabaseProjectUrl('https://metadata.google.internal').valid).toBe(false);
    expect(validateSupabaseProjectUrl('https://proj.supabase.co:8443').valid).toBe(false);
    expect(validateSupabaseProjectUrl('https://user:pass@proj.supabase.co').valid).toBe(false);
    expect(validateSupabaseProjectUrl('https://evil.example.com').valid).toBe(false);
    expect(validateSupabaseProjectUrl('https://my-app-123.supabase.co').valid).toBe(true);

    expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:7f00:1')).toBe(true);
    expect(isPrivateOrReservedIp('2606:4700:4700::1111')).toBe(false);
    expect(isPrivateOrReservedIp('104.18.38.10')).toBe(false);

    const lookupSpy = vi
      .spyOn(dns, 'lookup')
      .mockResolvedValueOnce([{ address: '169.254.169.254', family: 4 }] as never);

    await expect(assertSafeResolvedTarget('https://rebind-test.supabase.co/rest/v1/')).rejects.toThrow(
      /private or reserved network address/i
    );

    lookupSpy.mockResolvedValueOnce([{ address: '104.18.38.10', family: 4 }] as never);
    await expect(
      assertSafeResolvedTarget('https://valid-proj.supabase.co/rest/v1/')
    ).resolves.toBeUndefined();

    lookupSpy.mockRestore();
  });

  it('enforces lockout across repeated failed recovery code attempts', async () => {
    const { hmacDigest, normalizeRecoveryCode } = await import('@/lib/crypto/tokens');
    const { verifyAndConsumeRecoveryCode } = await import('@/lib/auth/totp');

    const realCode = 'ABCD-EFGH-JKLM';
    securityRows[0].recovery_code_hashes = [
      hmacDigest(normalizeRecoveryCode(realCode), 'recovery-hmac-v1'),
    ];

    for (let attempt = 0; attempt < 5; attempt++) {
      const res = await verifyAndConsumeRecoveryCode('admin@example.com', 'ZZZZ-ZZZZ-ZZZZ');
      expect(res.ok).toBe(false);
      expect(res.status).toBe(401);
    }

    // Even valid recovery code is blocked once locked out
    const lockedRes = await verifyAndConsumeRecoveryCode('admin@example.com', realCode);
    expect(lockedRes.ok).toBe(false);
    expect(lockedRes.status).toBe(429);
  });

  it('neutralizes CSV spreadsheet formula injection including leading whitespace', async () => {
    const { escapeCsvCell } = await import('@/app/api/monitor/history/route');

    expect(escapeCsvCell('=CMD("calc")')).toBe('"\'=CMD(""calc"")"');
    expect(escapeCsvCell('  =1+1')).toBe("'\x20\x20=1+1");
    expect(escapeCsvCell('+2+3')).toBe("'+2+3");
    expect(escapeCsvCell('-cmd')).toBe("'-cmd");
    expect(escapeCsvCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
    expect(escapeCsvCell('\tHYPERLINK("https://bad")')).toBe('"\'\tHYPERLINK(""https://bad"")"');
    expect(escapeCsvCell('Healthy Project')).toBe('Healthy Project');
  });

  it('enforces sliding-window per-IP rate limiting and redacts secrets from errors', async () => {
    const { checkSlidingWindowRateLimit, clearRateLimitStoreForTests } = await import(
      '@/lib/security/rate-limit'
    );
    const { sanitizeErrorMessage } = await import('@/lib/crypto/tokens');

    clearRateLimitStoreForTests();
    for (let i = 0; i < 3; i++) {
      expect(
        checkSlidingWindowRateLimit({
          bucket: 'test-bucket',
          key: '203.0.113.10',
          maxRequests: 3,
          windowMs: 60_000,
        }).allowed
      ).toBe(true);
    }

    const blocked = checkSlidingWindowRateLimit({
      bucket: 'test-bucket',
      key: '203.0.113.10',
      maxRequests: 3,
      windowMs: 60_000,
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);

    const leaked = sanitizeErrorMessage(
      'Failed Bearer eyJhbGciOi.payloadPart.sigPart with key re_secret123 and https://admin:superpass@db.supabase.co'
    );
    expect(leaked).not.toContain('eyJhbGciOi');
    expect(leaked).not.toContain('re_secret123');
    expect(leaked).not.toContain('superpass');
  });
});
