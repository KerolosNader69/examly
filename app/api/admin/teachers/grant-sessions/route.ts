import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { ADMIN_SESSION_COOKIE, verifyAdminSession } from '@/lib/adminSession';
import { isUuid } from '@/lib/examPublic';

export const dynamic = 'force-dynamic';

/**
 * POST /api/admin/teachers/grant-sessions   Body: { teacherId, sessions, reason }
 * Adds bonus AI sessions to a teacher. The SQL function grant_bonus_sessions() writes the grant
 * AND the audit_logs row in one transaction, so a grant can never exist without its audit entry.
 */
export async function POST(request: Request) {
  const session = await verifyAdminSession((await cookies()).get(ADMIN_SESSION_COOKIE)?.value);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const sessions = Number(body?.sessions);
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';

  if (!isUuid(body?.teacherId)) return NextResponse.json({ error: 'A valid teacherId is required.' }, { status: 400 });
  if (!Number.isInteger(sessions) || sessions < 1 || sessions > 100000) {
    return NextResponse.json({ error: 'Sessions must be a whole number between 1 and 100000.' }, { status: 400 });
  }
  if (reason.length < 3 || reason.length > 500) {
    return NextResponse.json({ error: 'A reason of 3 to 500 characters is required.' }, { status: 400 });
  }

  const ip = request.headers.get('x-forwarded-for') || request.headers.get('x-real-ip') || '127.0.0.1';
  const { data, error } = await supabaseAdmin.rpc('grant_bonus_sessions', {
    p_teacher_id: body.teacherId,
    p_sessions: sessions,
    p_reason: reason,
    p_actor: session.email,
    p_ip: ip,
  });
  if (error) {
    console.error('grant_bonus_sessions failed:', error.message);
    return NextResponse.json({ error: 'Could not grant sessions.' }, { status: 500 });
  }
  if ((data as { status?: string } | null)?.status === 'teacher_not_found') {
    return NextResponse.json({ error: 'Teacher not found.' }, { status: 404 });
  }
  return NextResponse.json({ success: true });
}
