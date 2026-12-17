import { supabaseAdmin } from '@/lib/supabase-admin';
import { isUsageSchemaMissing, quotaMonthStart } from '@/lib/planEnforcement';
import { buildUsage, type TeacherUsage, type UsageRow } from '@/lib/planUsage';

/**
 * Server only. Usage per teacher from the SQL function usage_counts() (proposals/003).
 * Returns null when the function/tables are not applied yet or the call fails, so callers
 * degrade to "usage unavailable" instead of breaking the page.
 */
export async function loadUsageForTeachers(
  teachers: { id: string; plan: string | null }[],
  now: Date = new Date()
): Promise<Map<string, TeacherUsage> | null> {
  if (teachers.length === 0) return new Map();
  const { data, error } = await supabaseAdmin.rpc('usage_counts', {
    p_teacher_ids: teachers.map((t) => t.id),
    p_month_start: quotaMonthStart(now).toISOString(),
  });
  if (error) {
    console.error(
      isUsageSchemaMissing(error) ? 'usage_counts missing (apply proposals/002 + 003)' : 'usage_counts failed:',
      error.message
    );
    return null;
  }
  const byTeacher = new Map<string, UsageRow[]>();
  for (const r of (data as (UsageRow & { teacher_id: string })[] | null) ?? []) {
    const list = byTeacher.get(r.teacher_id) ?? [];
    list.push(r);
    byTeacher.set(r.teacher_id, list);
  }
  return new Map(teachers.map((t) => [t.id, buildUsage(t.plan, byTeacher.get(t.id) ?? [], now)]));
}
