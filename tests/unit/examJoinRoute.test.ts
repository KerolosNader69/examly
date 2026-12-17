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

function seed(opts: { plan?: string; status?: string; examType?: string } = {}) {
  const type = opts.examType ?? 'audio';
  fake.resetFakeDb({
    teachers: [{ id: TEACHER, name: 'T', email: 't@example.com', subdomain: 't', logo_url: null, brand_color: null, plan: opts.plan ?? 'free', status: opts.status ?? 'active', created_at: new Date().toISOString() }],
    exams: [{ id: EXAM, teacher_id: TEACHER, title: 'E', exam_type: type, subject: null, language: 'en', status: 'published', start_time: null, end_time: null }],
    exam_models: [{ id: MODEL, exam_id: EXAM, label: 'A' }],
    questions: [{ id: Q1, exam_model_id: MODEL, question_text: 'Q?', model_answer_text: type === 'mcq' ? JSON.stringify({ options: ['a', 'b'], correctOptionIndex: 0, explanation: '' }) : 'answer', order_index: 0, time_limit_seconds: 60 }],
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
  seed();
});

test('mode off (default): active teacher joins, usage DB is never called', async () => {
  const res = await join();
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(sessions().length, 1);
  assert.equal(fake.fakeDb.rpcCalls.length, 0);
});

test('suspended teacher: new students refused with the generic message (all modes), no session created', async () => {
  for (const m of [undefined, 'shadow', 'enforce']) {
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
  assert.equal(call.args.p_limit, 30);
  assert.equal(call.args.p_kind, 'ai');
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

test('free MCQ is counted against the MCQ cap; paid MCQ is not counted at all', async () => {
  mode('enforce');
  seed({ examType: 'mcq', plan: 'free' });
  mockConsume(false);
  assert.equal((await join({ consent: undefined })).status, 200);
  const c = fake.fakeDb.rpcCalls.find((x) => x.fn === 'consume_session')!;
  assert.deepEqual([c.args.p_kind, c.args.p_limit], ['mcq', 100]);
  seed({ examType: 'mcq', plan: 'basic' });
  assert.equal((await join({ consent: undefined })).status, 200);
  assert.equal(fake.fakeDb.rpcCalls.length, 0);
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
