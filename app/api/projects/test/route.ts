import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiSession } from '@/lib/auth/session';
import { getApplicationSettings, testAdHocConnection } from '@/lib/monitoring/engine';
import { TABLE_NAME_REGEX } from '@/lib/validation/schemas';
import { validateSupabaseProjectUrl } from '@/lib/validation/ssrf';

const adHocTestSchema = z.object({
  projectUrl: z.string().trim(),
  apiKey: z.string().trim().min(20, 'API key appears invalid.').max(4096),
  monitoringTable: z.string().trim().regex(TABLE_NAME_REGEX, 'Invalid monitoring table name.'),
});

export async function POST(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json();
    const parsed = adHocTestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid connection test input.' },
        { status: 400 }
      );
    }

    const urlValidation = validateSupabaseProjectUrl(parsed.data.projectUrl);
    if (!urlValidation.valid || !urlValidation.normalizedUrl) {
      return NextResponse.json(
        { error: urlValidation.error ?? 'Invalid Supabase project URL.' },
        { status: 400 }
      );
    }

    const settings = await getApplicationSettings();
    const result = await testAdHocConnection({
      projectUrl: urlValidation.normalizedUrl,
      apiKey: parsed.data.apiKey,
      monitoringTable: parsed.data.monitoringTable,
      timeoutMs: settings.monitoringTimeoutMs,
    });

    return NextResponse.json({ result });
  } catch {
    return NextResponse.json({ error: 'Connection test failed.' }, { status: 400 });
  }
}
