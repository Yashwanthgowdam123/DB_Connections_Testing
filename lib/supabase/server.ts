import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { getEnvConfig } from '@/lib/env';

export function getAppSupabaseClient(): SupabaseClient {
  const { supabaseUrl, supabaseServiceRoleKey } = getEnvConfig();

  let parsed: URL;
  try {
    parsed = new URL(supabaseUrl);
  } catch {
    throw new Error('SUPABASE_URL is not a valid URL. Expected https://<project-ref>.supabase.co');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('SUPABASE_URL must use HTTPS (https://<project-ref>.supabase.co).');
  }

  return createClient(parsed.origin, supabaseServiceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: (input, init) =>
        fetch(input, {
          ...init,
          cache: 'no-store',
        }),
    },
  });
}
