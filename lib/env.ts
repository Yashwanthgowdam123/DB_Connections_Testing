const REQUIRED_ENV_VARS = [
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'RESEND_API_KEY',
  'RESEND_FROM_EMAIL',
  'ADMIN_EMAIL',
  'ENCRYPTION_KEY',
  'CRON_SECRET',
] as const;

export type RequiredEnvVar = (typeof REQUIRED_ENV_VARS)[number];

export interface EnvConfig {
  supabaseUrl: string;
  supabaseServiceRoleKey: string;
  resendApiKey: string;
  resendFromEmail: string;
  resendFromReportEmail: string;
  hasDedicatedReportSender: boolean;
  adminEmail: string;
  encryptionKey: string;
  cronSecret: string;
}

export function getEnvReadiness(): { configured: boolean; missingEnvVars: string[] } {
  const missingEnvVars: string[] = [];

  for (const key of REQUIRED_ENV_VARS) {
    const val = process.env[key];
    if (!val || val.trim().length === 0) {
      missingEnvVars.push(key);
    }
  }

  if (process.env.ENCRYPTION_KEY && process.env.ENCRYPTION_KEY.trim().length > 0) {
    try {
      const buf = Buffer.from(process.env.ENCRYPTION_KEY.trim(), 'base64');
      if (buf.length !== 32) {
        missingEnvVars.push('ENCRYPTION_KEY (must decode to 32 bytes)');
      }
    } catch {
      missingEnvVars.push('ENCRYPTION_KEY (invalid base64)');
    }
  }

  return {
    configured: missingEnvVars.length === 0,
    missingEnvVars,
  };
}

export function getEnvConfig(): EnvConfig {
  const readiness = getEnvReadiness();
  if (!readiness.configured) {
    throw new Error(`Missing or invalid environment configuration: ${readiness.missingEnvVars.join(', ')}`);
  }

  const resendFromEmail = process.env.RESEND_FROM_EMAIL!.trim();
  const explicitReportEmail = process.env.RESEND_FROM_ReportEMAIL?.trim() ?? '';

  return {
    supabaseUrl: process.env.SUPABASE_URL!.trim(),
    supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY!.trim(),
    resendApiKey: process.env.RESEND_API_KEY!.trim(),
    resendFromEmail,
    resendFromReportEmail: explicitReportEmail || resendFromEmail,
    hasDedicatedReportSender: explicitReportEmail.length > 0,
    adminEmail: process.env.ADMIN_EMAIL!.trim().toLowerCase(),
    encryptionKey: process.env.ENCRYPTION_KEY!.trim(),
    cronSecret: process.env.CRON_SECRET!.trim(),
  };
}

export function getEncryptionMasterKeyBytes(overrideBase64?: string): Buffer {
  const raw = overrideBase64 ?? process.env.ENCRYPTION_KEY;
  if (!raw || raw.trim().length === 0) {
    throw new Error('Encryption key is not configured.');
  }
  const keyBytes = Buffer.from(raw.trim(), 'base64');
  if (keyBytes.length !== 32) {
    throw new Error('ENCRYPTION_KEY must be a base64-encoded 32-byte key.');
  }
  return keyBytes;
}
