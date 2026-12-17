/**
 * Turns the aggregated rows of the SQL function usage_counts() (proposals/003) into what the
 * dashboard usage meter, the 80% warning, the billing page and the admin list display.
 * Pure (no DB access) so it is unit-tested. Quotas come only from lib/plans.ts.
 */
import { QUOTA_TIME_ZONE, USAGE_WARNING_RATIO, getFreeQuotaMode, normalizePlan, type FreeQuotaMode, type PlanId } from './plans.ts';
import { limitFor, quotaMonthStart, type UsagePeriod } from './planEnforcement.ts';

export interface UsageRow {
  kind: string; // 'ai' | 'grant' (older rows may say 'mcq'; ignored)
  source: string; // 'plan' | 'overage' | 'bonus'
  scope: string; // 'month' | 'all'
  n: number | string; // bigint comes back as a string from PostgREST
}

export type UsageLevel = 'ok' | 'warn' | 'limit';

export interface Meter {
  /** Sessions counted against the plan quota in the current period (includes shadow-mode overage). */
  used: number;
  /** Plan quota; null = no quota (institutions). */
  limit: number | null;
  bonusGranted: number;
  bonusUsed: number;
  /** Sessions left including unused bonus; null when there is no quota. */
  remaining: number | null;
  period: UsagePeriod;
  /** Next reset (ISO) for monthly quotas, null for the lifetime Free trial. */
  resetsAt: string | null;
  level: UsageLevel;
}

export interface TeacherUsage {
  plan: PlanId;
  /** AI sessions (the only metered unit). */
  ai: Meter;
}

const num = (v: number | string) => Number(v) || 0;

/** >= USAGE_WARNING_RATIO (80%) -> warn, >= 100% -> limit. */
export function usageLevel(used: number, effectiveLimit: number | null): UsageLevel {
  if (effectiveLimit === null) return 'ok';
  if (effectiveLimit <= 0) return 'limit';
  const ratio = used / effectiveLimit;
  return ratio >= 1 ? 'limit' : ratio >= USAGE_WARNING_RATIO ? 'warn' : 'ok';
}

export function buildUsage(
  planValue: unknown,
  rows: UsageRow[],
  now: Date = new Date(),
  freeMode: FreeQuotaMode = getFreeQuotaMode()
): TeacherUsage {
  const plan = normalizePlan(planValue);
  const { limit, period } = limitFor(plan, freeMode);
  const wantScope = period === 'month' ? 'month' : 'all';

  let used = 0;
  let bonusUsed = 0;
  let bonusGranted = 0;
  for (const r of rows) {
    if (r.kind === 'grant') bonusGranted += num(r.n);
    else if (r.kind === 'ai' && r.source === 'bonus') bonusUsed += num(r.n);
    else if (r.kind === 'ai' && (r.source === 'plan' || r.source === 'overage') && r.scope === wantScope) used += num(r.n);
  }

  const effectiveLimit = limit === null ? null : limit + bonusGranted;
  const remaining = limit === null ? null : Math.max(0, limit - used) + Math.max(0, bonusGranted - bonusUsed);
  const resetsAt = period === 'month' ? quotaMonthStart(now, QUOTA_TIME_ZONE, 1).toISOString() : null;

  return {
    plan,
    ai: { used, limit, bonusGranted, bonusUsed, remaining, period, resetsAt, level: usageLevel(used + bonusUsed, effectiveLimit) },
  };
}
