import { supabaseAdmin } from '@/lib/supabase-admin';
import { getEnforcementMode, type EnforcementDeps, type EnforcementEvent } from '@/lib/planEnforcement';

/** Supabase-backed dependencies for lib/planEnforcement.ts. Server only. */
export function getEnforcementDeps(): EnforcementDeps {
  return {
    mode: getEnforcementMode(),
    rpc: async (fn, args) => {
      const { data, error } = await supabaseAdmin.rpc(fn, args);
      return { data, error: error ? { message: error.message, code: error.code } : null };
    },
    logEvent: logEnforcementEvent,
  };
}

/** Fire-and-log: records why a student was (or would be) blocked. Never throws, never contains student names. */
export async function logEnforcementEvent(e: EnforcementEvent): Promise<void> {
  try {
    const { error } = await supabaseAdmin.from('plan_enforcement_events').insert([
      {
        teacher_id: e.teacherId,
        exam_id: e.examId,
        session_id: e.sessionId,
        event: e.event,
        reason: e.reason,
        plan: e.plan,
        kind: e.kind,
        mode: e.mode,
        used: e.used,
        plan_limit: e.planLimit,
      },
    ]);
    if (error) console.error('plan_enforcement_events insert failed:', error.message);
  } catch (err) {
    console.error('plan_enforcement_events insert error:', err instanceof Error ? err.message : err);
  }
  console.warn(`[plan-enforcement] ${e.event} teacher=${e.teacherId} plan=${e.plan} reason=${e.reason} mode=${e.mode}`);
}
