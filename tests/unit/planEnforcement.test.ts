/**
 * lib/planEnforcement.ts + lib/planUsage.ts (pure logic, injected deps).
 * The fake consume_session below mirrors the SQL semantics only to drive the helper; the real
 * function is covered by proposals/tests/sql_functions_test.mjs (and concurrency_test.mjs).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type * as EnfModule from '../../lib/planEnforcement';
import type * as UsageModule from '../../lib/planUsage';
import type * as PlansModule from '../../lib/plans';

const enf: typeof EnfModule = await import(new URL('../../lib/planEnforcement.ts', import.meta.url).href);
const usage: typeof UsageModule = await import(new URL('../../lib/planUsage.ts', import.meta.url).href);
const plans: typeof PlansModule = await import(new URL('../../lib/plans.ts', import.meta.url).href);

const T = 't-1';
const EXAM = { id: 'e-1', exam_type: 'audio' as string | null };
type Deps = EnfModule.EnforcementDeps;

function makeDeps(
  mode: EnfModule.EnforcementMode,
  behaviour: (args: Record<string, unknown>) => { data: unknown; error: EnfModule.RpcError | null },
  freeQuotaMode: PlansModule.FreeQuotaMode = 'monthly'
) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const events: EnfModule.EnforcementEvent[] = [];
  const warnings: string[] = [];
  const deps: Deps = {
    mode,
    freeQuotaMode,
    warnSchemaMissing: (d) => warnings.push(d),
    rpc: async (fn, args) => {
      calls.push({ fn, args });
      return behaviour(args);
    },
    logEvent: async (e) => {
      events.push(e);
    },
  };
  return { deps, calls, events, warnings };
}
const ok = () => ({ data: { status: 'ok' }, error: null });
const limit = (recorded: boolean) => () => ({ data: { status: 'limit_reached', used: 15, limit: 15, recorded }, error: null });
const admit = (deps: Deps, teacher: { plan: string | null; status: string | null } | null, exam = EXAM) =>
  enf.admitNewSession(deps, { teacher: teacher && { id: T, ...teacher }, exam, sessionId: 's-1', studentName: 'Ali', studentCode: 'C1' });

test('mode: unset / unknown = ENFORCE (safe default); only explicit off / shadow relax it', () => {
  assert.equal(enf.getEnforcementMode(undefined), 'enforce');
  assert.equal(enf.getEnforcementMode(''), 'enforce');
  assert.equal(enf.getEnforcementMode('on'), 'enforce');
  assert.equal(enf.getEnforcementMode('ENFORCE'), 'enforce');
  assert.equal(enf.getEnforcementMode(' shadow '), 'shadow');
  assert.equal(enf.getEnforcementMode('OFF'), 'off');
});

test('classifyExam: media = ai, mcq = mcq, essay = none, missing = audio', () => {
  for (const t of ['audio', 'video', 'audio_video', null, undefined, '']) assert.equal(enf.classifyExam(t), 'ai', String(t));
  assert.equal(enf.classifyExam('mcq'), 'mcq');
  assert.equal(enf.classifyExam('essay'), 'none');
});

test('plan definitions: quotas, EGP prices and features as specified', () => {
  const p = plans.PLANS;
  assert.deepEqual(
    plans.TEACHER_PLAN_IDS.map((id) => [id, p[id].priceMonthlyEgp, p[id].sessionQuota]),
    [['free', 0, 15], ['starter', 1000, 120], ['pro', 2700, 350], ['business', 8000, 1000]]
  );
  assert.equal(p.enterprise.sessionQuota, null);
  assert.equal(p.enterprise.priceMonthlyEgp, null);
  assert.deepEqual(plans.TEACHER_PLAN_IDS.map((id) => p[id].features.webPdfImport), [false, true, true, true]);
  assert.deepEqual(plans.TEACHER_PLAN_IDS.map((id) => p[id].features.classInsights), [false, false, true, true]);
  assert.deepEqual(plans.TEACHER_PLAN_IDS.map((id) => p[id].features.telegramBot), [false, false, true, true]);
  assert.equal(plans.getFreeQuotaMode(undefined), 'monthly');
  assert.equal(plans.getFreeQuotaMode('LIFETIME'), 'lifetime');
  assert.equal(plans.getFreeQuotaMode('weekly'), 'monthly');
  assert.equal(plans.normalizePlan('basic'), 'starter', 'old id still read');
  assert.equal(plans.normalizePlan(' Business '), 'business');
});

test('limits come from lib/plans.ts; Free follows the free quota mode, paid plans are always monthly', () => {
  assert.deepEqual(enf.limitFor('free', 'monthly'), { limit: 15, period: 'month' });
  assert.deepEqual(enf.limitFor('free', 'lifetime'), { limit: 15, period: 'lifetime' });
  for (const id of ['starter', 'pro', 'business'] as const) {
    assert.deepEqual(enf.limitFor(id, 'lifetime'), { limit: plans.PLANS[id].sessionQuota, period: 'month' });
  }
  assert.equal(enf.limitFor('enterprise').limit, null);
});

test('off: suspended is still refused, everyone else passes with ZERO usage-db calls', async () => {
  const a = makeDeps('off', ok);
  assert.deepEqual(await admit(a.deps, { plan: 'free', status: 'suspended' }), { allow: false, code: 'teacher_suspended', httpStatus: 403 });
  const r = await admit(a.deps, { plan: 'free', status: 'active' });
  assert.equal(r.allow, true);
  assert.equal(a.calls.length, 0);
  assert.equal(a.events.length, 0);
});

test('suspended is refused in every mode, before any usage call', async () => {
  for (const mode of ['off', 'shadow', 'enforce'] as const) {
    const a = makeDeps(mode, ok);
    const r = await admit(a.deps, { plan: 'pro', status: 'suspended' });
    assert.equal(r.allow, false);
    assert.equal(a.calls.length, 0);
  }
});

test('missing teacher is refused', async () => {
  const r = await admit(makeDeps('enforce', ok).deps, null);
  assert.equal(r.allow, false);
});

test('passes each plan quota, period and the Cairo time zone to the DB function', async () => {
  const cases: [string, string, PlansModule.FreeQuotaMode, number, string][] = [
    ['free', 'audio', 'monthly', 15, 'month'],
    ['free', 'video', 'lifetime', 15, 'lifetime'],
    ['starter', 'video', 'monthly', 120, 'month'],
    ['pro', 'audio_video', 'monthly', 350, 'month'],
    ['business', 'audio', 'lifetime', 1000, 'month'],
  ];
  for (const [plan, type, freeMode, expected, period] of cases) {
    const a = makeDeps('enforce', ok, freeMode);
    const r = await admit(a.deps, { plan, status: 'active' }, { id: 'e-1', exam_type: type });
    assert.equal(r.allow, true, `${plan}/${type}`);
    assert.equal(a.calls.length, 1);
    assert.equal(a.calls[0].args.p_limit, expected);
    assert.equal(a.calls[0].args.p_period, period, `${plan}/${freeMode}`);
    assert.equal(a.calls[0].args.p_enforce, true);
    assert.equal(a.calls[0].args.p_kind, 'ai');
    assert.equal(a.calls[0].args.p_time_zone, 'Africa/Cairo');
    assert.match(String(a.calls[0].args.p_attempt_key), /^[0-9a-f]{64}$/, 'student name is hashed, never sent in clear');
  }
});

test('not counted: MCQ and essay on every plan, and institution (enterprise) accounts (no usage call at all)', async () => {
  for (const [plan, type] of [['free', 'mcq'], ['pro', 'mcq'], ['free', 'essay'], ['enterprise', 'audio'], ['enterprise', 'video'], ['enterprise', 'mcq']]) {
    for (const mode of ['enforce', 'shadow'] as const) {
      const a = makeDeps(mode, limit(false));
      const r = await admit(a.deps, { plan, status: 'active' }, { id: 'e-1', exam_type: type });
      assert.equal(r.allow, true, `${plan}/${type}/${mode}`);
      assert.equal(a.calls.length, 0, `${plan}/${type}/${mode}`);
    }
  }
});

test('unknown plan value is treated as free (never grants more)', async () => {
  const a = makeDeps('enforce', ok);
  await admit(a.deps, { plan: 'platinum', status: 'active' });
  assert.equal(a.calls[0].args.p_limit, 15);
});

test('enforce: quota reached -> denied 403 + "blocked" event', async () => {
  const a = makeDeps('enforce', limit(false));
  const r = await admit(a.deps, { plan: 'free', status: 'active' });
  assert.deepEqual(r, { allow: false, code: 'limit_reached', httpStatus: 403 });
  assert.equal(a.events.length, 1);
  assert.equal(a.events[0].event, 'blocked');
  assert.equal(a.events[0].reason, 'ai_session_limit');
  assert.equal(a.events[0].plan, 'free');
  assert.equal(a.events[0].teacherId, T);
});

test('shadow: quota reached -> allowed, "would_block" event, consumed flag follows the DB', async () => {
  const a = makeDeps('shadow', limit(true));
  const r = await admit(a.deps, { plan: 'starter', status: 'active' });
  assert.equal(r.allow, true);
  assert.equal(r.allow && r.wouldBlock, true);
  assert.equal(r.allow && r.consumed, true);
  assert.equal(a.calls[0].args.p_enforce, false);
  assert.deepEqual([a.events[0].event, a.events[0].mode], ['would_block', 'shadow']);
});

test('failure policy: DB error -> enforce fail-closed (503), shadow fail-open; both log usage_error', async () => {
  const boom = () => ({ data: null, error: { message: 'connection refused', code: '08006' } });
  const e = makeDeps('enforce', boom);
  assert.deepEqual(await admit(e.deps, { plan: 'pro', status: 'active' }), { allow: false, code: 'usage_unavailable', httpStatus: 503 });
  assert.equal(e.events[0].event, 'usage_error');
  const s = makeDeps('shadow', boom);
  const r = await admit(s.deps, { plan: 'pro', status: 'active' });
  assert.equal(r.allow, true);
  assert.equal(s.events[0].event, 'usage_error');
  // a thrown rpc is treated the same
  const t = makeDeps('enforce', () => { throw new Error('network'); });
  assert.equal((await admit(t.deps, { plan: 'pro', status: 'active' })).allow, false);
  // an unexpected answer too
  const u = makeDeps('enforce', () => ({ data: { status: 'weird' }, error: null }));
  assert.equal((await admit(u.deps, { plan: 'pro', status: 'active' })).allow, false);
});

test('rollout window: usage schema not installed -> allowed, nothing counted, loud warning, no event', async () => {
  const missing = [
    { message: 'Could not find the function public.consume_session(...) in the schema cache', code: 'PGRST202' },
    { message: 'function public.consume_session(uuid) does not exist', code: '42883' },
    { message: 'relation "public.teacher_session_usage" does not exist', code: '42P01' },
  ];
  for (const err of missing) {
    const a = makeDeps('enforce', () => ({ data: null, error: err }));
    const r = await admit(a.deps, { plan: 'free', status: 'active' });
    assert.equal(r.allow, true, err.code);
    assert.equal(r.allow && r.usageSchemaMissing, true);
    assert.equal(r.allow && r.consumed, false);
    assert.equal(a.events.length, 0);
    assert.equal(a.warnings.length, 1);
    assert.match(a.warnings[0], /usage schema missing/);
  }
  assert.equal(enf.isUsageSchemaMissing({ message: 'permission denied for function consume_session', code: '42501' }), false);
  assert.equal(enf.isUsageSchemaMissing({ message: 'timeout' }), false);
});

test('duplicate (double click) -> denied 409 without an event', async () => {
  const a = makeDeps('enforce', () => ({ data: { status: 'duplicate' }, error: null }));
  assert.deepEqual(await admit(a.deps, { plan: 'starter', status: 'active' }), { allow: false, code: 'duplicate', httpStatus: 409 });
  assert.equal(a.events.length, 0);
});

test('attemptKey: stable, case/space-insensitive on the name, differs per exam', () => {
  assert.equal(enf.attemptKey('e', ' Ali ', 'c'), enf.attemptKey('e', 'ali', 'c'));
  assert.notEqual(enf.attemptKey('e', 'ali', 'c'), enf.attemptKey('e2', 'ali', 'c'));
});

test('releaseSession calls the function and never throws', async () => {
  const a = makeDeps('enforce', ok);
  await enf.releaseSession(a.deps, 's-9');
  assert.deepEqual(a.calls[0], { fn: 'release_session', args: { p_session_id: 's-9' } });
  await enf.releaseSession({ rpc: async () => { throw new Error('x'); } }, 's-9');
});

test('quotaMonthStart: 00:00 Africa/Cairo on the 1st (UTC+2 in winter, UTC+3 in summer time)', () => {
  // Winter (EET, UTC+2): Cairo midnight Dec 1 = Nov 30 22:00 UTC.
  assert.equal(enf.quotaMonthStart(new Date('2026-12-17T10:00:00Z')).toISOString(), '2026-11-30T22:00:00.000Z');
  // 23:30 UTC on Dec 31 is already Jan 1 in Cairo -> January quota.
  assert.equal(enf.quotaMonthStart(new Date('2026-12-31T23:30:00Z')).toISOString(), '2026-12-31T22:00:00.000Z');
  // 21:59 UTC on Nov 30 is still November in Cairo.
  assert.equal(enf.quotaMonthStart(new Date('2026-11-30T21:59:00Z')).toISOString(), '2026-10-31T22:00:00.000Z');
  // Summer time (EEST, UTC+3): Cairo midnight Jul 1 = Jun 30 21:00 UTC.
  assert.equal(enf.quotaMonthStart(new Date('2027-07-15T12:00:00Z')).toISOString(), '2027-06-30T21:00:00.000Z');
  // Next month's start (the reset shown to teachers).
  assert.equal(enf.quotaMonthStart(new Date('2026-12-17T10:00:00Z'), 'Africa/Cairo', 1).toISOString(), '2026-12-31T22:00:00.000Z');
});

// ---- usage aggregation -------------------------------------------------------------------------
const NOW = new Date('2026-12-10T10:00:00Z');
const row = (n: number | string, scope: 'month' | 'all', source = 'plan'): UsageModule.UsageRow => ({ kind: 'ai', source, scope, n });

test('usage: Free monthly counts only this month and resets at Cairo midnight on the 1st', () => {
  const u = usage.buildUsage('free', [row('12', 'month'), row(40, 'all')], NOW, 'monthly');
  assert.equal(u.ai.limit, 15);
  assert.equal(u.ai.used, 12);
  assert.equal(u.ai.remaining, 3);
  assert.equal(u.ai.period, 'month');
  assert.equal(u.ai.resetsAt, '2026-12-31T22:00:00.000Z');
  assert.equal(u.ai.level, 'warn');
});

test('usage: Free lifetime counts ALL sessions ever (switching modes never resets the count) and never resets', () => {
  const u = usage.buildUsage('free', [row(2, 'month'), row(15, 'all')], NOW, 'lifetime');
  assert.equal(u.ai.used, 15);
  assert.equal(u.ai.remaining, 0);
  assert.equal(u.ai.resetsAt, null);
  assert.equal(u.ai.level, 'limit');
});

test('usage: warn from 80%; just under / at / over the quota for every plan', () => {
  for (const id of ['free', 'starter', 'pro', 'business'] as const) {
    const cap = plans.PLANS[id].sessionQuota as number;
    const at = (n: number) => usage.buildUsage(id, [row(n, 'month')], NOW, 'monthly').ai;
    assert.equal(at(Math.ceil(cap * 0.8) - 1).level, 'ok', `${id} under 80%`);
    assert.equal(at(Math.ceil(cap * 0.8)).level, 'warn', `${id} at 80%`);
    assert.equal(at(cap - 1).level, 'warn', `${id} just under`);
    assert.equal(at(cap - 1).remaining, 1);
    assert.equal(at(cap).level, 'limit', `${id} at`);
    assert.equal(at(cap).remaining, 0);
    assert.equal(at(cap + 3).level, 'limit', `${id} over (shadow overage)`);
    assert.equal(at(cap + 3).remaining, 0);
  }
});

test('usage: bonus raises the cap and is counted once used (admin grants)', () => {
  const grant = { kind: 'grant', source: 'bonus', scope: 'all', n: 50 };
  const base = usage.buildUsage('starter', [row(120, 'month'), grant], NOW, 'monthly').ai;
  assert.equal(base.level, 'ok');
  assert.equal(base.remaining, 50);
  const used = usage.buildUsage('starter', [row(120, 'month'), grant, { kind: 'ai', source: 'bonus', scope: 'all', n: 20 }], NOW, 'monthly').ai;
  assert.equal(used.remaining, 30);
  assert.equal(used.bonusUsed, 20);
});

test('usage: institution has no quota and never warns; no rows = zero', () => {
  const e = usage.buildUsage('enterprise', [row(5000, 'month')], NOW);
  assert.equal(e.ai.limit, null);
  assert.equal(e.ai.remaining, null);
  assert.equal(e.ai.level, 'ok');
  const z = usage.buildUsage('pro', [], NOW);
  assert.equal(z.ai.used, 0);
  assert.equal(z.ai.remaining, 350);
});

test('session caps and PDF limits are the agreed values', () => {
  assert.equal(plans.SESSION_CAPS.maxQuestionsPerAiExam, 10);
  assert.equal(plans.SESSION_CAPS.maxAnswerSeconds, 90);
  assert.equal(plans.SESSION_CAPS.maxTranscribeAudioBytes, 2 * 1024 * 1024);
  assert.equal(plans.SESSION_CAPS.gradingMaxOutputTokens, 2048);
  assert.equal(plans.SESSION_CAPS.maxLegacyRecordingBytes, 20 * 1024 * 1024);
  assert.deepEqual(plans.PDF_IMPORT_LIMITS, { maxBytes: 10 * 1024 * 1024, maxPages: 30, maxPerDayPerTeacher: 5 });
  assert.equal(plans.AI_COST_PER_SESSION_ESTIMATE_USD, 0.05);
});

test('pricing copy: session definition in EN + AR; features listed are only real gated ones', () => {
  assert.equal(plans.MESSAGES.sessionDefinition.en, 'A session = one student taking one exam. Retaking an exam counts as a new session.');
  assert.match(plans.MESSAGES.sessionDefinition.ar, /إعادة الامتحان/);
  assert.deepEqual(plans.planFeatureList('free', 'en', 'monthly'), ['15 sessions per month']);
  assert.deepEqual(plans.planFeatureList('free', 'en', 'lifetime'), ['15 sessions (one-time trial)']);
  assert.equal(plans.planFeatureList('starter', 'en').length, 2);
  assert.equal(plans.planFeatureList('pro', 'en').length, 4);
  for (const id of plans.TEACHER_PLAN_IDS) {
    assert.doesNotMatch(plans.planFeatureList(id, 'en').join(' '), /extra|\$|per AI session/i, id);
  }
});
