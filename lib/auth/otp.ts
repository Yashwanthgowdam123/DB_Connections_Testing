import { getEnvConfig } from '@/lib/env';
import {
  constantTimeEqualStrings,
  generateSixDigitOtp,
  hmacDigest,
} from '@/lib/crypto/tokens';
import { getAppSupabaseClient } from '@/lib/supabase/server';
import { sendAdminOtpEmail } from '@/lib/resend/otp-email';

const OTP_TTL_MS = 5 * 60 * 1000;
const RESEND_COOLDOWN_SECONDS = 60;
const HOURLY_OTP_LIMIT = 10;
const MAX_OTP_ATTEMPTS = 5;

export interface RequestOtpResult {
  ok: boolean;
  status: number;
  message: string;
  cooldownSeconds?: number;
  retryAfterSeconds?: number;
}

export interface VerifyOtpResult {
  ok: boolean;
  status: number;
  message: string;
  adminEmail?: string;
  totpEnabled?: boolean;
}

export async function requestEmailOtp(submittedEmail: string): Promise<RequestOtpResult> {
  const config = getEnvConfig();
  const normalizedEmail = submittedEmail.trim().toLowerCase();

  if (!constantTimeEqualStrings(normalizedEmail, config.adminEmail)) {
    return {
      ok: false,
      status: 401,
      message: 'Authentication failed. Please check your credentials and try again.',
    };
  }

  const supabase = getAppSupabaseClient();
  const now = new Date();
  const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000).toISOString();

  const { data: recentChallenges, error: fetchError } = await supabase
    .from('otp_challenges')
    .select('id, created_at')
    .eq('admin_email', config.adminEmail)
    .gte('created_at', oneHourAgo)
    .order('created_at', { ascending: false });

  if (fetchError) {
    console.error(
      '[auth/request-otp] otp_challenges query failed:',
      fetchError.code ?? 'NO_CODE',
      fetchError.message
    );
    if (
      fetchError.code === 'PGRST205' ||
      fetchError.code === '42P01' ||
      fetchError.message?.toLowerCase().includes('could not find the table') ||
      fetchError.message?.toLowerCase().includes('does not exist')
    ) {
      throw new Error(
        'Application database schema is not initialized. Run supabase/schema.sql in your Supabase SQL Editor.'
      );
    }
    throw new Error('Unable to reach the application Supabase database.');
  }

  if (recentChallenges && recentChallenges.length > 0) {
    const latestCreatedAt = new Date(recentChallenges[0].created_at).getTime();
    const elapsedSeconds = Math.floor((now.getTime() - latestCreatedAt) / 1000);
    if (elapsedSeconds < RESEND_COOLDOWN_SECONDS) {
      const retryAfterSeconds = RESEND_COOLDOWN_SECONDS - elapsedSeconds;
      return {
        ok: false,
        status: 429,
        retryAfterSeconds,
        message: `Please wait ${retryAfterSeconds} seconds before requesting another verification code.`,
      };
    }

    if (recentChallenges.length >= HOURLY_OTP_LIMIT) {
      return {
        ok: false,
        status: 429,
        retryAfterSeconds: 900,
        message: 'Too many verification code requests. Please try again later.',
      };
    }
  }

  // Invalidate any previously active unconsumed OTP challenges
  const { error: invalidateError } = await supabase
    .from('otp_challenges')
    .update({ invalidated_at: now.toISOString() })
    .eq('admin_email', config.adminEmail)
    .is('consumed_at', null)
    .is('invalidated_at', null);

  if (invalidateError) {
    console.error(
      '[auth/request-otp] failed to invalidate prior OTPs:',
      invalidateError.code ?? 'NO_CODE',
      invalidateError.message
    );
    throw new Error('Failed to rotate verification challenge.');
  }

  const otpCode = generateSixDigitOtp();
  const otpHash = hmacDigest(otpCode, 'otp-hmac-v1');
  const expiresAt = new Date(now.getTime() + OTP_TTL_MS).toISOString();

  const { data: insertedChallenge, error: insertError } = await supabase
    .from('otp_challenges')
    .insert({
      admin_email: config.adminEmail,
      otp_hash: otpHash,
      expires_at: expiresAt,
      attempts: 0,
      max_attempts: MAX_OTP_ATTEMPTS,
    })
    .select('id')
    .single();

  if (insertError || !insertedChallenge) {
    console.error(
      '[auth/request-otp] failed to store OTP challenge:',
      insertError?.code ?? 'NO_CODE',
      insertError?.message ?? 'no row'
    );
    throw new Error('Failed to store verification challenge.');
  }

  try {
    await sendAdminOtpEmail(config.adminEmail, otpCode);
  } catch (err) {
    console.error(
      '[auth/request-otp] Resend delivery failed:',
      err instanceof Error ? err.message : 'unknown'
    );
    await supabase
      .from('otp_challenges')
      .update({ invalidated_at: new Date().toISOString() })
      .eq('id', insertedChallenge.id);

    return {
      ok: false,
      status: 502,
      message:
        err instanceof Error && err.message
          ? `Email delivery failed: ${err.message}`
          : 'Failed to deliver verification code. Check Resend configuration and try again.',
    };
  }

  return {
    ok: true,
    status: 200,
    cooldownSeconds: RESEND_COOLDOWN_SECONDS,
    message: 'A 6-digit verification code has been sent to your administrator email.',
  };
}

export async function verifyEmailOtp(
  submittedEmail: string,
  submittedOtp: string
): Promise<VerifyOtpResult> {
  const config = getEnvConfig();
  const normalizedEmail = submittedEmail.trim().toLowerCase();

  if (!constantTimeEqualStrings(normalizedEmail, config.adminEmail)) {
    return {
      ok: false,
      status: 401,
      message: 'Invalid or expired verification code.',
    };
  }

  const supabase = getAppSupabaseClient();
  const now = new Date();

  const { data: challenge, error: fetchError } = await supabase
    .from('otp_challenges')
    .select('id, otp_hash, expires_at, attempts, max_attempts, consumed_at, invalidated_at')
    .eq('admin_email', config.adminEmail)
    .is('consumed_at', null)
    .is('invalidated_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (fetchError || !challenge) {
    return {
      ok: false,
      status: 401,
      message: 'Invalid or expired verification code.',
    };
  }

  if (new Date(challenge.expires_at).getTime() <= now.getTime()) {
    await supabase
      .from('otp_challenges')
      .update({ invalidated_at: now.toISOString() })
      .eq('id', challenge.id);

    return {
      ok: false,
      status: 401,
      message: 'Invalid or expired verification code.',
    };
  }

  if (challenge.attempts >= challenge.max_attempts) {
    await supabase
      .from('otp_challenges')
      .update({ invalidated_at: now.toISOString() })
      .eq('id', challenge.id);

    return {
      ok: false,
      status: 401,
      message: 'Maximum verification attempts exceeded. Request a new code.',
    };
  }

  const candidateHash = hmacDigest(submittedOtp.trim(), 'otp-hmac-v1');
  const isMatch = constantTimeEqualStrings(candidateHash, challenge.otp_hash);

  if (!isMatch) {
    const nextAttempts = challenge.attempts + 1;
    const exhausted = nextAttempts >= challenge.max_attempts;

    await supabase
      .from('otp_challenges')
      .update({
        attempts: nextAttempts,
        ...(exhausted ? { invalidated_at: now.toISOString() } : {}),
      })
      .eq('id', challenge.id)
      .is('consumed_at', null);

    return {
      ok: false,
      status: 401,
      message: exhausted
        ? 'Maximum verification attempts exceeded. Request a new code.'
        : 'Invalid or expired verification code.',
    };
  }

  // Atomic single-use consumption check
  const { data: consumedRow, error: consumeError } = await supabase
    .from('otp_challenges')
    .update({ consumed_at: now.toISOString() })
    .eq('id', challenge.id)
    .is('consumed_at', null)
    .is('invalidated_at', null)
    .select('id')
    .maybeSingle();

  if (consumeError || !consumedRow) {
    return {
      ok: false,
      status: 401,
      message: 'Invalid or expired verification code.',
    };
  }

  // Ensure admin_security record exists
  const { data: existingSecurity } = await supabase
    .from('admin_security')
    .select('id, totp_enabled')
    .eq('admin_email', config.adminEmail)
    .maybeSingle();

  let totpEnabled = false;
  if (!existingSecurity) {
    await supabase.from('admin_security').insert({
      admin_email: config.adminEmail,
      totp_enabled: false,
    });
  } else {
    totpEnabled = Boolean(existingSecurity.totp_enabled);
  }

  return {
    ok: true,
    status: 200,
    message: 'Email verification successful.',
    adminEmail: config.adminEmail,
    totpEnabled,
  };
}
