import { NextRequest, NextResponse } from 'next/server';
import { requireApiSession } from '@/lib/auth/session';
import { getAppSupabaseClient } from '@/lib/supabase/server';
import { accountSchema } from '@/lib/validation/schemas';
import type { SupabaseAccountDTO } from '@/types';

export async function GET(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (!auth.ok) return auth.response;

  const supabase = getAppSupabaseClient();
  const [{ data: accounts, error }, { data: projects }] = await Promise.all([
    supabase.from('supabase_accounts').select('*').order('created_at', { ascending: false }),
    supabase.from('supabase_projects').select('id, account_id, health_status, monitoring_enabled'),
  ]);

  if (error) {
    return NextResponse.json({ error: 'Failed to load Supabase accounts.' }, { status: 500 });
  }

  const projectRows = projects ?? [];
  const items: SupabaseAccountDTO[] = (accounts ?? []).map((acc) => {
    const linked = projectRows.filter((p) => p.account_id === acc.id);
    const healthyCount = linked.filter((p) => p.health_status === 'healthy').length;
    const attentionCount = linked.filter(
      (p) => p.monitoring_enabled && p.health_status !== 'healthy' && p.health_status !== 'pending'
    ).length;

    return {
      id: acc.id,
      linkedEmail: acc.linked_email,
      displayName: acc.display_name,
      description: acc.description ?? '',
      projectCount: linked.length,
      healthyCount,
      attentionCount,
      createdAt: acc.created_at,
      updatedAt: acc.updated_at,
    };
  });

  return NextResponse.json({ accounts: items });
}

export async function POST(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json();
    const parsed = accountSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid account details.' },
        { status: 400 }
      );
    }

    const supabase = getAppSupabaseClient();
    const { data, error } = await supabase
      .from('supabase_accounts')
      .insert({
        linked_email: parsed.data.linkedEmail.toLowerCase(),
        display_name: parsed.data.displayName,
        description: parsed.data.description,
      })
      .select('*')
      .single();

    if (error) {
      if (error.code === '23505') {
        return NextResponse.json(
          { error: 'An account with this linked email address is already registered.' },
          { status: 409 }
        );
      }
      return NextResponse.json({ error: 'Failed to register Supabase account.' }, { status: 500 });
    }

    return NextResponse.json(
      {
        account: {
          id: data.id,
          linkedEmail: data.linked_email,
          displayName: data.display_name,
          description: data.description ?? '',
          projectCount: 0,
          healthyCount: 0,
          attentionCount: 0,
          createdAt: data.created_at,
          updatedAt: data.updated_at,
        } satisfies SupabaseAccountDTO,
      },
      { status: 201 }
    );
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }
}
