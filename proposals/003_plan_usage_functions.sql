-- PROPOSAL ONLY - NOT APPLIED. Requires 002. Idempotent (create or replace).
-- All functions: SECURITY DEFINER, fixed search_path, executable ONLY by service_role.
--
-- Limits are NOT hardcoded here: the app passes p_limit / p_period read from lib/plans.ts.
--
-- consume_session   atomic check + record. Serialised per teacher with a row lock
--                   (FOR NO KEY UPDATE on the teachers row), so N parallel joins for one
--                   teacher run one at a time and can never exceed the limit.
--                   Idempotent per session_id, and per attempt_key within 60 s (double click).
-- release_session   undo when the student_sessions insert failed afterwards.
-- grant_bonus_sessions  grant + audit_logs row in ONE transaction.
-- usage_counts      aggregated numbers for the billing page / admin list.
--
-- Period boundary: every row stores the start of its calendar month in p_time_zone (the app
-- passes QUOTA_TIME_ZONE from lib/plans.ts, 'Africa/Cairo'). p_period = 'month' counts only
-- the current month; p_period = 'lifetime' (Free one-time trial, FREE_QUOTA_MODE=lifetime)
-- counts EVERY row of the teacher, whatever month it was stored in. So switching the Free
-- mode in either direction never silently resets anyone's count.

begin;

-- Earlier draft had 8 parameters (no p_time_zone); drop it so only one signature exists.
drop function if exists public.consume_session(uuid, uuid, text, integer, text, uuid, text, boolean);

create or replace function public.consume_session(
    p_teacher_id  uuid,
    p_session_id  uuid,
    p_kind        text,
    p_limit       integer,          -- null = unlimited
    p_period      text,             -- 'month' | 'lifetime'
    p_exam_id     uuid    default null,
    p_attempt_key text    default null,
    p_enforce     boolean default true,
    p_time_zone   text    default 'Africa/Cairo'
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_start        timestamptz;
    v_used         integer;
    v_bonus_total  integer;
    v_bonus_used   integer;
    v_source       text;
    v_row          public.teacher_session_usage%rowtype;
begin
    if p_kind not in ('ai', 'mcq') then raise exception 'invalid kind %', p_kind; end if;
    if p_period not in ('month', 'lifetime') then raise exception 'invalid period %', p_period; end if;
    if p_limit is not null and p_limit < 0 then raise exception 'invalid limit'; end if;

    -- Serialise all consumption for this teacher.
    perform 1 from public.teachers where id = p_teacher_id for no key update;
    if not found then
        return jsonb_build_object('status', 'teacher_not_found');
    end if;

    -- Idempotency 1: this exact session was already counted (retry).
    select * into v_row from public.teacher_session_usage where session_id = p_session_id;
    if found then
        return jsonb_build_object('status', 'ok', 'source', v_row.source, 'already_counted', true);
    end if;

    -- Idempotency 2: same student attempt counted in the last 60 s (double click / parallel join).
    if p_attempt_key is not null and exists (
        select 1 from public.teacher_session_usage
         where teacher_id = p_teacher_id and kind = p_kind and attempt_key = p_attempt_key
           and released_at is null and created_at > now() - interval '60 seconds'
    ) then
        return jsonb_build_object('status', 'duplicate');
    end if;

    -- Start of the current calendar month in p_time_zone (stored on every row).
    v_start := date_trunc('month', now() at time zone p_time_zone) at time zone p_time_zone;

    select count(*) into v_used
      from public.teacher_session_usage
     where teacher_id = p_teacher_id and kind = p_kind
       and (p_period = 'lifetime' or period_start = v_start)
       and released_at is null and source in ('plan', 'overage');

    if p_limit is null or v_used < p_limit then
        v_source := 'plan';
    else
        v_source := null;
        if p_kind = 'ai' then   -- bonus credits only cover AI sessions
            select coalesce(sum(sessions), 0) into v_bonus_total
              from public.teacher_bonus_sessions where teacher_id = p_teacher_id;
            select count(*) into v_bonus_used
              from public.teacher_session_usage
             where teacher_id = p_teacher_id and kind = 'ai' and source = 'bonus' and released_at is null;
            if v_bonus_total - v_bonus_used > 0 then v_source := 'bonus'; end if;
        end if;
    end if;

    if v_source is null then
        if p_enforce then
            return jsonb_build_object('status', 'limit_reached', 'used', v_used, 'limit', p_limit, 'recorded', false);
        end if;
        -- Shadow mode: record it (so usage is visible) but report that enforce mode would block.
        insert into public.teacher_session_usage
            (teacher_id, session_id, exam_id, kind, source, period_start, attempt_key)
        values (p_teacher_id, p_session_id, p_exam_id, p_kind, 'overage', v_start, p_attempt_key);
        return jsonb_build_object('status', 'limit_reached', 'used', v_used, 'limit', p_limit, 'recorded', true);
    end if;

    insert into public.teacher_session_usage
        (teacher_id, session_id, exam_id, kind, source, period_start, attempt_key)
    values (p_teacher_id, p_session_id, p_exam_id, p_kind, v_source, v_start, p_attempt_key);

    return jsonb_build_object('status', 'ok', 'source', v_source, 'used', v_used + 1, 'limit', p_limit);
end;
$$;

create or replace function public.release_session(p_session_id uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_n integer;
begin
    update public.teacher_session_usage set released_at = now()
     where session_id = p_session_id and released_at is null;
    get diagnostics v_n = row_count;
    return v_n > 0;
end;
$$;

create or replace function public.grant_bonus_sessions(
    p_teacher_id uuid, p_sessions integer, p_reason text, p_actor text, p_ip text default null
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_email text; v_id uuid;
begin
    if p_sessions is null or p_sessions < 1 or p_sessions > 100000 then raise exception 'sessions out of range'; end if;
    if p_reason is null or char_length(btrim(p_reason)) < 3 or char_length(p_reason) > 500 then
        raise exception 'a reason of 3-500 characters is required';
    end if;
    select email into v_email from public.teachers where id = p_teacher_id;
    if not found then return jsonb_build_object('status', 'teacher_not_found'); end if;

    insert into public.teacher_bonus_sessions (teacher_id, sessions, reason, granted_by)
    values (p_teacher_id, p_sessions, btrim(p_reason), p_actor) returning id into v_id;

    insert into public.audit_logs (actor, action, target, ip_address)
    values (p_actor, 'bonus_sessions_granted',
            v_email || ' | +' || p_sessions || ' | ' || btrim(p_reason), p_ip);

    return jsonb_build_object('status', 'ok', 'grant_id', v_id);
end;
$$;

-- Aggregated usage. Rows (scope):
--   kind 'ai'|'mcq', source 'plan'|'overage', scope 'month' -> rows stored for p_month_start
--   kind 'ai'|'mcq', source 'plan'|'overage', scope 'all'   -> all rows (lifetime quota)
--   kind 'ai', source 'bonus', scope 'all'                  -> bonus sessions used
--   kind 'grant', source 'bonus', scope 'all'               -> total granted sessions (n = sum)
-- The previous signature (returning period_start) is dropped first: a return type cannot change in place.
drop function if exists public.usage_counts(uuid[], timestamptz);
create or replace function public.usage_counts(p_teacher_ids uuid[], p_month_start timestamptz)
returns table (teacher_id uuid, kind text, source text, scope text, n bigint)
language sql security definer set search_path = public, pg_temp
as $$
    select u.teacher_id, u.kind, u.source, 'month'::text, count(*)::bigint
      from public.teacher_session_usage u
     where u.teacher_id = any(p_teacher_ids) and u.released_at is null
       and u.source in ('plan', 'overage') and u.period_start = p_month_start
     group by 1, 2, 3
    union all
    select u.teacher_id, u.kind, u.source, 'all'::text, count(*)::bigint
      from public.teacher_session_usage u
     where u.teacher_id = any(p_teacher_ids) and u.released_at is null
       and u.source in ('plan', 'overage')
     group by 1, 2, 3
    union all
    select u.teacher_id, u.kind, 'bonus', 'all'::text, count(*)::bigint
      from public.teacher_session_usage u
     where u.teacher_id = any(p_teacher_ids) and u.released_at is null and u.source = 'bonus'
     group by 1, 2
    union all
    select b.teacher_id, 'grant', 'bonus', 'all'::text, sum(b.sessions)::bigint
      from public.teacher_bonus_sessions b
     where b.teacher_id = any(p_teacher_ids)
     group by 1;
$$;

do $$
declare f text;
begin
    foreach f in array array[
        'consume_session(uuid,uuid,text,integer,text,uuid,text,boolean,text)',
        'release_session(uuid)',
        'grant_bonus_sessions(uuid,integer,text,text,text)',
        'usage_counts(uuid[],timestamptz)'
    ] loop
        execute format('revoke all on function public.%s from public', f);
        execute format('revoke all on function public.%s from anon, authenticated', f);
        execute format('grant execute on function public.%s to service_role', f);
    end loop;
end $$;

commit;

-- Rollback:
--   drop function if exists public.usage_counts(uuid[], timestamptz);
--   drop function if exists public.grant_bonus_sessions(uuid, integer, text, text, text);
--   drop function if exists public.release_session(uuid);
--   drop function if exists public.consume_session(uuid, uuid, text, integer, text, uuid, text, boolean, text);
