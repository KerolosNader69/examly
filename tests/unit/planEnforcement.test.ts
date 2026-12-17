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

function makeDeps(mode: EnfModule.EnforcementMode, behaviour: (args: Record<string, unknown>) => { data: unknown; error: { message: string } | null }) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const events: EnfModule.EnforcementEvent[] = [];
  const deps: Deps = {
    mode,
    rpc: async (fn, args) => {
      calls.push({ fn, args });
      return behaviour(args);
    },
    logEvent: async (e) => {
      events.push(e);
    },
  };
  return { deps, calls, events };
}
const ok = () => ({ data: { status: 'ok' }, error: null });
const limit = (recorded: boolean) => () => ({ data: { status: 'limit_reached', used: 30, limit: 30, recorded }, error: null });
const admit = (deps: Deps, teacher: { plan: string | null; status: string | null } | null, exam = EXAM) =>
  enf.admitNewSession(deps, { teacher: teacher && { id: T, ...teacher }, exam, sessionId: 's-1', studentName: 'Ali', studentCode: 'C1' });

test('mode: only shadow/enforce switch it on; anything else is off', () => {
  assert.equal(enf.getEnforcementMode(undefined), 'off');
  assert.equal(enf.getEnforcementMode(''), 'off');
  assert.equal(enf.getEnforcementMode('ENFORCE'), 'enforce');
  assert.equal(enf.getEnforcementMode(' shadow '), 'shadow');
  assert.equal(enf.getEnforcementMode('on'), 'off');
});

test('classifyExam: media = ai, mcq = mcq, essay = none, missing = audio', () => {
  for (const t of ['audio', 'video', 'audio_video', null, undefined, '']) assert.equal(enf.classifyExam(t), 'ai', String(t));
  assert.equal(enf.classifyExam('mcq'), 'mcq');
  assert.equal(enf.classifyExam('essay'), 'none');
});

test('limits come from lib/plans.ts', () => {
  assert.deepEqual(enf.limitFor('free', 'ai'), { limit: plans.PLANS.free.includedAiSessions, period: 'lifetime' });
  assert.deepEqual(enf.limitFor('free', 'mcq'), { limit: plans.PLANS.free.mcqStudentLimit, period: 'lifetime' });
  assert.deepEqual(enf.limitFor('basic', 'ai'), { limit: plans.PLANS.basic.includedAiSessions, period: 'month' });
  assert.deepEqual(enf.limitFor('pro', 'ai'), { limit: plans.PLANS.pro.includedAiSessions, period: 'month' });
  assert.equal(enf.limitFor('basic', 'mcq').limit, null);
  assert.equal(enf.limitFor('enterprise', 'ai').limit, null);
});

test('off: suspended is still refused (bug fix), everyone else passes with ZERO usage-db calls', async () => {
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

test('passes the plan limits from plans.ts to the DB function, per plan', async () => {
  const cases: [string, string, number | null][] = [
    ['free', 'audio', plans.PLANS.free.includedAiSessions],
    ['basic', 'video', plans.PLANS.basic.includedAiSessions],
    ['pro', 'audio_video', plans.PLANS.pro.includedAiSessions],
    ['free', 'mcq', plans.PLANS.free.mcqStudentLimit],
  ];
  for (const [plan, type, expected] of cases) {
    const a = makeDeps('enforce', ok);
    const r = await admit(a.deps, { plan, status: 'active' }, { id: 'e-1', exam_type: type });
    assert.equal(r.allow, true, `${plan}/${type}`);
    assert.equal(a.calls.length, 1);
    assert.equal(a.calls[0].args.p_limit, expected);
    assert.equal(a.calls[0].args.p_enforce, true);
    assert.equal(a.calls[0].args.p_kind, type === 'mcq' ? 'mcq' : 'ai');
    assert.equal(a.calls[0].args.p_period, plan === 'free' || type === 'mcq' ? 'lifetime' : 'month');
    assert.match(String(a.calls[0].args.p_attempt_key), /^[0-9a-f]{64}$/, 'student name is hashed, never sent in clear');
  }
});

test('not counted: paid MCQ, enterprise, essay (no usage call at all)', async () => {
  for (const [plan, type] of [['basic', 'mcq'], ['pro', 'mcq'], ['enterprise', 'audio'], ['enterprise', 'mcq'], ['free', 'essay'], ['basic', 'essay']]) {
    const a = makeDeps('enforce', ok);
    const r = await admit(a.deps, { plan, status: 'active' }, { id: 'e-1', exam_type: type });
    assert.equal(r.allow, true, `${plan}/${type}`);
    assert.equal(a.calls.length, 0, `${plan}/${type}`);
  }
});

test('unknown plan value is treated as free (never grants more)', async () => {
  const a = makeDeps('enforce', ok);
  await admit(a.deps, { plan: 'platinum', status: 'active' });
  assert.equal(a.calls[0].args.p_limit, plans.PLANS.free.includedAiSessions);
});

test('enforce: limit reached -> denied 403 + "blocked" event', async () => {
  const a = makeDeps('enforce', limit(false));
  const r = await admit(a.deps, { plan: 'free', status: 'active' });
  assert.deepEqual(r, { allow: false, code: 'limit_reached', httpStatus: 403 });
  assert.equal(a.events.length, 1);
  assert.equal(a.events[0].event, 'blocked');
  assert.equal(a.events[0].reason, 'ai_session_limit');
  assert.equal(a.events[0].plan, 'free');
  assert.equal(a.events[0].teacherId, T);
});

test('enforce: free MCQ cap reason', async () => {
  const a = makeDeps('enforce', limit(false));
  await admit(a.deps, { plan: 'free', status: 'active' }, { id: 'e-1', exam_type: 'mcq' });
  assert.equal(a.events[0].reason, 'mcq_student_limit');
});

test('shadow: limit reached -> allowed, "would_block" event, consumed flag follows the DB', async () => {
  const a = makeDeps('shadow', limit(true));
  const r = await admit(a.deps, { plan: 'basic', status: 'active' });
  assert.equal(r.allow, true);
  assert.equal(r.allow && r.wouldBlock, true);
  assert.equal(r.allow && r.consumed, true);
  assert.equal(a.calls[0].args.p_enforce, false);
  assert.deepEqual([a.events[0].event, a.events[0].mode], ['would_block', 'shadow']);
});

test('failure policy: DB error -> enforce fail-closed (503), shadow fail-open; both log usage_error', async () => {
  const boom = () => ({ data: null, error: { message: 'connection refused' } });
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
});

test('duplicate (double click) -> denied 409 without an event', async () => {
  const a = makeDeps('enforce', () => ({ data: { status: 'duplicate' }, error: null }));
  assert.deepEqual(await admit(a.deps, { plan: 'basic', status: 'active' }), { allow: false, code: 'duplicate', httpStatus: 409 });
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

test('currentMonthStartUtc is the 1st 00:00 UTC', () => {
  assert.equal(enf.currentMonthStartUtc(new Date('2026-12-31T23:59:59Z')).toISOString(), '2026-12-01T00:00:00.000Z');
  assert.equal(enf.currentMonthStartUtc(new Date('2027-01-01T00:00:00Z')).toISOString(), '2027-01-01T00:00:00.000Z');
});

// ---- usage aggregation -------------------------------------------------------------------------
const NOW = new Date('2026-12-10T10:00:00Z');
const MONTH = '2026-12-01T00:00:00.000Z';
const EPOCH = '1970-01-01T00:00:00.000Z';

test('usage: free = lifetime one-time 30 + mcq cap 100, never resets', () => {
  const u = usage.buildUsage('free', [
    { kind: 'ai', source: 'plan', period_start: EPOCH, n: '24' },
    { kind: 'mcq', source: 'plan', period_start: EPOCH, n: 100 },
  ], NOW);
  assert.equal(u.ai.limit, plans.PLANS.free.includedAiSessions);
  assert.equal(u.ai.used, 24);
  assert.equal(u.ai.remaining, 6);
  assert.equal(u.ai.resetsAt, null);
  assert.equal(u.ai.level, 'warn');
  assert.equal(u.mcq?.limit, plans.PLANS.free.mcqStudentLimit);
  assert.equal(u.mcq?.level, 'limit');
});

test('usage: monthly plans only count the current UTC month and report the next reset', () => {
  const u = usage.buildUsage('basic', [
    { kind: 'ai', source: 'plan', period_start: '2026-11-01T00:00:00.000Z', n: 90 },
    { kind: 'ai', source: 'plan', period_start: MONTH, n: 10 },
  ], NOW);
  assert.equal(u.ai.used, 10);
  assert.equal(u.ai.level, 'ok');
  assert.equal(u.ai.resetsAt, '2027-01-01T00:00:00.000Z');
  assert.equal(u.mcq, null);
});

test('usage: levels at 80% and 100%; bonus raises the cap and is counted once used', () => {
  const at = (n: number, extra: UsageModule.UsageRow[] = []) => usage.buildUsage('basic', [{ kind: 'ai', source: 'plan', period_start: MONTH, n }, ...extra], NOW).ai;
  const cap = plans.PLANS.basic.includedAiSessions as number;
  assert.equal(at(Math.floor(cap * 0.79)).level, 'ok');
  assert.equal(at(Math.ceil(cap * 0.8)).level, 'warn');
  assert.equal(at(cap).level, 'limit');
  const withBonus = at(cap, [{ kind: 'grant', source: 'bonus', period_start: null, n: 50 }]);
  assert.equal(withBonus.level, 'ok');
  assert.equal(withBonus.remaining, 50);
  const bonusUsed = at(cap, [{ kind: 'grant', source: 'bonus', period_start: null, n: 50 }, { kind: 'ai', source: 'bonus', period_start: null, n: 20 }]);
  assert.equal(bonusUsed.remaining, 30);
  assert.equal(bonusUsed.bonusUsed, 20);
});

test('usage: enterprise is unlimited and never warns; no rows = zero', () => {
  const e = usage.buildUsage('enterprise', [{ kind: 'ai', source: 'plan', period_start: MONTH, n: 5000 }], NOW);
  assert.equal(e.ai.limit, null);
  assert.equal(e.ai.remaining, null);
  assert.equal(e.ai.level, 'ok');
  const z = usage.buildUsage('pro', [], NOW);
  assert.equal(z.ai.used, 0);
  assert.equal(z.ai.remaining, plans.PLANS.pro.includedAiSessions);
});
