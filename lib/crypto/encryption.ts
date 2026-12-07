import crypto from 'crypto';
import { getEncryptionMasterKeyBytes } from '@/lib/env';

export type EncryptionDomain = 'project-credentials-v1' | 'totp-secrets-v1';

const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const VERSION_PREFIX = 'v1';

function deriveAesKey(domain: EncryptionDomain, masterKeyOverride?: string): Buffer {
  const masterKey = getEncryptionMasterKeyBytes(masterKeyOverride);
  const derived = crypto.hkdfSync(
    'sha256',
    masterKey,
    Buffer.from('supabase-health-monitor-salt-v1', 'utf8'),
    Buffer.from(domain, 'utf8'),
    32
  );
  return Buffer.from(derived);
}

export function encryptSecret(
  plaintext: string,
  domain: EncryptionDomain,
  masterKeyOverride?: string
): string {
  if (!plaintext || plaintext.length === 0) {
    throw new Error('Cannot encrypt empty secret.');
  }

  const key = deriveAesKey(domain, masterKeyOverride);
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });

  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${VERSION_PREFIX}:${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecret(
  payload: string,
  domain: EncryptionDomain,
  masterKeyOverride?: string
): string {
  if (!payload || typeof payload !== 'string') {
    throw new Error('Invalid encrypted payload.');
  }

  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== VERSION_PREFIX) {
    throw new Error('Unsupported ciphertext format.');
  }

  const iv = Buffer.from(parts[1], 'base64');
  const authTag = Buffer.from(parts[2], 'base64');
  const ciphertext = Buffer.from(parts[3], 'base64');

  if (iv.length !== IV_LENGTH || authTag.length !== AUTH_TAG_LENGTH) {
    throw new Error('Malformed encryption metadata.');
  }

  const key = deriveAesKey(domain, masterKeyOverride);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

export function maskCredentialLabel(hasValue: boolean): string | null {
  return hasValue ? '••••••••••••••••••••••••' : null;
}
