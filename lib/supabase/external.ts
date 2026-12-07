import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { assertSafeResolvedTarget, validateSupabaseProjectUrl } from '@/lib/validation/ssrf';

export function createMonitoredSupabaseClient(
  projectUrl: string,
  apiKey: string,
  timeoutMs: number
): SupabaseClient {
  const validation = validateSupabaseProjectUrl(projectUrl);
  if (!validation.valid || !validation.normalizedUrl) {
    throw new Error(validation.error ?? 'Invalid monitored project URL.');
  }

  return createClient(validation.normalizedUrl, apiKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: async (input, init) => {
        const targetUrl =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;

        await assertSafeResolvedTarget(targetUrl);

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(new Error('Request timed out')), timeoutMs);

        // Combine any upstream signal cleanly
        const upstreamSignal = init?.signal;
        const onUpstreamAbort = () => controller.abort(upstreamSignal?.reason);
        if (upstreamSignal) {
          if (upstreamSignal.aborted) {
            clearTimeout(timer);
            controller.abort(upstreamSignal.reason);
          } else {
            upstreamSignal.addEventListener('abort', onUpstreamAbort, { once: true });
          }
        }

        try {
          return await fetch(input, {
            ...init,
            cache: 'no-store',
            redirect: 'error',
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timer);
          upstreamSignal?.removeEventListener('abort', onUpstreamAbort);
        }
      },
    },
  });
}
