import { NextRequest, NextResponse } from 'next/server';
import { requireApiSession } from '@/lib/auth/session';
import { encryptSecret } from '@/lib/crypto/encryption';
import { getApplicationSettings, type ProjectRow } from '@/lib/monitoring/engine';
import { calculateNextExpectedCheck } from '@/lib/monitoring/schedule';
import { getAppSupabaseClient } from '@/lib/supabase/server';
import { projectUpdateSchema, uuidParamSchema } from '@/lib/validation/schemas';
import { mapProjectToDTO } from '@/app/api/projects/route';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiSession(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!uuidParamSchema.safeParse(id).success) {
    return NextResponse.json({ error: 'Invalid project identifier.' }, { status: 400 });
  }

  try {
    const body = await req.json();
    const parsed = projectUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid project update payload.' },
        { status: 400 }
      );
    }

    const supabase = getAppSupabaseClient();
    const { data: existing, error: fetchError } = await supabase
      .from('supabase_projects')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (fetchError || !existing) {
      return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
    }

    const row = existing as ProjectRow;
    const updates: Record<string, unknown> = {};

    if (row.is_system) {
      // System-managed Application Database: restrict modifications to monitoring configuration only
      if (parsed.data.monitoringFrequency !== undefined) {
        updates.monitoring_frequency = parsed.data.monitoringFrequency;
        if (row.last_checked_at) {
          const settings = await getApplicationSettings();
          updates.next_expected_at = calculateNextExpectedCheck(
            parsed.data.monitoringFrequency,
            new Date(row.last_checked_at),
            settings.timezone,
            settings.monitoringRunTime
          ).toISOString();
        }
      }
      if (parsed.data.monitoringEnabled !== undefined) {
        updates.monitoring_enabled = parsed.data.monitoringEnabled;
        if (!parsed.data.monitoringEnabled) {
          updates.health_status = 'disabled';
        } else if (row.health_status === 'disabled') {
          updates.health_status = 'pending';
        }
      }
      if (parsed.data.description !== undefined) {
        updates.description = parsed.data.description;
      }
      if (parsed.data.monitoringTable !== undefined) {
        updates.monitoring_table = parsed.data.monitoringTable;
      }
    } else {
      if (parsed.data.accountId !== undefined) {
        const { data: acc } = await supabase
          .from('supabase_accounts')
          .select('id')
          .eq('id', parsed.data.accountId)
          .maybeSingle();
        if (!acc) {
          return NextResponse.json({ error: 'Selected account does not exist.' }, { status: 404 });
        }
        updates.account_id = parsed.data.accountId;
      }
      if (parsed.data.name !== undefined) updates.name = parsed.data.name;
      if (parsed.data.projectUrl !== undefined) updates.project_url = parsed.data.projectUrl;
      if (parsed.data.description !== undefined) updates.description = parsed.data.description;
      if (parsed.data.monitoringTable !== undefined) {
        updates.monitoring_table = parsed.data.monitoringTable;
      }
      if (parsed.data.monitoringFrequency !== undefined) {
        updates.monitoring_frequency = parsed.data.monitoringFrequency;
        if (row.last_checked_at) {
          const settings = await getApplicationSettings();
          updates.next_expected_at = calculateNextExpectedCheck(
            parsed.data.monitoringFrequency,
            new Date(row.last_checked_at),
            settings.timezone,
            settings.monitoringRunTime
          ).toISOString();
        }
      }
      if (parsed.data.monitoringEnabled !== undefined) {
        updates.monitoring_enabled = parsed.data.monitoringEnabled;
        if (!parsed.data.monitoringEnabled) {
          updates.health_status = 'disabled';
        } else if (row.health_status === 'disabled') {
          updates.health_status = 'pending';
        }
      }
      if (parsed.data.anonKey && parsed.data.anonKey.length > 0) {
        updates.encrypted_anon_key = encryptSecret(parsed.data.anonKey, 'project-credentials-v1');
      }
      if (parsed.data.clearServiceRoleKey) {
        updates.encrypted_service_role_key = null;
        updates.use_service_role_fallback = false;
      } else if (parsed.data.serviceRoleKey && parsed.data.serviceRoleKey.length > 0) {
        updates.encrypted_service_role_key = encryptSecret(
          parsed.data.serviceRoleKey,
          'project-credentials-v1'
        );
      }
      if (parsed.data.useServiceRoleFallback !== undefined) {
        const hasKey =
          Boolean(updates.encrypted_service_role_key) ||
          (!parsed.data.clearServiceRoleKey && Boolean(row.encrypted_service_role_key));
        updates.use_service_role_fallback = Boolean(parsed.data.useServiceRoleFallback && hasKey);
      }
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'No valid fields provided to update.' }, { status: 400 });
    }

    const { data: updated, error: updateError } = await supabase
      .from('supabase_projects')
      .update(updates)
      .eq('id', id)
      .select('*')
      .single();

    if (updateError) {
      if (updateError.code === '23505') {
        return NextResponse.json(
          { error: 'Another project already uses this Supabase project URL.' },
          { status: 409 }
        );
      }
      return NextResponse.json({ error: 'Failed to update project.' }, { status: 500 });
    }

    const accountMap = new Map<string, { linkedEmail: string; displayName: string }>();
    if (updated.account_id) {
      const { data: acc } = await supabase
        .from('supabase_accounts')
        .select('id, linked_email, display_name')
        .eq('id', updated.account_id)
        .maybeSingle();
      if (acc) {
        accountMap.set(acc.id, { linkedEmail: acc.linked_email, displayName: acc.display_name });
      }
    }

    return NextResponse.json({
      project: mapProjectToDTO(updated as ProjectRow, accountMap),
    });
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }
}

export async function DELETE(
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
  const { data: existing } = await supabase
    .from('supabase_projects')
    .select('id, is_system')
    .eq('id', id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
  }

  if (existing.is_system) {
    return NextResponse.json(
      { error: 'The system-managed Application Database cannot be removed from monitoring.' },
      { status: 403 }
    );
  }

  const { error } = await supabase.from('supabase_projects').delete().eq('id', id);
  if (error) {
    return NextResponse.json({ error: 'Failed to remove project from monitoring.' }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
