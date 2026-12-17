/**
 * Server-side plan enforcement for NEW student sessions (called by /api/exam/join).
 *
 * Pure logic with injected dependencies so it is unit-testable: the Supabase-backed
 * dependencies live in lib/planEnforcementServer.ts. Limits are read ONLY from
 * lib/plans.ts (passed to the DB function as parameters, never hardcoded in SQL).
 *
 * Modes (env PLAN_ENFORCEMENT_MODE):
 *   off      (default) no usage DB access at all. Only the suspended-teacher check runs.
 *   shadow   usage is recorded and "would block" events are logged, but nobody is blocked.
 *   enforce  new sessions are blocked once the limit is reached.
 *
 * Only NEW attempts are ever blocked. Resuming/continuing a session never reaches this code.
 * Erasable TypeScript only (no enums): the node test runner imports this file directly.
 */
import { createHash } from 'node:crypto';
import { PLANS, normalizePlan, type PlanId } from './plans.ts';

export type EnforcementMode = 'off' | 'shadow' | 'enforce';

/** Unknown / missing values mean `off` (never accidentally enforce). */
export function getEnforcementMode(raw: string | undefined | null = process.env.PLAN_ENFORCEMENT_MODE): EnforcementMode {
  const v = (raw ?? '').trim().toLowerCase();
  return v === 'shadow' || v === 'enforce' ? v : 'off';
}

/** ai = recorded/AI-graded exam, mcq = multiple choice, none = not counted (essay: teacher-graded). */
export type ExamKind = 'ai' | 'mcq' | 'none';

const AI_EXAM_TYPES = new Set(['audio', 'video', 'audio_video']);

/** Missing type = 'audio' (same default as the rest of the app, see lib/consent.ts). */
export function classifyExam(examType: unknown): ExamKind {
  const t = typeof examType === 'string' && examType ? examType : 'audio';
  if (AI_EXAM_TYPES.has(t)) return 'ai';
  if (t === 'mcq') return 'mcq';
  return 'none';
}

export type UsagePeriod = 'month' | 'lifetime';

/** The limit that applies to this plan and kind, from lib/plans.ts. `limit: null` = unlimited. */
export function limitFor(plan: PlanId, kind: 'ai' | 'mcq'): { limit: number | null; period: UsagePeriod } {
  const p = PLANS[plan];
  if (kind === 'mcq') return { limit: p.mcqStudentLimit, period: 'lifetime' }; // Free: lifetime student cap
  return { limit: p.includedAiSessions, period: p.sessionPeriod === 'monthly' ? 'month' : 'lifetime' };
}

/** First instant of the current UTC calendar month (the boundary used by the DB function). */
export function currentMonthStartUtc(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export interface EnforcementEvent {
  teacherId: string;
  examId: string;
  sessionId: string;
  event: 'would_block' | 'blocked' | 'usage_error';
  reason: string;
  plan: PlanId;
  kind: 'ai' | 'mcq';
  mode: 'shadow' | 'enforce';
  used: number | null;
  planLimit: number | null;
}

export interface EnforcementDeps {
  mode: EnforcementMode;
  rpc(fn: string, args: Record<string, unknown>): Promise<{ data: unknown; error: { message: string } | null }>;
  /** Must never throw. */
  logEvent(event: EnforcementEvent): Promise<void>;
}

export interface TeacherForEnforcement {
  id: string;
  plan: string | null;
  status: string | null;
}

export type DenyCode = 'teacher_suspended' | 'limit_reached' | 'usage_unavailable' | 'duplicate' | 'teacher_missing';

export type AdmitResult =
  | {
      allow: true;
      /** Which counter this session was counted against; 'none' = nothing recorded. */
      counted: 'ai' | 'mcq' | 'none';
      /** True when a ledger row exists for sessionId (so a failed insert must call releaseSession). */
      consumed: boolean;
      /** Shadow mode only: enforce mode would have blocked this attempt. */
      wouldBlock?: boolean;
    }
  | { allow: false; code: DenyCode; httpStatus: number };

/** Safe for students: no plan, billing or limit details. */
export const STUDENT_UNAVAILABLE_MESSAGE = 'This exam is temporarily unavailable. Please contact your teacher.';

export function attemptKey(examId: string, studentName: string, studentCode: string): string {
  return createHash('sha256').update(`${examId}|${studentName.trim().toLowerCase()}|${studentCode.trim()}`).digest('hex');
}

const reasonFor = (kind: 'ai' | 'mcq') => (kind === 'ai' ? 'ai_session_limit' : 'mcq_student_limit');

export async function admitNewSession(
  deps: EnforcementDeps,
  input: {
    teacher: TeacherForEnforcement | null;
    exam: { id: string; exam_type: string | null };
    sessionId: string;
    studentName: string;
    studentCode: string;
  }
): Promise<AdmitResult> {
  const { teacher, exam, sessionId } = input;
  if (!teacher) return { allow: false, code: 'teacher_missing', httpStatus: 403 };

  // Bug fix (always on, independent of the mode): suspended teachers' exams accept no new students.
  if (teacher.status === 'suspended') return { allow: false, code: 'teacher_suspended', httpStatus: 403 };

  if (deps.mode === 'off') return { allow: true, counted: 'none', consumed: false };

  const kind = classifyExam(exam.exam_type);
  if (kind === 'none') return { allow: true, counted: 'none', consumed: false };

  const plan = normalizePlan(teacher.plan);
  const { limit, period } = limitFor(plan, kind);
  if (limit === null) return { allow: true, counted: 'none', consumed: false }; // unlimited: nothing to track

  const mode = deps.mode; // 'shadow' | 'enforce'
  const baseEvent = { teacherId: teacher.id, examId: exam.id, sessionId, plan, kind, mode } as const;

  const res = await deps
    .rpc('consume_session', {
      p_teacher_id: teacher.id,
      p_session_id: sessionId,
      p_kind: kind,
      p_limit: limit,
      p_period: period,
      p_exam_id: exam.id,
      p_attempt_key: attemptKey(exam.id, input.studentName, input.studentCode),
      p_enforce: mode === 'enforce',
    })
    .catch((e: unknown) => ({ data: null, error: { message: e instanceof Error ? e.message : String(e) } }));

  const data = res.data as { status?: string; used?: number; recorded?: boolean } | null;
  const status = res.error ? null : data?.status;

  if (status === 'ok') return { allow: true, counted: kind, consumed: true };

  if (status === 'duplicate') return { allow: false, code: 'duplicate', httpStatus: 409 };

  if (status === 'limit_reached') {
    const used = typeof data?.used === 'number' ? data.used : null;
    if (mode === 'enforce') {
      await deps.logEvent({ ...baseEvent, event: 'blocked', reason: reasonFor(kind), used, planLimit: limit });
      return { allow: false, code: 'limit_reached', httpStatus: 403 };
    }
    await deps.logEvent({ ...baseEvent, event: 'would_block', reason: reasonFor(kind), used, planLimit: limit });
    return { allow: true, counted: kind, consumed: data?.recorded === true, wouldBlock: true };
  }

  if (status === 'teacher_not_found') return { allow: false, code: 'teacher_missing', httpStatus: 403 };

  // The usage DB failed (or answered something unexpected).
  // Failure policy: enforce = fail-closed for NEW joins (a limit we cannot check is not a limit we can promise);
  // shadow = fail-open (observing must never hurt students). Students already inside an exam never come here.
  await deps.logEvent({
    ...baseEvent,
    event: 'usage_error',
    reason: res.error ? 'rpc_error' : 'unexpected_status',
    used: null,
    planLimit: limit,
  });
  if (mode === 'enforce') return { allow: false, code: 'usage_unavailable', httpStatus: 503 };
  return { allow: true, counted: 'none', consumed: false };
}

/** Undo a consumption when the student_sessions insert failed afterwards. Never throws. */
export async function releaseSession(deps: Pick<EnforcementDeps, 'rpc'>, sessionId: string): Promise<void> {
  try {
    await deps.rpc('release_session', { p_session_id: sessionId });
  } catch {
    // The row stays counted; a lost credit is better than an unhandled error. Logged by the caller.
  }
}
