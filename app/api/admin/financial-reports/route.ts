import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { ADMIN_SESSION_COOKIE, verifyAdminSession } from '@/lib/adminSession';
import {
  AI_COST_PER_SESSION_ESTIMATE_USD,
  PLAN_IDS,
  monthlyPriceEgpForEstimate,
  monthlyPriceUsdForEstimate,
  normalizePlan,
  type PlanId,
} from '@/lib/plans';

// Plan prices (EGP, with their approximate USD value) and the per-session AI cost estimate (USD)
// come from lib/plans.ts. Everything here is an ESTIMATE from assigned plans, not actual payments.
// USD figures use each plan's approximate USD price so revenue and AI cost share one currency.

export const dynamic = 'force-dynamic';

async function getAdminSession() {
  const cookieStore = await cookies();
  return verifyAdminSession(cookieStore.get(ADMIN_SESSION_COOKIE)?.value);
}

export async function GET() {
  try {
    const session = await getAdminSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // 1. Query real subscriber counts grouped by plan from teachers table
    const { data: teachers, error: teachersErr } = await supabaseAdmin
      .from('teachers')
      .select('plan, status');

    if (teachersErr) throw teachersErr;

    const counts = Object.fromEntries(PLAN_IDS.map((id) => [id, 0])) as Record<PlanId, number>;
    let activePaidCount = 0;
    let estimatedMrr = 0;
    let estimatedMrrEgp = 0;

    (teachers || []).forEach((t) => {
      const planKey = normalizePlan(t.plan);
      counts[planKey]++;

      const price = monthlyPriceUsdForEstimate(planKey);
      if (t.status === 'active' && price > 0) {
        activePaidCount++;
        estimatedMrr += price;
        estimatedMrrEgp += monthlyPriceEgpForEstimate(planKey);
      }
    });

    const totalTeachers = (teachers || []).length;
    const tierBreakdown = Object.fromEntries(
      PLAN_IDS.map((id) => [
        id,
        {
          count: counts[id],
          percentage: totalTeachers > 0 ? Math.round((counts[id] / totalTeachers) * 100) : 0,
          monthlyRevenue: counts[id] * monthlyPriceUsdForEstimate(id),
          monthlyRevenueEgp: counts[id] * monthlyPriceEgpForEstimate(id),
        },
      ]),
    ) as Record<PlanId, { count: number; percentage: number; monthlyRevenue: number; monthlyRevenueEgp: number }>;

    // 2. Query completed student_sessions to estimate AI operating cost
    // (planning estimate per session: AI_COST_PER_SESSION_ESTIMATE_USD in lib/plans.ts).
    // Counts every completed session, MCQ and essay included, so it is an upper bound.
    const { count: completedSessionsCount, error: sessionErr } = await supabaseAdmin
      .from('student_sessions')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'completed');

    if (sessionErr) throw sessionErr;

    const totalCompleted = completedSessionsCount || 0;
    const estimatedAiCost = Math.round(totalCompleted * AI_COST_PER_SESSION_ESTIMATE_USD * 100) / 100;
    const netProfit = Math.round((estimatedMrr - estimatedAiCost) * 100) / 100;
    const profitMarginPct = estimatedMrr > 0 ? Math.round((netProfit / estimatedMrr) * 100) : 0;
    const arpu = totalTeachers > 0 ? Math.round((estimatedMrr / totalTeachers) * 100) / 100 : 0;

    return NextResponse.json(
      {
        totalTeachers,
        activePaidCount,
        mrr: estimatedMrr,
        mrrEgp: estimatedMrrEgp,
        mrrLabel: 'Estimated from assigned plans, not actual payments (USD = approximate plan price)',
        arr: estimatedMrr * 12,
        arpu,
        aiOperatingCost: {
          totalCompletedSessions: totalCompleted,
          costPerSession: AI_COST_PER_SESSION_ESTIMATE_USD,
          estimatedTotalCost: estimatedAiCost,
          label: `ESTIMATE: ~$${AI_COST_PER_SESSION_ESTIMATE_USD} per session (typical Deepgram + Gemini cost), not exact billing. Counts all completed sessions, so it is an upper bound.`,
        },
        netMetrics: {
          netMonthlyProfit: netProfit,
          profitMarginPct,
        },
        tierBreakdown,
      },
      {
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      }
    );
  } catch (error: any) {
    console.error('Error calculating financial metrics:', error);
    return NextResponse.json({ error: error.message || 'Failed to fetch financial metrics' }, { status: 500 });
  }
}
