# Plan quotas: SQL and deployment runbook

Nothing in this folder has been run against the production database. Apply by hand in the
Supabase SQL editor, **SQL first, then deploy the code**, in the order below.

| # | File | What | Required? |
|---|------|------|-----------|
| 1 | `002_plan_usage_tables.sql` | ledger `teacher_session_usage`, `teacher_bonus_sessions`, `plan_enforcement_events` (service-role only) | **yes** |
| 2 | `003_plan_usage_functions.sql` | `consume_session`, `release_session`, `grant_bonus_sessions`, `usage_counts` (service-role only) | **yes** |
| 3 | `001_teachers_plan_status_checks.sql` | CHECK constraints for `teachers.plan` / `teachers.status` | recommended |
| 4 | `004_OPTIONAL_grandfathering_backfill.sql` | count past sessions | optional (default: count from launch) |

002 and 003 are idempotent and purely additive. The code that is live today does not call them,
so applying them first changes nothing for users.

## Deployment order

### Step 0: pre-check (read only)
```sql
select plan, status, count(*) from public.teachers group by 1, 2 order by 1, 2;
```
Expected (2026-12-17): `free/active` 8, `pro/active` 1. Every plan must be one of
`free, starter, pro, business, enterprise` before step 3. The app reads the old id `basic` as `starter`.

### Step 1: apply `002_plan_usage_tables.sql`
Verify:
```sql
select c.relname, c.relrowsecurity
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public'
   and c.relname in ('teacher_session_usage', 'teacher_bonus_sessions', 'plan_enforcement_events');
```
Expected: 3 rows, all with `relrowsecurity = true`.

### Step 2: apply `003_plan_usage_functions.sql`
Verify:
```sql
select p.oid::regprocedure as fn,
       has_function_privilege('anon', p.oid, 'execute')          as anon,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
       has_function_privilege('service_role', p.oid, 'execute')  as service_role
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('consume_session', 'release_session', 'grant_bonus_sessions', 'usage_counts');
```
Expected: 4 rows. `consume_session` must have **9** arguments, ending in `text` (the time zone).
For every row, `anon = false`, `authenticated = false` and `service_role = true`.

Read-only smoke test (expected: 0 rows, no error):
```sql
select * from public.usage_counts(array[]::uuid[],
  date_trunc('month', now() at time zone 'Africa/Cairo') at time zone 'Africa/Cairo');
```

### Step 3 (recommended): apply `001_teachers_plan_status_checks.sql`
Verify:
```sql
select conname, convalidated from pg_constraint
 where conrelid = 'public.teachers'::regclass and conname in ('teachers_plan_check', 'teachers_status_check');
```
Expected: 2 rows, `convalidated = true`.

### Step 4: deploy the code (branch `feat/plan-quotas-launch`)
- Leave `PLAN_ENFORCEMENT_MODE` **unset**, which means `enforce`. Set it to `shadow` only if you want to
  observe usage for a few days first.
- `FREE_QUOTA_MODE`: leave unset (`monthly`), or set it to `lifetime`.

Verify, after the first students have joined a recorded exam:
```sql
select kind, source, count(*) from public.teacher_session_usage group by 1, 2;
select event, reason, count(*) from public.plan_enforcement_events group by 1, 2;
```
Search the Vercel logs for `usage schema missing`. It must not appear: if it does, step 1 or 2
did not apply to this database.

## What happens if the code is deployed before the SQL
`/api/exam/join` treats "function or table not installed" (PostgREST `PGRST202`, Postgres
`42883` / `42P01`) as a rollout window:
- the student is **admitted and not counted**
- `[plan-enforcement] usage schema missing ... quota NOT enforced` is logged on every join

So a wrong deploy order never refuses every exam. Every *other* usage-database error still
**fails closed** (503 for new joins only; students already inside an exam are never affected).
The teacher's usage meter is hidden until the SQL exists.

## Rollback
- **Code:** set `PLAN_ENFORCEMENT_MODE=off` and redeploy. Nobody is counted or blocked, and the suspended-teacher
  check stays on. Alternatively, redeploy the previous build.
- **SQL:** the rollback statements are at the bottom of each file. They drop the usage history.

## Tests
- `tests/unit/*` (`npm run test:unit`): quotas, caps, gates, the rollout window, and parallel joins through the route (fake DB).
- `tests/sql_functions_test.mjs`: the real SQL on embedded Postgres (PGlite). It needs
  `@electric-sql/pglite` (`npm i --no-save @electric-sql/pglite@0.6.1`), then run `node proposals/tests/sql_functions_test.mjs`.
- `tests/concurrency_test.mjs`: true parallel connections. It needs a **scratch** Postgres with 002 and 003 applied
  (`npm i --no-save pg`, then `DATABASE_URL=... node proposals/tests/concurrency_test.mjs`). Never run it against production.

## Recording retention: switching dry run off
The cron (`/api/cron/recording-retention`, daily at 03:00 UTC) runs in **dry-run** mode until
`RECORDING_RETENTION_DRY_RUN` is exactly `false`.

1. Make sure `CRON_SECRET` is set in Vercel (Production). Without it the job refuses to run.
2. Find the job's line in the Vercel logs: `[recording-retention] {"dryRun":true,...}`. Check that:
   - `failedSessions` is 0
   - `moreRemaining` is false, or the numbers grow as you expect over a few days
3. Compare the log with the database. The result should equal `eligibleSessions` (up to 1,000 per run):
   ```sql
   select count(*) from public.student_sessions
    where recording_deleted_at is null and consent_at is not null
      and started_at < now() - interval '90 days';
   ```
4. In Vercel → Settings → Environment Variables (Production), set `RECORDING_RETENTION_DRY_RUN` = `false`
   and redeploy. Env changes only apply to new deployments.
5. After the next run, the log shows `"dryRun":false` and `deletedSessions`. Verify:
   ```sql
   select recording_deleted_reason, count(*) from public.student_sessions
    where recording_deleted_at is not null group by 1;
   ```
6. To stop deletion: remove the variable (or set it to `true`) and redeploy. **Deleted files cannot be
   restored.**
