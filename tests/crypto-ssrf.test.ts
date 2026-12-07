import crypto from 'crypto';
import { describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret } from '@/lib/crypto/encryption';
import {
  constantTimeEqualStrings,
  generateRecoveryCodes,
  generateSixDigitOtp,
  hmacDigest,
  sanitizeErrorMessage,
} from '@/lib/crypto/tokens';
import { validateSupabaseProjectUrl } from '@/lib/validation/ssrf';

const TEST_MASTER_KEY = crypto.randomBytes(32).toString('base64');

describe('Credential encryption and cryptographic hygiene', () => {
  it('encrypts and decrypts secrets with unique random IVs per call', () => {
    const plaintext = 'sb_secret_example_credential_value_12345';
    const c1 = encryptSecret(plaintext, 'project-credentials-v1', TEST_MASTER_KEY);
    const c2 = encryptSecret(plaintext, 'project-credentials-v1', TEST_MASTER_KEY);

    expect(c1).not.toEqual(c2);
    expect(c1.startsWith('v1:')).toBe(true);
    expect(decryptSecret(c1, 'project-credentials-v1', TEST_MASTER_KEY)).toBe(plaintext);
    expect(decryptSecret(c2, 'project-credentials-v1', TEST_MASTER_KEY)).toBe(plaintext);
  });

  it('rejects tampered ciphertext or wrong domain', () => {
    const encrypted = encryptSecret('secret-totp-base32', 'totp-secrets-v1', TEST_MASTER_KEY);
    expect(() =>
      decryptSecret(encrypted, 'project-credentials-v1', TEST_MASTER_KEY)
    ).toThrow();

    const parts = encrypted.split(':');
    parts[3] = Buffer.from('tampered-payload').toString('base64');
    expect(() =>
      decryptSecret(parts.join(':'), 'totp-secrets-v1', TEST_MASTER_KEY)
    ).toThrow();
  });

  it('generates 6-digit OTPs, unambiguous recovery codes, and domain-separated HMACs', () => {
    const otp = generateSixDigitOtp();
    expect(otp).toMatch(/^\d{6}$/);

    const codes = generateRecoveryCodes(8);
    expect(codes).toHaveLength(8);
    expect(new Set(codes).size).toBe(8);
    for (const c of codes) {
      expect(c).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    }

    const h1 = hmacDigest(otp, 'otp-hmac-v1', TEST_MASTER_KEY);
    const h2 = hmacDigest(otp, 'session-hmac-v1', TEST_MASTER_KEY);
    expect(h1).not.toEqual(h2);
    expect(constantTimeEqualStrings(h1, h1)).toBe(true);
    expect(constantTimeEqualStrings(h1, h2)).toBe(false);
  });

  it('redacts sensitive JWTs, API keys, and Bearer tokens from error messages', () => {
    const raw =
      'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.signature123 failed with re_abc123XYZ and sb_secret_xyz999';
    const sanitized = sanitizeErrorMessage(raw);

    expect(sanitized).not.toContain('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9');
    expect(sanitized).not.toContain('re_abc123XYZ');
    expect(sanitized).not.toContain('sb_secret_xyz999');
    expect(sanitized).toContain('[REDACTED');
  });
});

describe('SSRF protection and Supabase URL validation', () => {
  it('accepts valid HTTPS Supabase URLs and normalizes trailing slashes', () => {
    const res = validateSupabaseProjectUrl('https://abcdefghijklmno.supabase.co/');
    expect(res.valid).toBe(true);
    expect(res.normalizedUrl).toBe('https://abcdefghijklmno.supabase.co');
  });

  it('blocks non-HTTPS, localhost, private IPs, metadata endpoints, ports, credentials, and paths', () => {
    const blockedUrls = [
      'http://abcdefghijklmno.supabase.co',
      'https://localhost',
      'https://127.0.0.1',
      'https://169.254.169.254/latest/meta-data',
      'https://10.0.0.1',
      'https://172.16.0.5',
      'https://192.168.1.10',
      'https://[::1]',
      'https://user:pass@abcdefghijklmno.supabase.co',
      'https://abcdefghijklmno.supabase.co:8443',
      'https://abcdefghijklmno.supabase.co/rest/v1',
      'https://evil.example.com',
      'https://supabase.co.evil.com',
    ];

    for (const candidate of blockedUrls) {
      const result = validateSupabaseProjectUrl(candidate);
      expect(result.valid, `Expected URL to be blocked: ${candidate}`).toBe(false);
    }
  });
});
