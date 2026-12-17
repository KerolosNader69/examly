-- PROPOSAL ONLY - NOT APPLIED. Do not run without review and approval.
-- Order: see proposals/README.md. Idempotent (safe to run twice). Purely additive:
-- three NEW tables, service-role only (RLS on, no policies, grants revoked) like 008.
--
-- teacher_session_usage   the ledger: one row per counted student session (UNIQUE session_id)
-- teacher_bonus_sessions  admin credit grants (always paired with an audit_logs row by
--                         grant_bonus_sessions() in 003)
-- plan_enforcement_events "would block" / "blocked" log shown to the teacher and the admin
--
-- No FK from the ledger to student_sessions or exams on purpose: deleting an exam (which
-- cascades to its sessions) must NOT refund the usage. It does cascade from teachers.

begin;

create table if not exists public.teacher_session_usage (
    id           uuid primary key default gen_random_uuid(),
    teacher_id   uuid not null references public.teachers(id) on delete cascade,
    session_id   uuid not null unique,                    -- one session is counted at most once
    exam_id      uuid,                                    -- informational, no FK
    kind         text not null check (kind in ('ai', 'mcq')),
    -- plan: inside the plan allowance; bonus: paid from an admin grant;
    -- overage: recorded in SHADOW mode beyond the limit (enforce mode blocks instead).
    source       text not null check (source in ('plan', 'bonus', 'overage')),
    -- UTC month start for monthly plans, 'epoch' for lifetime allowances (Free).
    period_start timestamptz not null,
    attempt_key  text,                                    -- sha256 of exam|name|code, double-click guard
    created_at   timestamptz not null default now(),
    released_at  timestamptz                              -- set when the session insert failed; ignored in counts
);

create index if not exists idx_tsu_teacher_period
    on public.teacher_session_usage (teacher_id, kind, period_start)
    where released_at is null;
create index if not exists idx_tsu_attempt
    on public.teacher_session_usage (teacher_id, attempt_key, created_at)
    where attempt_key is not null;

create table if not exists public.teacher_bonus_sessions (
    id         uuid primary key default gen_random_uuid(),
    teacher_id uuid not null references public.teachers(id) on delete cascade,
    sessions   integer not null check (sessions > 0 and sessions <= 100000),
    reason     text not null check (char_length(reason) between 3 and 500),
    granted_by text not null,                             -- admin email
    created_at timestamptz not null default now()
);
create index if not exists idx_tbs_teacher on public.teacher_bonus_sessions (teacher_id);

create table if not exists public.plan_enforcement_events (
    id          uuid primary key default gen_random_uuid(),
    teacher_id  uuid not null references public.teachers(id) on delete cascade,
    exam_id     uuid,
    session_id  uuid,
    event       text not null check (event in ('would_block', 'blocked', 'usage_error')),
    reason      text not null,                            -- ai_session_limit | mcq_student_limit | ...
    plan        text,
    kind        text,
    mode        text not null,                            -- shadow | enforce
    used        integer,
    plan_limit  integer,
    created_at  timestamptz not null default now()
);
create index if not exists idx_pee_teacher_created on public.plan_enforcement_events (teacher_id, created_at desc);

-- Service-role only. (Supabase grants new public tables to anon/authenticated by default.)
alter table public.teacher_session_usage   enable row level security;
alter table public.teacher_bonus_sessions  enable row level security;
alter table public.plan_enforcement_events enable row level security;
revoke all on public.teacher_session_usage   from anon, authenticated;
revoke all on public.teacher_bonus_sessions  from anon, authenticated;
revoke all on public.plan_enforcement_events from anon, authenticated;

commit;

-- Rollback (loses the usage history):
--   drop table if exists public.plan_enforcement_events;
--   drop table if exists public.teacher_bonus_sessions;
--   drop table if exists public.teacher_session_usage;
