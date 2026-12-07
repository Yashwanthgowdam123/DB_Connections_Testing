import crypto from 'crypto';
import { getEncryptionMasterKeyBytes } from '@/lib/env';

export type HashDomain = 'otp-hmac-v1' | 'session-hmac-v1' | 'csrf-hmac-v1' | 'recovery-hmac-v1';

function deriveHmacKey(domain: HashDomain, masterKeyOverride?: string): Buffer {
  const masterKey = getEncryptionMasterKeyBytes(masterKeyOverride);
  const derived = crypto.hkdfSync(
    'sha256',
    masterKey,
    Buffer.from('supabase-health-monitor-hmac-v1', 'utf8'),
    Buffer.from(domain, 'utf8'),
    32
  );
  return Buffer.from(derived);
}

export function hmacDigest(value: string, domain: HashDomain, masterKeyOverride?: string): string {
  const key = deriveHmacKey(domain, masterKeyOverride);
  return crypto.createHmac('sha256', key).update(value, 'utf8').digest('hex');
}

export function generateOpaqueToken(byteLength = 32): string {
  return crypto.randomBytes(byteLength).toString('base64url');
}

export function generateSixDigitOtp(): string {
  const num = crypto.randomInt(100000, 1000000);
  return num.toString();
}

const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateRecoveryCodes(count = 8): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    let raw = '';
    for (let j = 0; j < 12; j++) {
      raw += RECOVERY_ALPHABET[crypto.randomInt(0, RECOVERY_ALPHABET.length)];
    }
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`);
  }
  return codes;
}

export function normalizeRecoveryCode(code: string): string {
  return code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function constantTimeEqualStrings(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

export function sanitizeErrorMessage(raw: unknown): string {
  const text =
    raw instanceof Error
      ? raw.message
      : typeof raw === 'string'
        ? raw
        : 'Unexpected monitoring error';

  const redacted = text
    // Redact JWTs
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED_TOKEN]')
    // Redact Supabase keys / Resend keys / Bearer headers
    .replace(/\b(sb_[a-zA-Z0-9_]+|re_[a-zA-Z0-9_]+|sbp_[a-zA-Z0-9_]+)\b/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    // Redact credentials in URLs
    .replace(/https?:\/\/[^:@\s]+:[^@\s]+@/gi, 'https://[REDACTED]@')
    .replace(/\s+/g, ' ')
    .trim();

  return redacted.slice(0, 280) || 'Unexpected error';
}
