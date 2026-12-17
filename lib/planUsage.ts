/**
 * Turns the aggregated rows of the SQL function usage_counts() (proposals/003) into
 * what the billing page, the dashboard warning and the admin list display.
 * Pure (no DB access) so it is unit-tested. Limits come only from lib/plans.ts.
 */
import { normalizePlan, type PlanId } from './plans.ts';
import { currentMonthStartUtc, limitFor, type UsagePeriod } from './planEnforcement.ts';

export interface UsageRow {
  kind: string; // 'ai' | 'mcq' | 'grant'
  source: string; // 'plan' | 'overage' | 'bonus'
  period_start: string | null;
  n: number | string; // bigint comes back as a string from PostgREST
}

export type UsageLevel = 'ok' | 'warn' | 'limit';

export interface Meter {
  /** Sessions counted against the plan allowance (includes shadow-mode overage). */
  used: number;
  /** Plan allowance; null = unlimited / agreed per contract. */
  limit: number | null;
  bonusGranted: number;
  bonusUsed: number;
  /** Sessions left including unused bonus; null when unlimited. */
  remaining: number | null;
  period: UsagePeriod;
  /** Next reset (ISO) for monthly meters, null for lifetime. */
  resetsAt: string | null;
  level: UsageLevel;
}

export interface TeacherUsage {
  plan: PlanId;
  ai: Meter;
  /** Only for plans that cap MCQ students (Free). */
  mcq: Meter | null;
}

const num = (v: number | string) => Number(v) || 0;
const sameInstant = (a: string | null, b: Date) => a !== null && Date.parse(a) === b.getTime();
const EPOCH = new Date(0);

/** 80% -> warn, 100% (or more) -> limit. */
export function usageLevel(used: number, effectiveLimit: number | null): UsageLevel {
  if (effectiveLimit === null || effectiveLimit <= 0) return 'ok';
  const ratio = used / effectiveLimit;
  return ratio >= 1 ? 'limit' : ratio >= 0.8 ? 'warn' : 'ok';
}

function meter(plan: PlanId, kind: 'ai' | 'mcq', rows: UsageRow[], now: Date): Meter {
  const { limit, period } = limitFor(plan, kind);
  const monthStart = currentMonthStartUtc(now);
  const periodStart = period === 'month' ? monthStart : EPOCH;

  let used = 0;
  let bonusUsed = 0;
  let bonusGranted = 0;
  for (const r of rows) {
    if (kind === 'ai' && r.kind === 'grant') bonusGranted += num(r.n);
    if (r.kind !== kind) continue;
    if (r.source === 'bonus') bonusUsed += num(r.n);
    else if (sameInstant(r.period_start, periodStart)) used += num(r.n);
  }
  if (kind === 'mcq') {
    bonusGranted = 0;
    bonusUsed = 0;
  }

  const effectiveLimit = limit === null ? null : limit + bonusGranted;
  const remaining =
    limit === null ? null : Math.max(0, limit - used) + Math.max(0, bonusGranted - bonusUsed);
  const resetsAt =
    period === 'month' ? new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 1)).toISOString() : null;

  return {
    used,
    limit,
    bonusGranted,
    bonusUsed,
    remaining,
    period,
    resetsAt,
    level: usageLevel(used + bonusUsed, effectiveLimit),
  };
}

export function buildUsage(planValue: unknown, rows: UsageRow[], now: Date = new Date()): TeacherUsage {
  const plan = normalizePlan(planValue);
  const ai = meter(plan, 'ai', rows, now);
  const mcqLimited = limitFor(plan, 'mcq').limit !== null;
  return { plan, ai, mcq: mcqLimited ? meter(plan, 'mcq', rows, now) : null };
}
