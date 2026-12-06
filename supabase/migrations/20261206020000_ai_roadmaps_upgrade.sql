-- ============================================================
-- AI Learning Roadmaps (Upgrade on top of 20261008010000_ai_roadmaps.sql)
--
-- Adds:
--   - Lifecycle & pacing columns on public.ai_roadmaps:
--       status ('active' | 'paused' | 'completed' | 'archived'),
--       target_days, daily_minutes, schedule_config,
--       progress_state, verified_proofs, updated_at
--   - Concurrency-safe RPCs:
--       public.claim_roadmap_generation()       (5/day limit per student)
--       public.release_failed_roadmap_claim()   (service_role only refund)
--       public.update_roadmap_progress()        (atomic jsonb_set + GitHub/cert proofs + schedule/status)
--       public.get_roadmap_cohort_stats()       (anonymous East Point / NEST aggregate counts)
--   - Server-graded Phase Proof Micro-Quiz sessions:
--       private.roadmap_quiz_sessions           (correct_index never leaves server)
--   - Broken resource flag log:
--       public.roadmap_resource_flags           (student inserts own flag; staff/HOD reads)
--
-- Run after 20261206010000_resume_claim_refund.sql.
-- Safe to run more than once.
-- ============================================================

do $$
declare later boolean;
begin
  if to_regclass('private.applied_migrations') is null then
    raise exception 'Run 20261119000000_review_fixes.sql first.';
  end if;
  if not exists (select 1 from private.applied_migrations where version = '20261206010000') then
    raise exception 'Run 20261206010000_resume_claim_refund.sql first.';
  end if;
  execute 'select exists (select 1 from private.applied_migrations where version > $1)'
     into later using '20261206020000';
  if later then
    raise exception 'A later migration is already applied; running 20261206020000 again would undo it.';
  end if;
end $$;


-- ------------------------------------------------------------
-- 1. Upgrade public.ai_roadmaps columns & constraints.
-- ------------------------------------------------------------
alter table public.ai_roadmaps
  add column if not exists status text not null default 'active',
  add column if not exists target_days integer not null default 30,
  add column if not exists daily_minutes integer not null default 90,
  add column if not exists schedule_config jsonb not null default '{"weekday_minutes":60,"weekend_minutes":180,"mode":"normal"}'::jsonb,
  add column if not exists progress_state jsonb not null default '{"done":{},"notes":{},"completed_dates":[],"minutes_logged":0}'::jsonb,
  add column if not exists verified_proofs jsonb not null default '{}'::jsonb,
  add column if not exists updated_at timestamptz not null default now();

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ai_roadmaps_status_check') then
    alter table public.ai_roadmaps
      add constraint ai_roadmaps_status_check
      check (status in ('active', 'paused', 'completed', 'archived'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'ai_roadmaps_target_days_check') then
    alter table public.ai_roadmaps
      add constraint ai_roadmaps_target_days_check
      check (target_days between 7 and 180);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'ai_roadmaps_daily_minutes_check') then
    alter table public.ai_roadmaps
      add constraint ai_roadmaps_daily_minutes_check
      check (daily_minutes between 15 and 600);
  end if;
end $$;

create index if not exists ai_roadmaps_student_status_idx
  on public.ai_roadmaps (student_id, status, created_at desc);

create index if not exists ai_roadmaps_goal_status_idx
  on public.ai_roadmaps (career_goal, status);


-- ------------------------------------------------------------
-- 2. RLS & Trigger Protection on public.ai_roadmaps.
-- ------------------------------------------------------------
alter table public.ai_roadmaps enable row level security;

drop policy if exists "student deletes own roadmaps" on public.ai_roadmaps;
create policy "student deletes own roadmaps"
  on public.ai_roadmaps for delete
  using (student_id = (select auth.uid()));

revoke all on public.ai_roadmaps from anon, authenticated;
grant select, delete on public.ai_roadmaps to authenticated;

create or replace function private.protect_ai_roadmap_fields()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Authenticated REST callers must never mutate roadmap plan or server-verified proofs directly.
  if auth.uid() is not null and current_setting('nest.allow_roadmap_mutation', true) is distinct from '1' then
    new.id := old.id;
    new.student_id := old.student_id;
    new.career_goal := old.career_goal;
    new.roadmap_data := old.roadmap_data;
    new.verified_proofs := old.verified_proofs;
    new.created_at := old.created_at;
  end if;
  return new;
end;
$$;

drop trigger if exists ai_roadmaps_protect on public.ai_roadmaps;
create trigger ai_roadmaps_protect
  before update on public.ai_roadmaps
  for each row execute function private.protect_ai_roadmap_fields();


-- ------------------------------------------------------------
-- 3. Broken-resource reporting table (curated link maintenance).
-- ------------------------------------------------------------
create table if not exists public.roadmap_resource_flags (
  id           uuid primary key default gen_random_uuid(),
  student_id   uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  roadmap_id   uuid references public.ai_roadmaps (id) on delete set null,
  concept_id   text not null check (length(btrim(concept_id)) between 1 and 120),
  resource_url text not null check (length(btrim(resource_url)) between 5 and 600 and resource_url ~* '^https?://'),
  reason       text not null default 'Broken or unavailable link'
                 check (length(btrim(reason)) between 1 and 300),
  created_at   timestamptz not null default now()
);

create index if not exists roadmap_resource_flags_student_idx
  on public.roadmap_resource_flags (student_id, created_at desc);

alter table public.roadmap_resource_flags enable row level security;

drop policy if exists "student submits broken link flag" on public.roadmap_resource_flags;
create policy "student submits broken link flag"
  on public.roadmap_resource_flags for insert
  with check (student_id = (select auth.uid()));

drop policy if exists "student or staff reads resource flags" on public.roadmap_resource_flags;
create policy "student or staff reads resource flags"
  on public.roadmap_resource_flags for select
  using (student_id = (select auth.uid()) or (select public.sees_department()));

revoke all on public.roadmap_resource_flags from anon, authenticated;
grant select, insert (roadmap_id, concept_id, resource_url, reason) on public.roadmap_resource_flags to authenticated;


-- ------------------------------------------------------------
-- 4. Private quota claims & micro-quiz answer storage.
-- ------------------------------------------------------------
create table if not exists private.roadmap_claims (
  student_id uuid not null references public.profiles (id) on delete cascade,
  claimed_at timestamptz not null default now()
);

create index if not exists roadmap_claims_student_idx
  on private.roadmap_claims (student_id, claimed_at desc);

alter table private.roadmap_claims enable row level security;

create table if not exists private.roadmap_quiz_sessions (
  id          uuid primary key default gen_random_uuid(),
  student_id  uuid not null references public.profiles (id) on delete cascade,
  roadmap_id  uuid not null references public.ai_roadmaps (id) on delete cascade,
  phase_id    text not null,
  questions   jsonb not null,
  submitted   boolean not null default false,
  score       integer,
  created_at  timestamptz not null default now()
);

create index if not exists roadmap_quiz_sessions_student_idx
  on private.roadmap_quiz_sessions (student_id, created_at desc);

alter table private.roadmap_quiz_sessions enable row level security;


-- ------------------------------------------------------------
-- 5. Daily generation limit (5/day) + service-only refund.
-- ------------------------------------------------------------
create or replace function public.claim_roadmap_generation()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
begin
  if v_uid is null then
    raise exception 'Sign in required.';
  end if;

  select role::text into v_role from public.profiles where id = v_uid;
  if v_role is distinct from 'student' then
    raise exception 'AI learning roadmaps are only available for student accounts.' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtext('roadmap_gen:' || v_uid::text));

  if (
    select count(*)
      from private.roadmap_claims
     where student_id = v_uid
       and claimed_at > now() - interval '1 day'
  ) >= 5 then
    raise exception 'Daily limit reached: 5 AI roadmaps per day. Rebalance your active plan or try again tomorrow.';
  end if;

  insert into private.roadmap_claims (student_id) values (v_uid);
end;
$$;

revoke all on function public.claim_roadmap_generation() from public, anon;
grant execute on function public.claim_roadmap_generation() to authenticated;


create or replace function public.release_failed_roadmap_claim(p_student_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_student_id is null then
    return;
  end if;

  perform pg_advisory_xact_lock(hashtext('roadmap_gen:' || p_student_id::text));

  with latest_claim as (
    select ctid
      from private.roadmap_claims
     where student_id = p_student_id
       and claimed_at > now() - interval '5 minutes'
     order by claimed_at desc
     limit 1
  )
  delete from private.roadmap_claims
   where ctid in (select ctid from latest_claim);
end;
$$;

revoke all on function public.release_failed_roadmap_claim(uuid) from public, anon, authenticated;
grant execute on function public.release_failed_roadmap_claim(uuid) to service_role;


-- ------------------------------------------------------------
-- 6. Atomic progress, proof & schedule RPC (eliminates JSONB races).
-- ------------------------------------------------------------
create or replace function public.update_roadmap_progress(
  p_roadmap_id uuid,
  p_action text,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.ai_roadmaps%rowtype;
  v_key text;
  v_done boolean;
  v_was_done boolean;
  v_note text;
  v_day_iso text;
  v_url text;
  v_cert_id uuid;
  v_cert_title text;
  v_cert_provider text;
  v_dates jsonb;
  v_min integer;
  v_wd integer;
  v_we integer;
  v_days integer;
  v_mode text;
  v_status text;
  v_start_date text;
  v_overrides jsonb;
  v_skipped jsonb;
  v_sched jsonb;
begin
  if v_uid is null then
    raise exception 'Sign in required.';
  end if;

  perform pg_advisory_xact_lock(hashtext('roadmap_upd:' || p_roadmap_id::text));

  select * into v_row
    from public.ai_roadmaps
   where id = p_roadmap_id
     and student_id = v_uid;

  if not found then
    raise exception 'Roadmap not found or access denied.' using errcode = '42501';
  end if;

  perform set_config('nest.allow_roadmap_mutation', '1', true);

  v_row.progress_state := coalesce(v_row.progress_state, '{"done":{},"notes":{},"completed_dates":[],"minutes_logged":0}'::jsonb);
  if jsonb_typeof(v_row.progress_state->'done') is distinct from 'object' then
    v_row.progress_state := jsonb_set(v_row.progress_state, '{done}', '{}'::jsonb, true);
  end if;
  if jsonb_typeof(v_row.progress_state->'notes') is distinct from 'object' then
    v_row.progress_state := jsonb_set(v_row.progress_state, '{notes}', '{}'::jsonb, true);
  end if;
  if jsonb_typeof(v_row.progress_state->'completed_dates') is distinct from 'array' then
    v_row.progress_state := jsonb_set(v_row.progress_state, '{completed_dates}', '[]'::jsonb, true);
  end if;

  if p_action = 'toggle_item' then
    v_key := left(btrim(coalesce(p_payload->>'key', '')), 120);
    if v_key = '' then raise exception 'Missing concept key.'; end if;
    v_done := coalesce((p_payload->>'done')::boolean, false);
    v_was_done := coalesce((v_row.progress_state->'done'->>v_key)::boolean, false);
    v_min := greatest(0, least(240, coalesce((p_payload->>'minutes')::integer, 0)));
    v_day_iso := coalesce(nullif(btrim(coalesce(p_payload->>'date', '')), ''), to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD'));

    v_row.progress_state := jsonb_set(v_row.progress_state, array['done', v_key], to_jsonb(v_done), true);

    if v_min > 0 then
      if v_done and not v_was_done then
        v_row.progress_state := jsonb_set(
          v_row.progress_state,
          '{minutes_logged}',
          to_jsonb(greatest(0, coalesce((v_row.progress_state->>'minutes_logged')::integer, 0) + v_min)),
          true
        );
      elsif (not v_done) and v_was_done then
        v_row.progress_state := jsonb_set(
          v_row.progress_state,
          '{minutes_logged}',
          to_jsonb(greatest(0, coalesce((v_row.progress_state->>'minutes_logged')::integer, 0) - v_min)),
          true
        );
      end if;
    end if;

    if v_done and not exists (
      select 1 from jsonb_array_elements_text(v_row.progress_state->'completed_dates') t(val) where t.val = v_day_iso
    ) then
      v_dates := (v_row.progress_state->'completed_dates') || to_jsonb(v_day_iso);
      v_row.progress_state := jsonb_set(v_row.progress_state, '{completed_dates}', v_dates, true);
    end if;

    update public.ai_roadmaps
       set progress_state = v_row.progress_state,
           updated_at = now()
     where id = p_roadmap_id;

  elsif p_action = 'save_note' then
    v_key := left(btrim(coalesce(p_payload->>'key', '')), 120);
    if v_key = '' then raise exception 'Missing day/concept key.'; end if;
    v_note := left(btrim(coalesce(p_payload->>'note', '')), 1500);
    v_row.progress_state := jsonb_set(v_row.progress_state, array['notes', v_key], to_jsonb(v_note), true);

    update public.ai_roadmaps
       set progress_state = v_row.progress_state,
           updated_at = now()
     where id = p_roadmap_id;

  elsif p_action = 'submit_github_proof' then
    v_key := left(btrim(coalesce(p_payload->>'phase_id', '')), 80);
    v_url := left(btrim(coalesce(p_payload->>'url', '')), 400);
    if v_key = '' then raise exception 'Missing phase_id.'; end if;
    if v_url !~* '^https://(www\.)?(github\.com|gist\.github\.com)/[a-z0-9._-]+/[a-z0-9._/-]+' then
      raise exception 'Provide a valid GitHub repository or commit URL (https://github.com/user/repo).';
    end if;

    v_row.verified_proofs := coalesce(v_row.verified_proofs, '{}'::jsonb);
    v_row.verified_proofs := jsonb_set(
      v_row.verified_proofs,
      array[v_key],
      jsonb_build_object(
        'type', 'github',
        'url', v_url,
        'verified_at', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
      ),
      true
    );

    update public.ai_roadmaps
       set verified_proofs = v_row.verified_proofs,
           updated_at = now()
     where id = p_roadmap_id;

  elsif p_action = 'link_certificate_proof' then
    v_key := left(btrim(coalesce(p_payload->>'phase_id', '')), 80);
    v_cert_id := (p_payload->>'certificate_id')::uuid;
    if v_key = '' or v_cert_id is null then raise exception 'Missing phase_id or certificate_id.'; end if;

    select title, provider into v_cert_title, v_cert_provider
      from public.certificates
     where id = v_cert_id
       and student_id = v_uid
       and status = 'verified';

    if not found then
      raise exception 'Choose a certificate already verified by your mentor on the Online Certifications page.';
    end if;

    v_row.verified_proofs := coalesce(v_row.verified_proofs, '{}'::jsonb);
    v_row.verified_proofs := jsonb_set(
      v_row.verified_proofs,
      array[v_key],
      jsonb_build_object(
        'type', 'certificate',
        'certificate_id', v_cert_id,
        'title', coalesce(v_cert_title, 'Verified Certificate'),
        'provider', coalesce(v_cert_provider, ''),
        'verified_at', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
      ),
      true
    );

    update public.ai_roadmaps
       set verified_proofs = v_row.verified_proofs,
           updated_at = now()
     where id = p_roadmap_id;

  elsif p_action = 'set_schedule' then
    v_sched := coalesce(v_row.schedule_config, '{}'::jsonb);
    v_wd := greatest(15, least(480, coalesce((p_payload->>'weekday_minutes')::integer, (v_sched->>'weekday_minutes')::integer, 60)));
    v_we := greatest(15, least(600, coalesce((p_payload->>'weekend_minutes')::integer, (v_sched->>'weekend_minutes')::integer, 180)));
    v_days := greatest(7, least(180, coalesce((p_payload->>'total_days')::integer, v_row.target_days, 30)));
    v_mode := case when (p_payload->>'mode') in ('normal', 'exam_survival') then p_payload->>'mode'
                   else coalesce(v_sched->>'mode', 'normal') end;
    v_start_date := coalesce(nullif(btrim(coalesce(p_payload->>'start_date', '')), ''), coalesce(v_sched->>'start_date', to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD')));
    v_overrides := case when jsonb_typeof(p_payload->'day_overrides') = 'object' then p_payload->'day_overrides'
                        else coalesce(v_sched->'day_overrides', '{}'::jsonb) end;
    v_skipped := case when jsonb_typeof(p_payload->'skipped_ids') = 'array' then p_payload->'skipped_ids'
                      else coalesce(v_sched->'skipped_ids', '[]'::jsonb) end;

    v_sched := jsonb_build_object(
      'weekday_minutes', v_wd,
      'weekend_minutes', v_we,
      'mode', v_mode,
      'start_date', left(v_start_date, 20),
      'day_overrides', v_overrides,
      'skipped_ids', v_skipped
    );

    update public.ai_roadmaps
       set schedule_config = v_sched,
           target_days = v_days,
           daily_minutes = round((v_wd * 5 + v_we * 2)::numeric / 7)::integer,
           status = case when v_mode = 'exam_survival' and status = 'active' then 'paused'
                         when v_mode = 'normal' and status = 'paused' then 'active'
                         else status end,
           updated_at = now()
     where id = p_roadmap_id;

  elsif p_action = 'set_status' then
    v_status := p_payload->>'status';
    if v_status not in ('active', 'paused', 'completed', 'archived') then
      raise exception 'Invalid roadmap status.';
    end if;

    if v_status = 'active' then
      update public.ai_roadmaps
         set status = 'archived', updated_at = now()
       where student_id = v_uid
         and id <> p_roadmap_id
         and status in ('active', 'paused');
    end if;

    update public.ai_roadmaps
       set status = v_status, updated_at = now()
     where id = p_roadmap_id;

  else
    raise exception 'Unsupported roadmap action.';
  end if;

  select * into v_row from public.ai_roadmaps where id = p_roadmap_id;
  return jsonb_build_object(
    'id', v_row.id,
    'status', v_row.status,
    'target_days', v_row.target_days,
    'daily_minutes', v_row.daily_minutes,
    'schedule_config', v_row.schedule_config,
    'progress_state', v_row.progress_state,
    'verified_proofs', v_row.verified_proofs,
    'updated_at', v_row.updated_at
  );
end;
$$;

revoke all on function public.update_roadmap_progress(uuid, text, jsonb) from public, anon;
grant execute on function public.update_roadmap_progress(uuid, text, jsonb) to authenticated;


-- ------------------------------------------------------------
-- 7. Anonymous East Point / NEST cohort stats (aggregate only).
-- ------------------------------------------------------------
create or replace function public.get_roadmap_cohort_stats(p_career_goal text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_total_active integer := 0;
  v_track_learners integer := 0;
  v_goal text := lower(btrim(coalesce(p_career_goal, '')));
begin
  if v_uid is null then
    raise exception 'Sign in required.';
  end if;

  select count(distinct student_id)
    into v_total_active
    from public.ai_roadmaps
   where status in ('active', 'paused', 'completed');

  if v_goal <> '' then
    select count(distinct student_id)
      into v_track_learners
      from public.ai_roadmaps
     where status in ('active', 'paused', 'completed')
       and lower(career_goal) = v_goal;
  end if;

  return jsonb_build_object(
    'total_active_learners', coalesce(v_total_active, 0),
    'same_track_learners', coalesce(v_track_learners, 0)
  );
end;
$$;

revoke all on function public.get_roadmap_cohort_stats(text) from public, anon;
grant execute on function public.get_roadmap_cohort_stats(text) to authenticated;


insert into private.applied_migrations (version) values ('20261206020000')
on conflict (version) do nothing;
