import { sanitizeErrorMessage } from '@/lib/crypto/tokens';
import type { HealthStatus } from '@/types';

export interface PostgrestLikeError {
  message?: string;
  code?: string;
  details?: string;
  hint?: string;
}

export interface ClassificationResult {
  status: HealthStatus;
  errorCode: string | null;
  errorMessage: string | null;
  retryable: boolean;
}

export function classifyMonitoringResult(input: {
  error?: PostgrestLikeError | null;
  httpStatus?: number | null;
  thrown?: unknown;
}): ClassificationResult {
  const { error, httpStatus, thrown } = input;

  if (!error && !thrown && (httpStatus === null || httpStatus === undefined || (httpStatus >= 200 && httpStatus < 300))) {
    return {
      status: 'healthy',
      errorCode: null,
      errorMessage: null,
      retryable: false,
    };
  }

  const rawCode = error?.code ? String(error.code) : '';
  const rawMessage = thrown
    ? sanitizeErrorMessage(thrown)
    : sanitizeErrorMessage(
        [error?.message, error?.details, error?.hint].filter(Boolean).join(' — ') ||
          (httpStatus ? `HTTP ${httpStatus}` : 'Database check failed')
      );

  const lower = `${rawCode} ${rawMessage}`.toLowerCase();

  // 1. Explicitly paused Supabase project indicators (never assume every error is paused)
  if (
    httpStatus === 540 ||
    lower.includes('project is paused') ||
    lower.includes('database is paused') ||
    lower.includes('inactivity') ||
    (lower.includes('paused') && !lower.includes('unpaused'))
  ) {
    return {
      status: 'possibly_paused',
      errorCode: rawCode || (httpStatus ? `HTTP_${httpStatus}` : 'POSSIBLY_PAUSED'),
      errorMessage: rawMessage || 'Project response suggests the Supabase database may be paused.',
      retryable: false,
    };
  }

  // 2. Authentication / invalid credential errors
  if (
    httpStatus === 401 ||
    rawCode === 'PGRST301' ||
    lower.includes('invalid api key') ||
    lower.includes('invalid jwt') ||
    lower.includes('jwt expired') ||
    lower.includes('no api key found') ||
    lower.includes('invalid signature') ||
    lower.includes('invalid authentication credentials')
  ) {
    return {
      status: 'auth_failed',
      errorCode: rawCode || (httpStatus ? `HTTP_${httpStatus}` : 'AUTH_FAILED'),
      errorMessage: rawMessage || 'Invalid or expired Supabase API credentials.',
      retryable: false,
    };
  }

  // 3. Permission / RLS denial errors
  if (
    httpStatus === 403 ||
    rawCode === '42501' ||
    lower.includes('permission denied') ||
    lower.includes('insufficient_privilege') ||
    lower.includes('row-level security') ||
    lower.includes('rls')
  ) {
    return {
      status: 'permission_denied',
      errorCode: rawCode || (httpStatus ? `HTTP_${httpStatus}` : 'PERMISSION_DENIED'),
      errorMessage:
        rawMessage ||
        'Permission denied by PostgreSQL privileges or Row Level Security policy.',
      retryable: false,
    };
  }

  // 4. Configuration errors (missing table, bad schema/URL)
  if (
    httpStatus === 404 ||
    rawCode === 'PGRST205' ||
    rawCode === '42P01' ||
    lower.includes('could not find the table') ||
    lower.includes('does not exist') ||
    lower.includes('schema cache') ||
    lower.includes('invalid monitored project url') ||
    lower.includes('official supabase domain')
  ) {
    return {
      status: 'config_error',
      errorCode: rawCode || (httpStatus ? `HTTP_${httpStatus}` : 'CONFIG_ERROR'),
      errorMessage:
        rawMessage || 'Configured monitoring table was not found or project URL is invalid.',
      retryable: false,
    };
  }

  // 5. Network timeouts, DNS failures, connection refused, rate limits, upstream 5xx
  if (
    httpStatus === 429 ||
    httpStatus === 502 ||
    httpStatus === 503 ||
    httpStatus === 504 ||
    lower.includes('timed out') ||
    lower.includes('timeout') ||
    lower.includes('aborterror') ||
    lower.includes('fetch failed') ||
    lower.includes('econnrefused') ||
    lower.includes('enotfound') ||
    lower.includes('econnreset') ||
    lower.includes('network') ||
    lower.includes('redirect') ||
    lower.includes('rate limit')
  ) {
    return {
      status: 'unreachable',
      errorCode: rawCode || (httpStatus ? `HTTP_${httpStatus}` : 'UNREACHABLE'),
      errorMessage: rawMessage || 'Network timeout or Supabase API unreachable.',
      retryable: true,
    };
  }

  return {
    status: 'unknown',
    errorCode: rawCode || (httpStatus ? `HTTP_${httpStatus}` : 'UNKNOWN_ERROR'),
    errorMessage: rawMessage || 'Unexpected database monitoring failure.',
    retryable: false,
  };
}
