// Concurrency proof for consume_session. Needs a REAL Postgres (scratch/branch DB, never production):
//   npm i --no-save pg
//   DATABASE_URL=postgres://... node proposals/tests/concurrency_test.mjs
// It creates temporary rows with a random teacher id and removes them afterwards.
// Applies nothing: proposals 002 + 003 must already exist in that scratch database.
import pg from 'pg';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('Set DATABASE_URL to a SCRATCH database');
const N = Number(process.env.N || 200), LIMIT = Number(process.env.LIMIT || 15);
const pool = new pg.Pool({ connectionString: url, max: 50 });
const teacher = randomUUID();
await pool.query(`insert into public.teachers (id, name, email, subdomain, plan, status) values ($1,'conc test',$2,$3,'free','active')`,
  [teacher, `${teacher}@example.invalid`, `conc-${teacher.slice(0, 8)}`]);
try {
  const results = await Promise.all(Array.from({ length: N }, () =>
    pool.query(`select public.consume_session($1,$2,'ai',$3,'month',null,null,true,'Africa/Cairo') r`, [teacher, randomUUID(), LIMIT]).then((x) => x.rows[0].r.status)));
  const ok = results.filter((s) => s === 'ok').length;
  const counted = (await pool.query(`select count(*)::int c from public.teacher_session_usage where teacher_id=$1`, [teacher])).rows[0].c;
  assert.equal(ok, LIMIT); assert.equal(counted, LIMIT);
  // Same session id fired 50x in parallel is counted once.
  const sid = randomUUID(); await pool.query(`delete from public.teacher_session_usage where teacher_id=$1`, [teacher]);
  await Promise.all(Array.from({ length: 50 }, () => pool.query(`select public.consume_session($1,$2,'ai',$3,'month')`, [teacher, sid, LIMIT])));
  assert.equal((await pool.query(`select count(*)::int c from public.teacher_session_usage where session_id=$1`, [sid])).rows[0].c, 1);
  console.log(`concurrency OK: ${N} parallel joins -> ${ok} ok (limit ${LIMIT}); duplicate session counted once`);
} finally {
  await pool.query(`delete from public.teachers where id=$1`, [teacher]); await pool.end();
}
