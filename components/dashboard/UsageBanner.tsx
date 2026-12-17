'use client';

import React from 'react';
import Link from 'next/link';
import { authedFetch } from '@/lib/authedFetch';
import type { TeacherUsage } from '@/lib/planUsage';
import { MESSAGES, PLANS, UPGRADE_HREF } from '@/lib/plans';

export interface UsageResponse {
  mode: 'off' | 'shadow' | 'enforce';
  usage: TeacherUsage | null;
  events: { event: string; reason: string; mode: string; created_at: string }[];
}

/** Loads the teacher's real usage; null while loading or when unavailable. */
export function useTeacherUsage(): UsageResponse | null {
  const [data, setData] = React.useState<UsageResponse | null>(null);
  React.useEffect(() => {
    let alive = true;
    authedFetch('/api/teacher/usage')
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (alive) setData(j);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return data;
}

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Africa/Cairo' });

/**
 * Dashboard usage meter: "Sessions used / limit" for every teacher, with the 80% warning and the
 * quota-reached message (EN + AR) and an upgrade link. Hidden only when usage is not tracked
 * (PLAN_ENFORCEMENT_MODE=off) or not available yet (usage tables not installed).
 */
export default function UsageBanner() {
  const data = useTeacherUsage();
  const usage = data?.usage;
  if (!data || data.mode === 'off' || !usage) return null;

  const m = usage.ai;
  const planName = PLANS[usage.plan].name.en;
  const effectiveLimit = m.limit === null ? null : m.limit + m.bonusGranted;
  const usedTotal = m.used + m.bonusUsed;
  const pct = effectiveLimit ? Math.min(100, Math.round((usedTotal / effectiveLimit) * 100)) : 0;
  const tone =
    m.level === 'limit'
      ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
      : m.level === 'warn'
        ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
        : 'bg-white dark:bg-dark-surface border-primary-teal/15 text-text-dark dark:text-light-mint';
  const bar = m.level === 'limit' ? 'bg-rose-500' : m.level === 'warn' ? 'bg-amber-500' : 'bg-primary-teal';
  const message = m.level === 'limit' ? MESSAGES.teacherQuotaReached : m.level === 'warn' ? MESSAGES.teacherQuotaWarning : null;

  return (
    <div role="status" className={`mb-6 rounded-card-lg border p-4 text-sm ${tone}`}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex-1 min-w-0">
          <p className="font-semibold">
            Sessions used: {usedTotal}
            {effectiveLimit !== null ? ` / ${effectiveLimit}` : ''}
            <span className="font-normal opacity-70">
              {' '}
              · {planName} plan
              {effectiveLimit === null
                ? ' · no session limit'
                : m.period === 'month' && m.resetsAt
                  ? ` · resets ${fmtDate(m.resetsAt)}`
                  : ' · one-time trial'}
            </span>
          </p>
          {effectiveLimit !== null && (
            <div className="mt-2 h-2 w-full rounded-full bg-black/10 dark:bg-white/10 overflow-hidden" aria-hidden="true">
              <div className={`h-full ${bar}`} style={{ width: `${pct}%` }} />
            </div>
          )}
          {message && (
            <div className="text-xs mt-2 space-y-0.5">
              <p>{message.en}</p>
              <p dir="rtl" lang="ar">
                {message.ar}
              </p>
            </div>
          )}
        </div>
        {message && (
          <Link
            href={UPGRADE_HREF}
            className="px-4 py-2 rounded-card bg-primary-teal text-white text-xs font-semibold text-center whitespace-nowrap"
          >
            {MESSAGES.upgradeCta.en} / <span lang="ar">{MESSAGES.upgradeCta.ar}</span>
          </Link>
        )}
      </div>
    </div>
  );
}
