-- PROPOSAL ONLY - NOT APPLIED. Do not run without review and approval.
--
-- Adds CHECK constraints so teachers.plan / teachers.status can only hold the
-- values defined in lib/plans.ts (PLAN_IDS, TEACHER_STATUSES).
--
-- Existing rows: the live DB was observed (2026-12-17) to contain only 'free' and 'pro'
-- plan values. The old id 'basic' is no longer valid (the app reads it as 'starter'). Before applying, confirm with:
--   select plan, status, count(*) from public.teachers group by 1, 2;
-- Any row outside the lists below will make ADD CONSTRAINT fail. Fix such rows
-- first (e.g. update ... set plan = lower(trim(plan))).
--
-- NOT VALID + VALIDATE keeps the lock short; new writes are checked at once.

begin;

alter table public.teachers
  add constraint teachers_plan_check
  check (plan in ('free', 'starter', 'pro', 'business', 'enterprise')) not valid;

alter table public.teachers
  add constraint teachers_status_check
  check (status in ('invited', 'active', 'suspended')) not valid;

alter table public.teachers validate constraint teachers_plan_check;
alter table public.teachers validate constraint teachers_status_check;

commit;

-- Rollback:
--   alter table public.teachers drop constraint teachers_plan_check;
--   alter table public.teachers drop constraint teachers_status_check;
