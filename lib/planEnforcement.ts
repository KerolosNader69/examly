/**
 * Server-side plan enforcement for NEW student sessions (called by /api/exam/join).
 *
 * Pure logic with injected dependencies so it is unit-testable: the Supabase-backed
 * dependencies live in lib/planEnforcementServer.ts. Quotas are read ONLY from lib/plans.ts
 * and passed to the DB function as parameters (never hardcoded in SQL).
 *
 * Modes (env PLAN_ENFORCEMENT_MODE):
 *   enforce  (DEFAULT, also for unknown values) new sessions are blocked once the quota is reached.
 *   shadow   usage is recorded and "would block" events are logged, but nobody is blocked.
 *   off      no usage DB access at all. Only the suspended-teacher check runs. Must be set explicitly.
 *
 * What is counted: one NEW attempt at a recorded, AI-graded exam (audio / video / audio_video)
 * = one session. Retakes are new attempts. MCQ and essay attempts make no AI call: never counted.
 * Institution accounts (plan without a quota, see lib/plans.ts) are never counted or blocked.
 *
 * Failure policy for NEW joins in enforce mode: fail CLOSED (503) on any usage-DB error,
 * EXCEPT when the usage tables/functions are not installed at all (rollout window before
 * proposals/002 + 003 are applied): then the join is allowed, counted nowhere, and a loud
 * error is logged on every join, so a deploy that runs ahead of the SQL never refuses every exam.
 *
 * Only NEW attempts are ever blocked. Resuming/continuing a session never reaches this code.
 * Erasable TypeScript only (no enums): the node test runner imports this file directly.
 */
import { createHash } from 'node:crypto';
import {
  QUOTA_TIME_ZONE,
  getFreeQuotaMode,
  normalizePlan,
  sessionQuotaFor,
  type FreeQuotaMode,
  type PlanId,
} from './plans.ts';

export type EnforcementMode = 'off' | 'shadow' | 'enforce';

/** Safe default: anything other than an explicit "off" or "shadow" (including unset) means enforce. */
export function getEnforcementMode(raw: string | undefined | null = process.env.PLAN_ENFORCEMENT_MODE): EnforcementMode {
  const v = (raw ?? '').trim().toLowerCase();
  return v === 'off' || v === 'shadow' ? v : 'enforce';
}

/** ai = recorded, AI-graded exam (uses quota); mcq / none (essay) are never counted. */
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

/** The AI-session quota for this plan, from lib/plans.ts. `limit: null` = no quota (institutions). */
export function limitFor(plan: PlanId, freeMode: FreeQuotaMode = getFreeQuotaMode()): { limit: number | null; period: UsagePeriod } {
  return sessionQuotaFor(plan, freeMode);
}

interface ZonedParts {
  y: number;
  m: number;
  d: number;
  h: number;
  mi: number;
  s: number;
}

function zonedParts(date: Date, timeZone: string): ZonedParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return { y: get('year'), m: get('month'), d: get('day'), h: get('hour'), mi: get('minute'), s: get('second') };
}

/** Offset of `timeZone` from UTC at `date`, in ms (Cairo: +2 h, or +3 h in summer time). */
function zoneOffsetMs(date: Date, timeZone: string): number {
  const p = zonedParts(date, timeZone);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(date.getTime() / 1000) * 1000;
}

/**
 * First instant (00:00 local time on the 1st) of the calendar month containing `now` in
 * `timeZone`, shifted by `monthOffset` months. Equals the SQL
 * `date_trunc('month', now() at time zone tz) at time zone tz` used by consume_session.
 */
export function quotaMonthStart(now: Date = new Date(), timeZone: string = QUOTA_TIME_ZONE, monthOffset = 0): Date {
  const p = zonedParts(now, timeZone);
  const asUtc = Date.UTC(p.y, p.m - 1 + monthOffset, 1);
  let t = asUtc - zoneOffsetMs(new Date(asUtc), timeZone);
  t = asUtc - zoneOffsetMs(new Date(t), timeZone); // second pass in case the offset differs at the real instant
  return new Date(t);
}

export interface EnforcementEvent {
  teacherId: string;
  examId: string;
  sessionId: string;
  event: 'would_block' | 'blocked' | 'usage_error';
  reason: string;
  plan: PlanId;
  kind: 'ai';
  mode: 'shadow' | 'enforce';
  used: number | null;
  planLimit: number | null;
}

export interface RpcError {
  message: string;
  /** PostgREST / Postgres error code when available (e.g. PGRST202, 42883). */
  code?: string;
}

export interface EnforcementDeps {
  mode: EnforcementMode;
  /** Defaults to getFreeQuotaMode() (env FREE_QUOTA_MODE). */
  freeQuotaMode?: FreeQuotaMode;
  rpc(fn: string, args: Record<string, unknown>): Promise<{ data: unknown; error: RpcError | null }>;
  /** Must never throw. */
  logEvent(event: EnforcementEvent): Promise<void>;
  /** Called when the usage tables/functions are missing. Defaults to console.error. */
  warnSchemaMissing?(detail: string): void;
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
      /** 'ai' = counted against the plan quota; 'none' = nothing recorded. */
      counted: 'ai' | 'none';
      /** True when a ledger row exists for sessionId (so a failed insert must call releaseSession). */
      consumed: boolean;
      /** Shadow mode only: enforce mode would have blocked this attempt. */
      wouldBlock?: boolean;
      /** Rollout window: the usage schema is not installed, the quota was NOT checked. */
      usageSchemaMissing?: boolean;
    }
  | { allow: false; code: DenyCode; httpStatus: number };

export function attemptKey(examId: string, studentName: string, studentCode: string): string {
  return createHash('sha256').update(`${examId}|${studentName.trim().toLowerCase()}|${studentCode.trim()}`).digest('hex');
}

/**
 * Errors meaning "the usage tables/functions are not installed" (proposals/002 + 003 not applied):
 * PostgREST PGRST202 (function not in schema cache), Postgres 42883 (undefined function),
 * 42P01 (undefined table). Everything else is a real failure and fails closed.
 */
const SCHEMA_MISSING_CODES = new Set(['PGRST202', '42883', '42P01']);
export function isUsageSchemaMissing(error: RpcError | null | undefined): boolean {
  if (!error) return false;
  if (error.code && SCHEMA_MISSING_CODES.has(error.code)) return true;
  return /could not find the function|function public\.consume_session.* does not exist|relation "public\.teacher_session_usage" does not exist/i.test(
    error.message ?? ''
  );
}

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

  // Always on, independent of the mode: suspended teachers' exams accept no new students.
  if (teacher.status === 'suspended') return { allow: false, code: 'teacher_suspended', httpStatus: 403 };

  if (deps.mode === 'off') return { allow: true, counted: 'none', consumed: false };

  // Only recorded AI-graded exams use quota.
  if (classifyExam(exam.exam_type) !== 'ai') return { allow: true, counted: 'none', consumed: false };

  const plan = normalizePlan(teacher.plan);
  const { limit, period } = limitFor(plan, deps.freeQuotaMode ?? getFreeQuotaMode());
  // Institutions: no quota, nothing to track (they keep working exactly as before).
  if (limit === null) return { allow: true, counted: 'none', consumed: false };

  const mode = deps.mode; // 'shadow' | 'enforce'
  const baseEvent = { teacherId: teacher.id, examId: exam.id, sessionId, plan, kind: 'ai', mode } as const;

  const res = await deps
    .rpc('consume_session', {
      p_teacher_id: teacher.id,
      p_session_id: sessionId,
      p_kind: 'ai',
      p_limit: limit,
      p_period: period,
      p_exam_id: exam.id,
      p_attempt_key: attemptKey(exam.id, input.studentName, input.studentCode),
      p_enforce: mode === 'enforce',
      p_time_zone: QUOTA_TIME_ZONE,
    })
    .catch((e: unknown) => ({ data: null, error: { message: e instanceof Error ? e.message : String(e) } as RpcError }));

  if (res.error && isUsageSchemaMissing(res.error)) {
    // Rollout window only (SQL not applied yet). Never refuse every exam because of a deploy order
    // mistake; logged loudly on every join so it cannot go unnoticed.
    const warn = deps.warnSchemaMissing ?? ((d: string) => console.error(d));
    warn(`[plan-enforcement] usage schema missing (apply proposals/002 + 003): quota NOT enforced. teacher=${teacher.id} code=${res.error.code ?? 'n/a'}`);
    return { allow: true, counted: 'none', consumed: false, usageSchemaMissing: true };
  }

  const data = res.data as { status?: string; used?: number; recorded?: boolean } | null;
  const status = res.error ? null : data?.status;

  if (status === 'ok') return { allow: true, counted: 'ai', consumed: true };

  if (status === 'duplicate') return { allow: false, code: 'duplicate', httpStatus: 409 };

  if (status === 'limit_reached') {
    const used = typeof data?.used === 'number' ? data.used : null;
    if (mode === 'enforce') {
      await deps.logEvent({ ...baseEvent, event: 'blocked', reason: 'ai_session_limit', used, planLimit: limit });
      return { allow: false, code: 'limit_reached', httpStatus: 403 };
    }
    await deps.logEvent({ ...baseEvent, event: 'would_block', reason: 'ai_session_limit', used, planLimit: limit });
    return { allow: true, counted: 'ai', consumed: data?.recorded === true, wouldBlock: true };
  }

  if (status === 'teacher_not_found') return { allow: false, code: 'teacher_missing', httpStatus: 403 };

  // The usage DB failed (or answered something unexpected).
  // enforce = fail-closed for NEW joins (a limit we cannot check is not a limit we can promise);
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
