import { NextRequest, NextResponse } from 'next/server';
import { requireApiSession } from '@/lib/auth/session';
import {
  executeProjectHealthCheck,
  getApplicationSettings,
  type ProjectRow,
} from '@/lib/monitoring/engine';
import { getAppSupabaseClient } from '@/lib/supabase/server';
import { uuidParamSchema } from '@/lib/validation/schemas';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiSession(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!uuidParamSchema.safeParse(id).success) {
    return NextResponse.json({ error: 'Invalid project identifier.' }, { status: 400 });
  }

  const supabase = getAppSupabaseClient();
  const { data: projectRaw, error } = await supabase
    .from('supabase_projects')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (error || !projectRaw) {
    return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
  }

  const settings = await getApplicationSettings();
  const outcome = await executeProjectHealthCheck(projectRaw as ProjectRow, {
    executionType: 'manual',
    timeoutMs: settings.monitoringTimeoutMs,
    timezone: settings.timezone,
    monitoringRunTime: settings.monitoringRunTime,
  });

  return NextResponse.json({ outcome });
}
