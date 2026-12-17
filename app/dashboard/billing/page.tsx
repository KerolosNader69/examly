'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import Badge from '@/components/ui/Badge';
import { supabase } from '@/lib/supabase';
import { useTeacherUsage } from '@/components/dashboard/UsageBanner';
import type { Meter } from '@/lib/planUsage';
import {
  MESSAGES,
  PLANS,
  UPGRADE_HREF,
  describeSessionQuota,
  formatPlanPrice,
  normalizePlan,
  planHasFeature,
  planPricePeriod,
  type PlanFeature,
  type PlanId,
} from '@/lib/plans';

const BADGE_COLOR: Record<PlanId, 'gray' | 'teal' | 'gold' | 'green'> = {
  free: 'gray',
  starter: 'teal',
  pro: 'gold',
  business: 'gold',
  enterprise: 'green',
};

const FEATURE_ROWS: [PlanFeature, string][] = [
  ['webPdfImport', 'Import questions from a PDF or Word file'],
  ['classInsights', 'AI class insights'],
  ['telegramBot', 'Telegram bot (create MCQ exams from a PDF)'],
];

function UsageMeter({ label, m, hint }: { label: string; m: Meter; hint?: string }) {
  const cap = m.limit === null ? null : m.limit + m.bonusGranted;
  const used = m.used + m.bonusUsed;
  const pct = cap ? Math.min(100, Math.round((used / cap) * 100)) : 0;
  const bar = m.level === 'limit' ? 'bg-rose-500' : m.level === 'warn' ? 'bg-amber-500' : 'bg-primary-teal';
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-sm">
        <span className="font-semibold text-deep-teal dark:text-light-mint">{label}</span>
        <span className="font-mono font-bold text-deep-teal dark:text-white">
          {used}
          {cap !== null ? ` / ${cap}` : ''}
        </span>
      </div>
      {cap !== null && (
        <div className="h-2.5 bg-gray-100 dark:bg-white/10 rounded-full overflow-hidden">
          <div className={`h-full rounded-full ${bar}`} style={{ width: `${pct}%` }} />
        </div>
      )}
      <p className="text-xs text-text-dark/60 dark:text-light-mint/60">
        {m.remaining === null ? 'No session limit.' : `${m.remaining} remaining`}
        {m.bonusGranted > 0 ? ` (includes ${m.bonusGranted} bonus sessions granted by our team)` : ''}
        {m.resetsAt
          ? ` · resets ${new Date(m.resetsAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Cairo' })} (Cairo time)`
          : ''}
        {hint ? ` · ${hint}` : ''}
      </p>
    </div>
  );
}

export default function TeacherBillingPage() {
  const usageData = useTeacherUsage();
  const [planId, setPlanId] = useState<PlanId | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let isMounted = true;
    async function loadPlan() {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) throw new Error('not signed in');
        const { data, error } = await supabase.from('teachers').select('plan').eq('id', user.id).single();
        if (error || !data) throw error || new Error('no teacher row');
        if (isMounted) setPlanId(normalizePlan(data.plan));
      } catch {
        if (isMounted) setLoadFailed(true);
      } finally {
        if (isMounted) setLoading(false);
      }
    }
    loadPlan();
    return () => {
      isMounted = false;
    };
  }, []);

  const plan = planId ? PLANS[planId] : null;

  return (
    <div className="max-w-3xl mx-auto space-y-8 pb-12">
      <div>
        <h1 className="text-3xl font-bold font-poppins text-deep-teal dark:text-white">Plan &amp; Billing</h1>
        <p className="text-text-dark/60 dark:text-light-mint/70 mt-1">
          Your current plan and what it includes.
        </p>
      </div>

      <div className="bg-white dark:bg-dark-surface rounded-card-lg border border-primary-teal/10 shadow-sm p-6 sm:p-8 space-y-6">
        {loading && <p className="text-sm text-text-dark/60 dark:text-light-mint/70">Loading your plan…</p>}

        {!loading && loadFailed && (
          <p className="text-sm text-rose-600 dark:text-rose-400">
            We could not load your plan right now. Please refresh the page or contact support.
          </p>
        )}

        {plan && planId && (
          <>
            <div className="flex items-center justify-between gap-4 flex-wrap">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-text-dark/50 dark:text-light-mint/50">
                  Current plan
                </span>
                <div className="flex items-baseline gap-2 mt-1">
                  <span className="text-3xl font-extrabold font-poppins text-deep-teal dark:text-white">
                    {plan.name.en}
                  </span>
                  <Badge color={BADGE_COLOR[planId]}>
                    {formatPlanPrice(planId)} · {planPricePeriod(planId)}
                  </Badge>
                </div>
              </div>
            </div>

            <ul className="space-y-2 border-t border-gray-100 dark:border-white/10 pt-5 text-sm text-text-dark/80 dark:text-light-mint/80">
              <li>✓ {describeSessionQuota(planId)}</li>
              {FEATURE_ROWS.map(([f, label]) => (
                <li key={f}>
                  {planHasFeature(planId, f) ? '✓' : '✗'} {label}
                </li>
              ))}
            </ul>

            <div className="text-xs text-text-dark/60 dark:text-light-mint/60 leading-relaxed space-y-0.5">
              <p>{MESSAGES.sessionDefinition.en}</p>
              <p dir="rtl" lang="ar">
                {MESSAGES.sessionDefinition.ar}
              </p>
            </div>

            <div className="rounded-card border border-gray-200 dark:border-white/10 p-4 space-y-4">
              <h2 className="text-sm font-bold font-poppins text-deep-teal dark:text-white">Usage</h2>
              {usageData?.mode && usageData.mode !== 'off' && usageData.usage ? (
                <>
                  <UsageMeter
                    label="Sessions"
                    m={usageData.usage.ai}
                    hint={usageData.usage.ai.period === 'lifetime' ? 'one-time trial, never resets' : undefined}
                  />
                  {usageData.mode === 'shadow' && (
                    <p className="text-xs text-text-dark/60 dark:text-light-mint/60">
                      Usage is being tracked. Limits are not enforced yet.
                    </p>
                  )}
                  {usageData.events.length > 0 && (
                    <div className="text-xs text-text-dark/70 dark:text-light-mint/70 space-y-1">
                      <p className="font-semibold">Recent limit events</p>
                      <ul className="space-y-0.5">
                        {usageData.events.map((e, i) => (
                          <li key={i}>
                            {new Date(e.created_at).toISOString().slice(0, 16).replace('T', ' ')} UTC:{' '}
                            {e.event === 'blocked'
                              ? 'a student could not start (limit reached)'
                              : e.event === 'would_block'
                                ? 'limit reached (not blocked yet)'
                                : 'usage check failed'}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              ) : (
                <p className="text-xs text-text-dark/70 dark:text-light-mint/70">
                  {usageData ? 'Usage is not available right now.' : 'Loading usage…'}
                </p>
              )}
            </div>

            <p className="text-xs text-text-dark/60 dark:text-light-mint/60">
              Invoices and online payment are not available yet. Plan changes are handled manually by our team.
            </p>

            <div className="pt-1">
              <Link
                href={UPGRADE_HREF}
                className="inline-flex items-center justify-center px-6 py-3 rounded-card bg-primary-teal text-white font-semibold text-sm shadow-sm hover:bg-primary-teal/90 transition-all"
              >
                Contact us to upgrade
              </Link>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
