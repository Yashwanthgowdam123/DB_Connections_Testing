import { z } from 'zod';
import { validateSupabaseProjectUrl } from '@/lib/validation/ssrf';

export const MONITORING_FREQUENCIES = ['twice_weekly', 'every_two_days', 'daily'] as const;
export const THEME_OPTIONS = ['light', 'dark', 'system'] as const;

export const TABLE_NAME_REGEX = /^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/;
export const TIME_HHMM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export const emailOtpRequestSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.').max(254),
});

export const emailOtpVerifySchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.').max(254),
  otp: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Verification code must be 6 digits.'),
});

export const totpVerifySchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Authenticator code must be 6 digits.'),
});

export const recoveryVerifySchema = z.object({
  recoveryCode: z
    .string()
    .trim()
    .min(10, 'Enter a valid recovery code.')
    .max(32, 'Recovery code is too long.'),
});

export const accountSchema = z.object({
  linkedEmail: z.string().trim().email('Enter a valid linked Supabase email address.').max(254),
  displayName: z
    .string()
    .trim()
    .min(2, 'Account display name must be at least 2 characters.')
    .max(100, 'Account display name must be under 100 characters.'),
  description: z.string().trim().max(500, 'Description must be under 500 characters.').default(''),
});

const supabaseProjectUrlSchema = z
  .string()
  .trim()
  .superRefine((val, ctx) => {
    const result = validateSupabaseProjectUrl(val);
    if (!result.valid) {
      ctx.addIssue({
        code: 'custom',
        message: result.error ?? 'Invalid Supabase project URL.',
      });
    }
  })
  .transform((val) => validateSupabaseProjectUrl(val).normalizedUrl!);

export const projectCreateSchema = z.object({
  accountId: z.string().uuid('Select a valid Supabase account.'),
  name: z
    .string()
    .trim()
    .min(2, 'Project name must be at least 2 characters.')
    .max(100, 'Project name must be under 100 characters.'),
  projectUrl: supabaseProjectUrlSchema,
  anonKey: z.string().trim().min(20, 'Public anon key appears invalid.').max(4096),
  serviceRoleKey: z
    .string()
    .trim()
    .max(4096)
    .optional()
    .or(z.literal('')),
  useServiceRoleFallback: z.boolean().default(false),
  description: z.string().trim().max(500).default(''),
  monitoringTable: z
    .string()
    .trim()
    .regex(
      TABLE_NAME_REGEX,
      'Monitoring table must be a valid PostgreSQL table identifier (letters, numbers, underscores).'
    ),
  monitoringFrequency: z.enum(MONITORING_FREQUENCIES).default('twice_weekly'),
  monitoringEnabled: z.boolean().default(true),
});

export const projectUpdateSchema = z.object({
  accountId: z.string().uuid('Select a valid Supabase account.').optional(),
  name: z.string().trim().min(2).max(100).optional(),
  projectUrl: supabaseProjectUrlSchema.optional(),
  anonKey: z.string().trim().min(20).max(4096).optional().or(z.literal('')),
  serviceRoleKey: z.string().trim().max(4096).optional().or(z.literal('')),
  clearServiceRoleKey: z.boolean().optional(),
  useServiceRoleFallback: z.boolean().optional(),
  description: z.string().trim().max(500).optional(),
  monitoringTable: z.string().trim().regex(TABLE_NAME_REGEX).optional(),
  monitoringFrequency: z.enum(MONITORING_FREQUENCIES).optional(),
  monitoringEnabled: z.boolean().optional(),
});

export const settingsUpdateSchema = z.object({
  defaultMonitoringFrequency: z.enum(MONITORING_FREQUENCIES).optional(),
  monitoringTimeoutMs: z.number().int().min(1000).max(20000).optional(),
  historyRetentionDays: z.number().int().min(7).max(365).optional(),
  timezone: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .refine((tz) => {
      try {
        Intl.DateTimeFormat(undefined, { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, 'Invalid IANA timezone identifier.')
    .optional(),
  monitoringRunTime: z
    .string()
    .trim()
    .regex(TIME_HHMM_REGEX, 'Monitoring check time must use 24-hour HH:MM format.')
    .optional(),
  dailyReportTime: z
    .string()
    .trim()
    .regex(TIME_HHMM_REGEX, 'Daily report time must use 24-hour HH:MM format.')
    .optional(),
  theme: z.enum(THEME_OPTIONS).optional(),
});

export const uuidParamSchema = z.string().uuid('Invalid resource identifier.');
