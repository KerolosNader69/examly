import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { ADMIN_SESSION_COOKIE, verifyAdminSession } from '@/lib/adminSession';
import { PLAN_IDS, monthlyPriceUsdForEstimate, normalizePlan, type PlanId } from '@/lib/plans';

// TODO: Before production launch, run a cleanup script to clear all test data
// (teachers, exams, student_sessions, audit_logs).

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    // 0. Verify signed admin session cookie
    const cookieStore = await cookies();
    const session = await verifyAdminSession(cookieStore.get(ADMIN_SESSION_COOKIE)?.value);

    if (!session) {
      return NextResponse.json(
        { error: 'Unauthorized: Admin session required.' },
        { status: 401, headers: { 'Cache-Control': 'no-store, max-age=0' } }
      );
    }

    // 1. Total Teachers count
    const { count: totalTeachers, error: teachersErr } = await supabaseAdmin
      .from('teachers')
      .select('*', { count: 'exact', head: true });

    if (teachersErr) throw teachersErr;

    // 2. Active Subscriptions (status = 'active' AND plan != 'free')
    const { count: activeSubscriptions, error: activeErr } = await supabaseAdmin
      .from('teachers')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'active')
      .neq('plan', 'free');

    if (activeErr) throw activeErr;

    // 3. Count by Tier for MRR calculation & Tier breakdown chart.
    // Prices come from lib/plans.ts. MRR is an ESTIMATE from assigned plans, not actual payments.
    const { data: teacherPlans, error: plansErr } = await supabaseAdmin
      .from('teachers')
      .select('plan, status');

    if (plansErr) throw plansErr;

    const counts = Object.fromEntries(PLAN_IDS.map((id) => [id, 0])) as Record<PlanId, number>;
    let calculatedMrr = 0;

    (teacherPlans || []).forEach((t) => {
      const planKey = normalizePlan(t.plan);
      counts[planKey]++;

      // Sum estimated MRR for active paid plans (free and custom/enterprise contribute 0)
      if (t.status === 'active') {
        calculatedMrr += monthlyPriceUsdForEstimate(planKey);
      }
    });

    const total = totalTeachers || 0;
    const tierBreakdown = Object.fromEntries(
      PLAN_IDS.map((id) => [
        id,
        { count: counts[id], percentage: total > 0 ? Math.round((counts[id] / total) * 100) : 0 },
      ]),
    ) as Record<PlanId, { count: number; percentage: number }>;

    // 4. System Health simple check (lightweight query to Supabase)
    const startTime = Date.now();
    const { error: healthErr } = await supabaseAdmin.from('teachers').select('id').limit(1);
    const latency = Date.now() - startTime;
    const isDbConnected = !healthErr;

    // 5. Recent Activity Feed (pull most recent 10 rows from audit_logs)
    const { data: auditLogs, error: auditErr } = await supabaseAdmin
      .from('audit_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(10);

    if (auditErr) throw auditErr;

    return NextResponse.json(
      {
        totalTeachers: total,
        activeSubscriptions: activeSubscriptions || 0,
        mrr: calculatedMrr,
        mrrIsEstimated: true,
        mrrLabel: 'Estimated from assigned plans, not actual payments',
        systemHealth: {
          status: isDbConnected ? '100%' : 'Degraded',
          isOperational: isDbConnected,
          latencyMs: latency,
        },
        tierBreakdown,
        recentActivities: auditLogs || [],
      },
      {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
          Pragma: 'no-cache',
          Expires: '0',
        },
      }
    );
  } catch (error: any) {
    console.error('Error fetching admin overview:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to fetch admin overview metrics' },
      { status: 500 }
    );
  }
}
