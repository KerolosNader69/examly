// SQL-level test of proposals/002 + 003 on an embedded Postgres (PGlite). NOT applied to any real DB.
// Run:  npm i --no-save @electric-sql/pglite   then   node proposals/tests/sql_functions_test.mjs
// Covers: limit, idempotency, double-click guard, shadow overage, bonus, release, usage_counts, grants audit.
// It is single-connection, so it does NOT prove concurrency: use concurrency_test.mjs on a scratch Postgres.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const sql = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const db = new PGlite();
await db.exec(`
  create role anon; create role authenticated; create role service_role;
  create table public.teachers (id uuid primary key, email text, plan text, status text);
  create table public.audit_logs (id uuid primary key default gen_random_uuid(), actor text not null, action text not null,
    target text, ip_address text, created_at timestamptz not null default now());
`);
await db.exec(sql('002_plan_usage_tables.sql'));
await db.exec(sql('003_plan_usage_functions.sql'));

const T = '11111111-1111-4111-8111-111111111111';
await db.query(`insert into public.teachers values ($1,'t@example.com','free','active')`, [T]);
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const consume = async (n, { kind = 'ai', limit = 3, period = 'lifetime', key = null, enforce = true } = {}) =>
  (await db.query(`select public.consume_session($1,$2,$3,$4,$5,null,$6,$7) r`, [T, uuid(n), kind, limit, period, key, enforce])).rows[0].r;

let r;
for (let i = 1; i <= 3; i++) { r = await consume(i); assert.equal(r.status, 'ok'); }
r = await consume(4); assert.equal(r.status, 'limit_reached'); assert.equal(r.recorded, false);
r = await consume(2); assert.equal(r.status, 'ok'); assert.equal(r.already_counted, true, 'same session twice -> not counted again');
let n = (await db.query(`select count(*)::int c from public.teacher_session_usage`)).rows[0].c;
assert.equal(n, 3, 'ledger has exactly the limit');

// double click guard (same attempt key within 60 s, different session ids)
await db.exec(`delete from public.teacher_session_usage`);
r = await consume(10, { key: 'k1' }); assert.equal(r.status, 'ok');
r = await consume(11, { key: 'k1' }); assert.equal(r.status, 'duplicate');
r = await consume(12, { key: 'k2' }); assert.equal(r.status, 'ok');

// release frees the slot
await db.exec(`delete from public.teacher_session_usage`);
for (let i = 20; i < 23; i++) await consume(i);
assert.equal((await consume(23)).status, 'limit_reached');
assert.equal((await db.query(`select public.release_session($1) r`, [uuid(21)])).rows[0].r, true);
assert.equal((await consume(23)).status, 'ok', 'released session no longer counts');

// shadow mode: records overage, reports limit_reached, nothing blocked
await db.exec(`delete from public.teacher_session_usage`);
for (let i = 30; i < 33; i++) await consume(i);
r = await consume(33, { enforce: false }); assert.equal(r.status, 'limit_reached'); assert.equal(r.recorded, true);
assert.equal((await db.query(`select source from public.teacher_session_usage where session_id=$1`, [uuid(33)])).rows[0].source, 'overage');

// bonus: grant writes an audit row; bonus covers AI only; used after the plan allowance
await db.exec(`delete from public.teacher_session_usage`);
for (let i = 40; i < 43; i++) await consume(i);
assert.equal((await consume(43)).status, 'limit_reached');
const g = (await db.query(`select public.grant_bonus_sessions($1,2,'compensation for outage','admin@example.com','1.2.3.4') r`, [T])).rows[0].r;
assert.equal(g.status, 'ok');
assert.equal((await db.query(`select count(*)::int c from public.audit_logs where action='bonus_sessions_granted'`)).rows[0].c, 1);
r = await consume(43); assert.equal(r.status, 'ok'); assert.equal(r.source, 'bonus');
r = await consume(44); assert.equal(r.source, 'bonus');
assert.equal((await consume(45)).status, 'limit_reached');
assert.equal((await consume(46, { kind: 'mcq', limit: 1 })).status, 'ok');
assert.equal((await consume(47, { kind: 'mcq', limit: 1 })).status, 'limit_reached', 'bonus does not cover MCQ');
await assert.rejects(db.query(`select public.grant_bonus_sessions($1,5,'x','a','ip')`, [T]), /reason/);
await assert.rejects(db.query(`select public.grant_bonus_sessions($1,0,'valid reason','a','ip')`, [T]), /range/);

// usage_counts
const rows = (await db.query(`select * from public.usage_counts(array[$1::uuid], date_trunc('month', now() at time zone 'utc') at time zone 'utc')`, [T])).rows;
const get = (k, s) => Number(rows.find((x) => x.kind === k && x.source === s)?.n ?? 0);
assert.equal(get('ai', 'plan'), 3); assert.equal(get('ai', 'bonus'), 2); assert.equal(get('grant', 'bonus'), 2); assert.equal(get('mcq', 'plan'), 1);

// monthly period: period_start is the UTC month start; a row from last month does not count
await db.exec(`delete from public.teacher_session_usage; delete from public.teacher_bonus_sessions;`);
await db.query(`insert into public.teacher_session_usage (teacher_id, session_id, kind, source, period_start)
  values ($1,$2,'ai','plan', date_trunc('month', now() at time zone 'utc') at time zone 'utc' - interval '1 month')`, [T, uuid(60)]);
for (let i = 61; i < 64; i++) assert.equal((await consume(i, { period: 'month' })).status, 'ok');
assert.equal((await consume(64, { period: 'month' })).status, 'limit_reached');

// bad input & missing teacher & privileges
await assert.rejects(db.query(`select public.consume_session($1,$2,'xx',1,'month')`, [T, uuid(70)]), /invalid kind/);
assert.equal((await db.query(`select public.consume_session($1,$2,'ai',1,'month') r`, ['22222222-2222-4222-8222-222222222222', uuid(71)])).rows[0].r.status, 'teacher_not_found');
const priv = (await db.query(`select has_function_privilege('anon','public.consume_session(uuid,uuid,text,integer,text,uuid,text,boolean)','execute') a,
  has_function_privilege('authenticated','public.consume_session(uuid,uuid,text,integer,text,uuid,text,boolean)','execute') b,
  has_function_privilege('service_role','public.consume_session(uuid,uuid,text,integer,text,uuid,text,boolean)','execute') c`)).rows[0];
assert.deepEqual(priv, { a: false, b: false, c: true });

// rerunning the files is safe (idempotent)
await db.exec(sql('002_plan_usage_tables.sql')); await db.exec(sql('003_plan_usage_functions.sql'));
console.log('SQL functions: all assertions passed');
