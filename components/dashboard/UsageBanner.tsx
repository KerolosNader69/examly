'use client';

import React from 'react';
import Link from 'next/link';
import { authedFetch } from '@/lib/authedFetch';
import type { TeacherUsage } from '@/lib/planUsage';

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

/** 80% / 100% warning. Hidden when tracking is off, usage is unavailable, or everything is fine. */
export default function UsageBanner() {
  const data = useTeacherUsage();
  const usage = data?.usage;
  if (!data || data.mode === 'off' || !usage) return null;

  const meters = [
    { label: 'AI oral sessions', m: usage.ai },
    ...(usage.mcq ? [{ label: 'MCQ students', m: usage.mcq }] : []),
  ].filter((x) => x.m.level !== 'ok');
  if (meters.length === 0) return null;

  const atLimit = meters.some((x) => x.m.level === 'limit');
  return (
    <div
      role="status"
      className={`mb-6 rounded-card-lg border p-4 text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
        atLimit
          ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
      }`}
    >
      <div>
        <p className="font-semibold">
          {atLimit ? 'You have reached your plan limit' : 'You are close to your plan limit'}
        </p>
        <ul className="text-xs mt-1 space-y-0.5">
          {meters.map(({ label, m }) => (
            <li key={label}>
              {label}: {m.used}
              {m.limit !== null ? ` / ${m.limit + m.bonusGranted}` : ''}
            </li>
          ))}
        </ul>
        {atLimit && data.mode === 'enforce' && (
          <p className="text-xs mt-1">New student attempts are paused until you upgrade or add extra sessions.</p>
        )}
      </div>
      <Link
        href="/contact?subject=sales"
        className="px-4 py-2 rounded-card bg-primary-teal text-white text-xs font-semibold text-center whitespace-nowrap"
      >
        Contact us to upgrade / buy extra sessions
      </Link>
    </div>
  );
}
