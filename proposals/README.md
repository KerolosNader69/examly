# SQL proposals (NOT applied)

Nothing here has been run against any database. Apply by hand in the Supabase SQL editor, in this order.

| # | File | What | Required? |
|---|------|------|-----------|
| 1 | `001_teachers_plan_status_checks.sql` | CHECK constraints for `teachers.plan` / `teachers.status` (check existing rows first) | recommended |
| 2 | `002_plan_usage_tables.sql` | ledger `teacher_session_usage`, `teacher_bonus_sessions`, `plan_enforcement_events` (service-role only) | yes, for shadow/enforce |
| 3 | `003_plan_usage_functions.sql` | `consume_session`, `release_session`, `grant_bonus_sessions`, `usage_counts` (service_role only) | yes, for shadow/enforce |
| 4 | `004_OPTIONAL_grandfathering_backfill.sql` | count past sessions (only if you reject the default) | optional |

002 and 003 are idempotent and purely additive; the deployed code ignores them while
`PLAN_ENFORCEMENT_MODE` is `off` (the default), so they can be applied before or after deploying.
`001` is not duplicated in 002/003.

## Rollout
1. Apply 002, then 003. Run `tests/sql_functions_test.mjs` (embedded Postgres) and `tests/concurrency_test.mjs` on a scratch DB first.
2. Deploy with `PLAN_ENFORCEMENT_MODE=off` (default). Only the suspended-teacher fix and the recording-url fix are active.
3. Set `PLAN_ENFORCEMENT_MODE=shadow` for a few days. Usage is recorded, nobody is blocked. Review:
   `select teacher_id, plan, reason, count(*) from plan_enforcement_events where event='would_block' group by 1,2,3;`
4. Fix the cases you disagree with (grant bonus sessions, change plans), then set `enforce`.
5. Rollback at any time: set the flag back to `off`. SQL rollbacks are at the bottom of each file.

## Tests
- `tests/sql_functions_test.mjs`: limit, idempotency, double click, shadow overage, bonus, release, audit row, privileges (needs `npm i --no-save @electric-sql/pglite`).
- `tests/concurrency_test.mjs`: 200 parallel joins never exceed the limit; needs a real scratch Postgres (`DATABASE_URL`).
