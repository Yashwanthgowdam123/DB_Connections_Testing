import { NextRequest, NextResponse } from 'next/server';
import { requireApiSession } from '@/lib/auth/session';
import { encryptSecret, maskCredentialLabel } from '@/lib/crypto/encryption';
import { ensureSystemProject, type ProjectRow } from '@/lib/monitoring/engine';
import { getAppSupabaseClient } from '@/lib/supabase/server';
import { projectCreateSchema } from '@/lib/validation/schemas';
import type { SupabaseProjectDTO } from '@/types';

export function mapProjectToDTO(
  row: ProjectRow,
  accountMap: Map<string, { linkedEmail: string; displayName: string }>
): SupabaseProjectDTO {
  const account = row.account_id ? accountMap.get(row.account_id) : undefined;
  const hasAnonKey = row.is_system ? false : Boolean(row.encrypted_anon_key);
  const hasServiceRoleKey = row.is_system ? false : Boolean(row.encrypted_service_role_key);

  return {
    id: row.id,
    accountId: row.account_id,
    accountEmail: row.is_system ? 'System Managed' : account?.linkedEmail ?? null,
    accountDisplayName: row.is_system ? 'Internal Application Database' : account?.displayName ?? null,
    name: row.name,
    projectUrl: row.project_url,
    description: row.description ?? '',
    hasAnonKey,
    hasServiceRoleKey,
    maskedAnonKey: maskCredentialLabel(hasAnonKey),
    maskedServiceRoleKey: maskCredentialLabel(hasServiceRoleKey),
    useServiceRoleFallback: Boolean(row.use_service_role_fallback),
    monitoringTable: row.monitoring_table,
    monitoringFrequency: row.monitoring_frequency,
    monitoringEnabled: Boolean(row.monitoring_enabled),
    isSystem: Boolean(row.is_system),
    healthStatus: row.monitoring_enabled ? row.health_status : 'disabled',
    lastResponseTimeMs: row.last_response_time_ms,
    lastRecordCount:
      typeof row.last_record_count === 'number' ? row.last_record_count : null,
    lastCheckedAt: row.last_checked_at,
    lastSuccessfulAt: row.last_successful_at,
    nextExpectedAt: row.next_expected_at,
    lastErrorCode: row.last_error_code,
    lastErrorMessage: row.last_error_message,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function GET(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (!auth.ok) return auth.response;

  try {
    await ensureSystemProject();
    const supabase = getAppSupabaseClient();

    const [{ data: projects, error }, { data: accounts }] = await Promise.all([
      supabase
        .from('supabase_projects')
        .select('*')
        .order('is_system', { ascending: false })
        .order('created_at', { ascending: false }),
      supabase.from('supabase_accounts').select('id, linked_email, display_name'),
    ]);

    if (error) {
      return NextResponse.json({ error: 'Failed to load monitored projects.' }, { status: 500 });
    }

    const accountMap = new Map<string, { linkedEmail: string; displayName: string }>();
    for (const acc of accounts ?? []) {
      accountMap.set(acc.id, {
        linkedEmail: acc.linked_email,
        displayName: acc.display_name,
      });
    }

    const items = ((projects ?? []) as ProjectRow[]).map((p) => mapProjectToDTO(p, accountMap));
    return NextResponse.json({ projects: items });
  } catch {
    return NextResponse.json({ error: 'Failed to load monitored projects.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json();
    const parsed = projectCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid project details.' },
        { status: 400 }
      );
    }

    const supabase = getAppSupabaseClient();

    const { data: accountRow } = await supabase
      .from('supabase_accounts')
      .select('id, linked_email, display_name')
      .eq('id', parsed.data.accountId)
      .maybeSingle();

    if (!accountRow) {
      return NextResponse.json({ error: 'Selected Supabase account was not found.' }, { status: 404 });
    }

    const encryptedAnon = encryptSecret(parsed.data.anonKey, 'project-credentials-v1');
    const encryptedServiceRole =
      parsed.data.serviceRoleKey && parsed.data.serviceRoleKey.length > 0
        ? encryptSecret(parsed.data.serviceRoleKey, 'project-credentials-v1')
        : null;

    const { data, error } = await supabase
      .from('supabase_projects')
      .insert({
        account_id: parsed.data.accountId,
        name: parsed.data.name,
        project_url: parsed.data.projectUrl,
        description: parsed.data.description,
        encrypted_anon_key: encryptedAnon,
        encrypted_service_role_key: encryptedServiceRole,
        use_service_role_fallback: Boolean(
          encryptedServiceRole && parsed.data.useServiceRoleFallback
        ),
        monitoring_table: parsed.data.monitoringTable,
        monitoring_frequency: parsed.data.monitoringFrequency,
        monitoring_enabled: parsed.data.monitoringEnabled,
        is_system: false,
        health_status: parsed.data.monitoringEnabled ? 'pending' : 'disabled',
      })
      .select('*')
      .single();

    if (error) {
      if (error.code === '23505') {
        return NextResponse.json(
          { error: 'A project with this Supabase URL is already registered.' },
          { status: 409 }
        );
      }
      return NextResponse.json({ error: 'Failed to register Supabase project.' }, { status: 500 });
    }

    const accountMap = new Map([
      [
        accountRow.id,
        { linkedEmail: accountRow.linked_email, displayName: accountRow.display_name },
      ],
    ]);

    return NextResponse.json(
      { project: mapProjectToDTO(data as ProjectRow, accountMap) },
      { status: 201 }
    );
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }
}
