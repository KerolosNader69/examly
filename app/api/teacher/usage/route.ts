import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { getTeacherFromRequest } from '@/lib/serverAuth';
import { getEnforcementMode } from '@/lib/planEnforcement';
import { loadUsageForTeachers } from '@/lib/planUsageServer';

export const dynamic = 'force-dynamic';
const NO_STORE = { 'Cache-Control': 'no-store' };

/**
 * GET /api/teacher/usage
 * The logged-in teacher's real usage from the ledger plus recent "limit reached" events.
 * mode 'off' means usage is not being tracked yet: nothing is read from the usage tables.
 */
export async function GET(request: Request) {
  const auth = await getTeacherFromRequest(request);
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE });

  const mode = getEnforcementMode();
  if (mode === 'off') return NextResponse.json({ mode, usage: null, events: [] }, { headers: NO_STORE });

  const { data: teacher } = await supabaseAdmin.from('teachers').select('id, plan').eq('id', auth.teacherId).maybeSingle();
  if (!teacher) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE });

  const usage = await loadUsageForTeachers([{ id: teacher.id, plan: teacher.plan }]);
  const { data: events } = await supabaseAdmin
    .from('plan_enforcement_events')
    .select('event, reason, mode, created_at')
    .eq('teacher_id', teacher.id)
    .order('created_at', { ascending: false })
    .limit(10);

  return NextResponse.json(
    { mode, usage: usage?.get(teacher.id) ?? null, events: events ?? [] },
    { headers: NO_STORE }
  );
}
