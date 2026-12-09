import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiSession } from '@/lib/auth/session';
import { decryptSecret } from '@/lib/crypto/encryption';
import {
  getApplicationSettings,
  testAdHocConnection,
  type ProjectRow,
} from '@/lib/monitoring/engine';
import { classifyMonitoringResult } from '@/lib/monitoring/classifier';
import { getAppSupabaseClient } from '@/lib/supabase/server';
import { TABLE_NAME_REGEX, uuidParamSchema } from '@/lib/validation/schemas';
import { validateSupabaseProjectUrl } from '@/lib/validation/ssrf';

const testBodySchema = z
  .object({
    projectUrl: z.string().trim().optional(),
    apiKey: z.string().trim().optional(),
    monitoringTable: z.string().trim().regex(TABLE_NAME_REGEX).optional(),
  })
  .optional();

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

  const project = projectRaw as ProjectRow;
  const settings = await getApplicationSettings();

  let bodyData: { projectUrl?: string; apiKey?: string; monitoringTable?: string } = {};
  try {
    const rawBody = await req.text();
    if (rawBody.trim().length > 0) {
      const parsed = testBodySchema.safeParse(JSON.parse(rawBody));
      if (!parsed.success) {
        return NextResponse.json({ error: 'Invalid test parameters.' }, { status: 400 });
      }
      bodyData = parsed.data ?? {};
    }
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  }

  if (project.is_system) {
    const table = bodyData.monitoringTable ?? project.monitoring_table ?? 'app_settings';
    const start = performance.now();
    const { error: probeError, status, count } = await supabase
      .from(table)
      .select('*', { count: 'exact' })
      .limit(0);
    const responseTimeMs = Math.max(1, Math.round(performance.now() - start));
    const classified = classifyMonitoringResult({ error: probeError, httpStatus: status });

    return NextResponse.json({
      result: {
        status: classified.status,
        responseTimeMs,
        totalRecords:
          classified.status === 'healthy' &&
          typeof count === 'number' &&
          Number.isFinite(count)
            ? count
            : null,
        monitoringTable: table,
        errorCode: classified.errorCode,
        errorMessage: classified.errorMessage,
      },
    });
  }

  const targetUrl = bodyData.projectUrl || project.project_url;
  const urlValidation = validateSupabaseProjectUrl(targetUrl);
  if (!urlValidation.valid || !urlValidation.normalizedUrl) {
    return NextResponse.json(
      { error: urlValidation.error ?? 'Invalid Supabase project URL.' },
      { status: 400 }
    );
  }

  let apiKey: string | null = null;
  let fallbackKey: string | null = null;
  try {
    if (bodyData.apiKey && bodyData.apiKey.length >= 20) {
      apiKey = bodyData.apiKey;
    } else if (project.encrypted_anon_key) {
      apiKey = decryptSecret(project.encrypted_anon_key, 'project-credentials-v1');
    } else {
      return NextResponse.json({ error: 'No API key configured for this project.' }, { status: 400 });
    }

    const targetTable = bodyData.monitoringTable || project.monitoring_table;
    let result = await testAdHocConnection({
      projectUrl: urlValidation.normalizedUrl,
      apiKey,
      monitoringTable: targetTable,
      timeoutMs: settings.monitoringTimeoutMs,
    });

    if (
      !bodyData.apiKey &&
      result.status === 'permission_denied' &&
      project.use_service_role_fallback &&
      project.encrypted_service_role_key
    ) {
      fallbackKey = decryptSecret(project.encrypted_service_role_key, 'project-credentials-v1');
      result = await testAdHocConnection({
        projectUrl: urlValidation.normalizedUrl,
        apiKey: fallbackKey,
        monitoringTable: targetTable,
        timeoutMs: settings.monitoringTimeoutMs,
      });
    }

    return NextResponse.json({ result });
  } finally {
    apiKey = null;
    fallbackKey = null;
  }
}
