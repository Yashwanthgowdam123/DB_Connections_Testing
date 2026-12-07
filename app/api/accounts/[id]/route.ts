import { NextRequest, NextResponse } from 'next/server';
import { requireApiSession } from '@/lib/auth/session';
import { getAppSupabaseClient } from '@/lib/supabase/server';
import { accountSchema, uuidParamSchema } from '@/lib/validation/schemas';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiSession(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!uuidParamSchema.safeParse(id).success) {
    return NextResponse.json({ error: 'Invalid account identifier.' }, { status: 400 });
  }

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
      .update({
        linked_email: parsed.data.linkedEmail.toLowerCase(),
        display_name: parsed.data.displayName,
        description: parsed.data.description,
      })
      .eq('id', id)
      .select('*')
      .maybeSingle();

    if (error) {
      if (error.code === '23505') {
        return NextResponse.json(
          { error: 'Another account already uses this linked email address.' },
          { status: 409 }
        );
      }
      return NextResponse.json({ error: 'Failed to update account.' }, { status: 500 });
    }

    if (!data) {
      return NextResponse.json({ error: 'Account not found.' }, { status: 404 });
    }

    return NextResponse.json({
      account: {
        id: data.id,
        linkedEmail: data.linked_email,
        displayName: data.display_name,
        description: data.description ?? '',
        createdAt: data.created_at,
        updatedAt: data.updated_at,
      },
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
    return NextResponse.json({ error: 'Invalid account identifier.' }, { status: 400 });
  }

  const supabase = getAppSupabaseClient();

  const { count, error: countError } = await supabase
    .from('supabase_projects')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', id);

  if (countError) {
    return NextResponse.json({ error: 'Unable to verify linked projects for this account.' }, { status: 500 });
  }

  if ((count ?? 0) > 0) {
    return NextResponse.json(
      {
        error:
          'This account still has linked projects. Remove or reassign its projects before deleting the account.',
      },
      { status: 409 }
    );
  }

  const { data, error } = await supabase
    .from('supabase_accounts')
    .delete()
    .eq('id', id)
    .select('id')
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: 'Failed to remove account.' }, { status: 500 });
  }

  if (!data) {
    return NextResponse.json({ error: 'Account not found.' }, { status: 404 });
  }

  return NextResponse.json({ ok: true });
}
