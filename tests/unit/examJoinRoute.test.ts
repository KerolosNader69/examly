/**
 * POST /api/exam/join (plan enforcement + suspended teachers) and GET /api/teacher/recording-url
 * (teacher-gated) against the in-memory live-schema DB. Run with: npm run test:unit
 */
import '../lib/routeHooks.ts';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type * as FakeDbModule from '../lib/fakeSupabaseAdmin';
import type * as ConsentModule from '../../lib/consent';
import type * as SessionModule from '../../lib/examSession';

const fake: typeof FakeDbModule = await import(new URL('../lib/fakeSupabaseAdmin.ts', import.meta.url).href);
const { CONSENT_VERSION }: typeof ConsentModule = await import(new URL('../../lib/consent.ts', import.meta.url).href);
const es: typeof SessionModule = await import(new URL('../../lib/examSession.ts', import.meta.url).href);
const joinRoute = await import(new URL('../../app/api/exam/join/route.ts', import.meta.url).href);
const recRoute = await import(new URL('../../app/api/teacher/recording-url/route.ts', import.meta.url).href);

const TEACHER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const EXAM = '063c6d5f-0dce-4965-9873-ab6c5306bd9a';
const MODEL = '11111111-1111-4111-8111-111111111111';
const Q1 = '33333333-3333-4333-8333-333333333331';
let ipCounter = 0;

function seed(opts: { plan?: string; status?: string; examType?: string; questions?: number; timeLimit?: number; language?: string } = {}) {
  const type = opts.examType ?? 'audio';
  const n = opts.questions ?? 1;
  fake.resetFakeDb({
    teachers: [{ id: TEACHER, name: 'T', email: 't@example.com', subdomain: 't', logo_url: null, brand_color: null, plan: opts.plan ?? 'free', status: opts.status ?? 'active', created_at: new Date().toISOString() }],
    exams: [{ id: EXAM, teacher_id: TEACHER, title: 'E', exam_type: type, subject: null, language: opts.language ?? 'en', status: 'published', start_time: null, end_time: null }],
    exam_models: [{ id: MODEL, exam_id: EXAM, label: 'A' }],
    questions: Array.from({ length: n }, (_, i) => ({
      id: i === 0 ? Q1 : `33333333-3333-4333-8333-${String(i).padStart(12, '0')}`,
      exam_model_id: MODEL,
      question_text: `Q${i + 1}?`,
      model_answer_text: type === 'mcq' ? JSON.stringify({ options: ['a', 'b'], correctOptionIndex: 0, explanation: '' }) : 'answer',
      order_index: i,
      time_limit_seconds: opts.timeLimit ?? 60,
    })),
    student_sessions: [],
    plan_enforcement_events: [],
  });
}

const join = (body: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
  joinRoute.POST(
    new Request('http://localhost/api/exam/join', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${++ipCounter % 250}`, ...headers },
      body: JSON.stringify({ examId: EXAM, studentName: 'Ali Hassan', consent: { accepted: true, version: CONSENT_VERSION }, ...body }),
    })
  );
const sessions = () => fake.fakeDb.tables.student_sessions;
const events = () => fake.fakeDb.tables.plan_enforcement_events;
const mode = (m: string | undefined) => {
  if (m === undefined) delete process.env.PLAN_ENFORCEMENT_MODE;
  else process.env.PLAN_ENFORCEMENT_MODE = m;
};
/** Fake consume_session: ok until `limit` sessions are recorded, like the SQL function. */
function mockConsume(limitReached: boolean, recorded = false) {
  fake.fakeDb.rpcHandlers.consume_session = () => ({
    data: limitReached ? { status: 'limit_reached', used: 30, limit: 30, recorded } : { status: 'ok', source: 'plan' },
    error: null,
  });
  fake.fakeDb.rpcHandlers.release_session = () => ({ data: true, error: null });
}

beforeEach(() => {
  mode(undefined);
  delete process.env.FREE_QUOTA_MODE;
  seed();
});

test('default (PLAN_ENFORCEMENT_MODE unset) is ENFORCE: the quota is checked and a reached quota blocks', async () => {
  mockConsume(true);
  const res = await join();
  assert.equal(res.status, 403);
  assert.equal(sessions().length, 0);
  assert.equal(fake.fakeDb.rpcCalls.filter((c) => c.fn === 'consume_session').length, 1);
  assert.equal(fake.fakeDb.rpcCalls[0].args.p_enforce, true);
});

test('mode off (explicit only): active teacher joins, usage DB is never called', async () => {
  mode('off');
  const res = await join();
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(sessions().length, 1);
  assert.equal(fake.fakeDb.rpcCalls.length, 0);
});

test('rollout: usage tables/functions not installed (PGRST202) -> joins still work, nothing counted, nothing logged', async () => {
  mode('enforce'); // no consume_session handler: the fake answers like PostgREST for a missing function
  const res = await join();
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(sessions().length, 1);
  assert.equal(events().length, 0);
});

test('suspended teacher: new students refused with the generic message (all modes), no session created', async () => {
  for (const m of [undefined, 'off', 'shadow', 'enforce']) {
    mode(m);
    seed({ status: 'suspended' });
    const res = await join();
    assert.equal(res.status, 403, `mode ${m}`);
    const body = await res.json();
    assert.equal(body.code, 'exam_unavailable');
    assert.match(body.error, /temporarily unavailable.*contact your teacher/i);
    assert.equal(sessions().length, 0);
  }
});

test('enforce + limit reached: 403 generic message that leaks no plan or billing detail, nothing created, event logged', async () => {
  mode('enforce');
  mockConsume(true);
  const res = await join();
  assert.equal(res.status, 403);
  const text = JSON.stringify(await res.json());
  assert.match(text, /temporarily unavailable/i);
  assert.doesNotMatch(text, /plan|limit|free|basic|pro\b|billing|upgrade|session[s]? (left|used)|\$/i);
  assert.equal(sessions().length, 0);
  assert.equal(events().length, 1);
  assert.equal(events()[0].event, 'blocked');
  assert.equal(events()[0].teacher_id, TEACHER);
  assert.equal(events()[0].plan, 'free');
  assert.ok(!('student_name' in events()[0]), 'no student data in the event');
});

test('enforce + under the limit: session created with the id that was consumed', async () => {
  mode('enforce');
  mockConsume(false);
  const res = await join();
  assert.equal(res.status, 200, await res.clone().text());
  const call = fake.fakeDb.rpcCalls.find((c) => c.fn === 'consume_session')!;
  assert.equal(call.args.p_teacher_id, TEACHER);
  assert.equal(call.args.p_session_id, sessions()[0].id);
  assert.equal(call.args.p_limit, 15);
  assert.equal(call.args.p_kind, 'ai');
  assert.equal(call.args.p_period, 'month');
  assert.equal(call.args.p_time_zone, 'Africa/Cairo');
});

test('FREE_QUOTA_MODE=lifetime: Free is counted as a one-time trial (p_period lifetime); paid plans stay monthly', async () => {
  process.env.FREE_QUOTA_MODE = 'lifetime';
  mockConsume(false);
  assert.equal((await join()).status, 200);
  assert.equal(fake.fakeDb.rpcCalls.find((c) => c.fn === 'consume_session')!.args.p_period, 'lifetime');
  seed({ plan: 'starter' });
  mockConsume(false);
  assert.equal((await join()).status, 200);
  const c = fake.fakeDb.rpcCalls.find((x) => x.fn === 'consume_session')!;
  assert.deepEqual([c.args.p_period, c.args.p_limit], ['month', 120]);
});

test('institution account (enterprise) is never counted or blocked, in every mode', async () => {
  for (const m of [undefined, 'enforce', 'shadow']) {
    mode(m);
    seed({ plan: 'enterprise' });
    mockConsume(true); // would block if it were ever asked
    const res = await join();
    assert.equal(res.status, 200, `mode ${m}`);
    assert.equal(sessions().length, 1);
    assert.equal(fake.fakeDb.rpcCalls.length, 0, 'usage DB never called');
  }
});

test('Arabic exam: the blocked student gets the Arabic message', async () => {
  seed({ language: 'ar-EG' });
  mockConsume(true);
  const body = await (await join()).json();
  assert.equal(body.code, 'exam_unavailable');
  assert.match(body.error, /غير متاح/);
});

test('shadow + limit reached: student is NOT blocked, would_block logged', async () => {
  mode('shadow');
  mockConsume(true, true);
  const res = await join();
  assert.equal(res.status, 200);
  assert.equal(sessions().length, 1);
  assert.equal(events()[0].event, 'would_block');
});

test('enforce + usage DB down: fail-closed 503 for a NEW join; shadow fail-open', async () => {
  fake.fakeDb.rpcHandlers.consume_session = () => ({ data: null, error: { message: 'down' } });
  mode('enforce');
  assert.equal((await join()).status, 503);
  assert.equal(sessions().length, 0);
  seed();
  fake.fakeDb.rpcHandlers.consume_session = () => ({ data: null, error: { message: 'down' } });
  mode('shadow');
  assert.equal((await join()).status, 200);
});

test('refresh/resume of the SAME session never consumes another session', async () => {
  mode('enforce');
  mockConsume(false);
  const first = await join();
  const { sessionId, sessionToken } = await first.json();
  assert.equal(fake.fakeDb.rpcCalls.filter((c) => c.fn === 'consume_session').length, 1);
  // Even if the limit is reached now, a student who already started can resume.
  mockConsume(true);
  const again = await join({ resume: { sessionId, token: sessionToken } });
  assert.equal(again.status, 200);
  assert.equal((await again.json()).resumed, true);
  assert.equal(fake.fakeDb.rpcCalls.filter((c) => c.fn === 'consume_session').length, 1);
  assert.equal(sessions().length, 1);
});

test('double click (DB reports duplicate) -> 409 session_in_progress, no second session', async () => {
  mode('enforce');
  fake.fakeDb.rpcHandlers.consume_session = () => ({ data: { status: 'duplicate' }, error: null });
  const res = await join();
  assert.equal(res.status, 409);
  assert.equal((await res.json()).code, 'session_in_progress');
  assert.equal(sessions().length, 0);
});

test('MCQ and essay attempts never use quota, on any plan (no usage DB call)', async () => {
  for (const [examType, plan] of [['mcq', 'free'], ['mcq', 'pro'], ['essay', 'free']]) {
    seed({ examType, plan });
    mockConsume(true);
    assert.equal((await join({ consent: undefined })).status, 200, `${examType}/${plan}`);
    assert.equal(fake.fakeDb.rpcCalls.length, 0, `${examType}/${plan}`);
  }
});

test('question cap: a recorded exam with 11 questions starts no new session (no quota used); 10 is fine; MCQ is not capped', async () => {
  seed({ questions: 11 });
  mockConsume(false);
  const res = await join();
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'exam_unavailable');
  assert.equal(sessions().length, 0);
  assert.equal(fake.fakeDb.rpcCalls.length, 0, 'refused before any quota is consumed');
  seed({ questions: 10 });
  mockConsume(false);
  assert.equal((await join()).status, 200);
  seed({ questions: 11, examType: 'mcq' });
  assert.equal((await join({ consent: undefined })).status, 200);
});

test('answer cap: a stored 120 s limit is served as 90 s', async () => {
  seed({ timeLimit: 120 });
  mockConsume(false);
  const body = await (await join()).json();
  assert.equal(body.questions[0].timeLimit, 90);
});

test('recording-url: suspended teacher is refused (teacher-gated auth); active non-owner gets 404', async () => {
  const SESSION = '22222222-2222-4222-8222-222222222222';
  const call = (token: string) =>
    recRoute.GET(new Request(`http://localhost/api/teacher/recording-url?sessionId=${SESSION}`, { headers: { authorization: `Bearer ${token}` } }));
  seed({ status: 'suspended' });
  fake.fakeDb.tables.student_sessions.push({ id: SESSION, exam_id: EXAM, student_name: 'x', student_code: 'x', status: 'completed', question_results: {}, recording_url: null });
  fake.fakeDb.users['tok-t'] = TEACHER;
  assert.equal((await call('tok-t')).status, 401);
  fake.fakeDb.tables.teachers[0].status = 'active';
  fake.fakeDb.users['tok-other'] = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  fake.fakeDb.tables.teachers.push({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', name: 'O', email: 'o@example.com', subdomain: 'o', plan: 'free', status: 'active', created_at: '' });
  assert.equal((await call('tok-other')).status, 404);
  void es;
});

test('concurrent starts: 20 students join at once against a Free quota of 15 -> exactly 15 sessions, 5 refused', async () => {
  mode('enforce');
  // Same contract as the SQL function (atomic check + record, serialised per teacher by a row lock).
  const counted = new Set<string>();
  fake.fakeDb.rpcHandlers.consume_session = (args) => {
    if (counted.size >= (args.p_limit as number)) return { data: { status: 'limit_reached', used: counted.size, recorded: false }, error: null };
    counted.add(args.p_session_id as string);
    return { data: { status: 'ok', source: 'plan' }, error: null };
  };
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => join({ studentName: `Student ${i}` })));
  const statuses = results.map((r) => r.status);
  assert.equal(statuses.filter((s) => s === 200).length, 15);
  assert.equal(statuses.filter((s) => s === 403).length, 5);
  assert.equal(sessions().length, 15);
  assert.equal(counted.size, 15);
  assert.equal(events().filter((e) => e.event === 'blocked').length, 5);
});
