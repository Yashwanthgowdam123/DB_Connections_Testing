import * as OTPAuth from 'otpauth';
import QRCode from 'qrcode';
import { decryptSecret, encryptSecret } from '@/lib/crypto/encryption';
import {
  constantTimeEqualStrings,
  generateRecoveryCodes,
  hmacDigest,
  normalizeRecoveryCode,
} from '@/lib/crypto/tokens';
import { getAppSupabaseClient } from '@/lib/supabase/server';

const ISSUER_NAME = 'Supabase Health Monitor';
const MAX_TOTP_ATTEMPTS = 5;
const TOTP_LOCKOUT_MS = 5 * 60 * 1000;

interface AdminSecurityRow {
  id: string;
  admin_email: string;
  totp_enabled: boolean;
  encrypted_totp_secret: string | null;
  pending_encrypted_totp_secret: string | null;
  last_totp_step: number | null;
  recovery_code_hashes: string[];
  failed_totp_attempts: number;
  totp_locked_until: string | null;
}

export function buildTotpInstance(adminEmail: string, base32Secret: string): OTPAuth.TOTP {
  return new OTPAuth.TOTP({
    issuer: ISSUER_NAME,
    label: adminEmail,
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(base32Secret),
  });
}

export async function getOrCreateAdminSecurity(adminEmail: string): Promise<AdminSecurityRow> {
  const supabase = getAppSupabaseClient();
  const normalized = adminEmail.trim().toLowerCase();

  const { data: existing, error } = await supabase
    .from('admin_security')
    .select('*')
    .eq('admin_email', normalized)
    .maybeSingle();

  if (error) {
    throw new Error('Failed to load administrator security state.');
  }

  if (existing) {
    return existing as AdminSecurityRow;
  }

  const { data: created, error: createError } = await supabase
    .from('admin_security')
    .insert({
      admin_email: normalized,
      totp_enabled: false,
      recovery_code_hashes: [],
    })
    .select('*')
    .single();

  if (createError || !created) {
    throw new Error('Failed to initialize administrator security state.');
  }

  return created as AdminSecurityRow;
}

export async function beginTotpEnrollment(adminEmail: string): Promise<{
  qrCodeDataUrl: string;
  manualKey: string;
  issuer: string;
  accountName: string;
}> {
  const security = await getOrCreateAdminSecurity(adminEmail);

  if (security.totp_enabled) {
    throw new Error('Authenticator two-factor verification is already enabled.');
  }

  const secret = new OTPAuth.Secret({ size: 20 });
  const totp = new OTPAuth.TOTP({
    issuer: ISSUER_NAME,
    label: adminEmail,
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret,
  });

  const encryptedPending = encryptSecret(secret.base32, 'totp-secrets-v1');
  const supabase = getAppSupabaseClient();

  const { error } = await supabase
    .from('admin_security')
    .update({ pending_encrypted_totp_secret: encryptedPending })
    .eq('id', security.id);

  if (error) {
    throw new Error('Failed to store pending authenticator configuration.');
  }

  const qrCodeDataUrl = await QRCode.toDataURL(totp.toString(), {
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 220,
    color: {
      dark: '#0f172a',
      light: '#ffffff',
    },
  });

  return {
    qrCodeDataUrl,
    manualKey: secret.base32,
    issuer: ISSUER_NAME,
    accountName: adminEmail,
  };
}

export async function verifyTotpCode(
  adminEmail: string,
  code: string
): Promise<{
  ok: boolean;
  status: number;
  message: string;
  enrolledNow?: boolean;
  recoveryCodes?: string[];
}> {
  const security = await getOrCreateAdminSecurity(adminEmail);
  const supabase = getAppSupabaseClient();
  const now = new Date();

  if (security.totp_locked_until && new Date(security.totp_locked_until).getTime() > now.getTime()) {
    return {
      ok: false,
      status: 429,
      message: 'Too many failed authenticator attempts. Please wait a few minutes and try again.',
    };
  }

  const isEnrolling = !security.totp_enabled;
  const encryptedSecret = isEnrolling
    ? security.pending_encrypted_totp_secret
    : security.encrypted_totp_secret;

  if (!encryptedSecret) {
    return {
      ok: false,
      status: 400,
      message: isEnrolling
        ? 'Authenticator setup has not been started. Generate a QR code first.'
        : 'Authenticator configuration is unavailable.',
    };
  }

  const base32Secret = decryptSecret(encryptedSecret, 'totp-secrets-v1');
  const totp = buildTotpInstance(adminEmail, base32Secret);

  const delta = totp.validate({ token: code.trim(), window: 1 });
  if (delta === null) {
    const nextFailures = (security.failed_totp_attempts ?? 0) + 1;
    const lockedUntil =
      nextFailures >= MAX_TOTP_ATTEMPTS
        ? new Date(now.getTime() + TOTP_LOCKOUT_MS).toISOString()
        : null;

    await supabase
      .from('admin_security')
      .update({
        failed_totp_attempts: nextFailures,
        totp_locked_until: lockedUntil,
      })
      .eq('id', security.id);

    return {
      ok: false,
      status: 401,
      message: 'Invalid authenticator verification code.',
    };
  }

  const currentStep = Math.floor(now.getTime() / 1000 / 30);
  const matchedStep = currentStep + delta;

  if (security.last_totp_step !== null && matchedStep <= Number(security.last_totp_step)) {
    return {
      ok: false,
      status: 401,
      message: 'This authenticator code was already used. Wait for the next 30-second code.',
    };
  }

  if (isEnrolling) {
    const recoveryCodes = generateRecoveryCodes(8);
    const recoveryHashes = recoveryCodes.map((c) =>
      hmacDigest(normalizeRecoveryCode(c), 'recovery-hmac-v1')
    );

    const { error: activateError } = await supabase
      .from('admin_security')
      .update({
        totp_enabled: true,
        encrypted_totp_secret: encryptedSecret,
        pending_encrypted_totp_secret: null,
        last_totp_step: matchedStep,
        recovery_code_hashes: recoveryHashes,
        failed_totp_attempts: 0,
        totp_locked_until: null,
      })
      .eq('id', security.id);

    if (activateError) {
      throw new Error('Failed to activate two-factor authentication.');
    }

    return {
      ok: true,
      status: 200,
      message: 'Authenticator enrolled and verified.',
      enrolledNow: true,
      recoveryCodes,
    };
  }

  const { error: updateError } = await supabase
    .from('admin_security')
    .update({
      last_totp_step: matchedStep,
      failed_totp_attempts: 0,
      totp_locked_until: null,
    })
    .eq('id', security.id);

  if (updateError) {
    throw new Error('Failed to record authenticator verification.');
  }

  return {
    ok: true,
    status: 200,
    message: 'Authenticator verification successful.',
    enrolledNow: false,
  };
}

export async function verifyAndConsumeRecoveryCode(
  adminEmail: string,
  submittedCode: string
): Promise<{
  ok: boolean;
  status: number;
  message: string;
  remainingCount?: number;
}> {
  const security = await getOrCreateAdminSecurity(adminEmail);
  const supabase = getAppSupabaseClient();
  const now = new Date();

  if (security.totp_locked_until && new Date(security.totp_locked_until).getTime() > now.getTime()) {
    return {
      ok: false,
      status: 429,
      message: 'Too many failed verification attempts. Please wait a few minutes and try again.',
    };
  }

  if (!security.totp_enabled) {
    return {
      ok: false,
      status: 400,
      message: 'Recovery codes are not active until authenticator setup is completed.',
    };
  }

  const recordFailure = async (message: string) => {
    const nextFailures = (security.failed_totp_attempts ?? 0) + 1;
    const lockedUntil =
      nextFailures >= MAX_TOTP_ATTEMPTS
        ? new Date(now.getTime() + TOTP_LOCKOUT_MS).toISOString()
        : null;

    await supabase
      .from('admin_security')
      .update({
        failed_totp_attempts: nextFailures,
        totp_locked_until: lockedUntil,
      })
      .eq('id', security.id);

    return {
      ok: false,
      status: 401,
      message,
    };
  };

  const normalized = normalizeRecoveryCode(submittedCode);
  if (normalized.length < 8) {
    return recordFailure('Invalid recovery code.');
  }

  const candidateHash = hmacDigest(normalized, 'recovery-hmac-v1');
  const storedHashes = Array.isArray(security.recovery_code_hashes)
    ? security.recovery_code_hashes
    : [];

  let matchedIndex = -1;
  for (let i = 0; i < storedHashes.length; i++) {
    if (constantTimeEqualStrings(candidateHash, storedHashes[i])) {
      matchedIndex = i;
      break;
    }
  }

  if (matchedIndex === -1) {
    return recordFailure('Invalid or already used recovery code.');
  }

  const remainingHashes = storedHashes.filter((_, idx) => idx !== matchedIndex);

  const { error } = await supabase
    .from('admin_security')
    .update({
      recovery_code_hashes: remainingHashes,
      failed_totp_attempts: 0,
      totp_locked_until: null,
    })
    .eq('id', security.id);

  if (error) {
    throw new Error('Failed to consume recovery code.');
  }

  return {
    ok: true,
    status: 200,
    message: 'Recovery code accepted.',
    remainingCount: remainingHashes.length,
  };
}

export async function regenerateRecoveryCodesForAdmin(adminEmail: string): Promise<string[]> {
  const security = await getOrCreateAdminSecurity(adminEmail);
  if (!security.totp_enabled) {
    throw new Error('Enable authenticator verification before generating recovery codes.');
  }

  const recoveryCodes = generateRecoveryCodes(8);
  const recoveryHashes = recoveryCodes.map((c) =>
    hmacDigest(normalizeRecoveryCode(c), 'recovery-hmac-v1')
  );

  const supabase = getAppSupabaseClient();
  const { error } = await supabase
    .from('admin_security')
    .update({ recovery_code_hashes: recoveryHashes })
    .eq('id', security.id);

  if (error) {
    throw new Error('Failed to regenerate recovery codes.');
  }

  return recoveryCodes;
}
