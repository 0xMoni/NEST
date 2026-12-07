-- ============================================================
-- AI & Manual Mock Interview Panel (Camera + Anti-Cheat + Collapsible Task Drawer)
--
-- Tables & Storage:
--   - public.mock_interview_slots (Faculty-scheduled manual panels + live task sync)
--   - public.mock_interviews (AI & Manual interview state, saved checkpoints,
--       resume cross-check, Q&A transcripts, coding task & defense, bookmarks,
--       integrity events & score, 5-axis scorecard, and lock/retry workflow)
--   - private.mock_interview_claims (5 AI mock sessions/day + service refund)
--   - storage.buckets: 'interview-snapshots' (private 512KB evidence thumbs)
--
-- Security model:
--   - Students cannot forge scorecard, overall_score, verdict, integrity_score,
--     or unlock themselves from locked_violation via REST.
--   - Save/pause checkpoints, bookmarks, manual code sync, slot booking, and
--     faculty grading run through guarded SECURITY DEFINER RPCs.
--   - HOD sees department sessions & snapshots read-only without writes.
--
-- Run after 20261206020000_ai_roadmaps_upgrade.sql.
-- Safe to run more than once.
-- ============================================================

do $$
declare later boolean;
begin
  if to_regclass('private.applied_migrations') is null then
    raise exception 'Run 20261119000000_review_fixes.sql first.';
  end if;
  if not exists (select 1 from private.applied_migrations where version = '20261206020000') then
    raise exception 'Run 20261206020000_ai_roadmaps_upgrade.sql first.';
  end if;
  execute 'select exists (select 1 from private.applied_migrations where version > $1)'
     into later using '20261206030000';
  if later then
    raise exception 'A later migration is already applied; running 20261206030000 again would undo it.';
  end if;
end $$;


-- ------------------------------------------------------------
-- 1. Faculty / Admin Scheduled Mock Interview Slots
-- ------------------------------------------------------------
create table if not exists public.mock_interview_slots (
  id               uuid primary key default gen_random_uuid(),
  host_id          uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  section_id       uuid references public.sections (id) on delete set null,
  title            text not null check (length(btrim(title)) between 3 and 160),
  target_role      text not null default 'Full Stack Developer' check (length(btrim(target_role)) between 2 and 120),
  round_type       text not null default 'full_panel'
                     check (round_type in ('technical', 'hr', 'coding', 'full_panel')),
  scheduled_at     timestamptz not null default now(),
  duration_minutes integer not null default 25 check (duration_minutes between 10 and 120),
  max_students     integer not null default 10 check (max_students between 1 and 120),
  meeting_url      text check (meeting_url is null or meeting_url = '' or meeting_url ~* '^https://'),
  strict_mode      boolean not null default true,
  status           text not null default 'open'
                     check (status in ('open', 'live', 'completed', 'cancelled')),
  live_task        jsonb,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index if not exists mock_interview_slots_host_idx
  on public.mock_interview_slots (host_id, scheduled_at desc);

create index if not exists mock_interview_slots_section_idx
  on public.mock_interview_slots (section_id, status, scheduled_at);


-- ------------------------------------------------------------
-- 2. Unified Mock Interview Sessions (AI & Manual)
-- ------------------------------------------------------------
create table if not exists public.mock_interviews (
  id                   uuid primary key default gen_random_uuid(),
  student_id           uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  slot_id              uuid references public.mock_interview_slots (id) on delete set null,
  evaluator_id         uuid references public.profiles (id) on delete set null,
  mode                 text not null default 'ai' check (mode in ('ai', 'manual')),
  round_type           text not null default 'full_panel'
                         check (round_type in ('technical', 'hr', 'coding', 'full_panel')),
  target_role          text not null default 'Full Stack Developer'
                         check (length(btrim(target_role)) between 2 and 120),
  strict_mode          boolean not null default true,
  status               text not null default 'in_progress'
                         check (status in ('created', 'in_progress', 'paused_saved', 'locked_violation', 'completed')),
  current_stage        text not null default 'qa'
                         check (current_stage in ('qa', 'coding', 'code_followup', 'done')),
  current_q_index      integer not null default 0 check (current_q_index >= 0),
  resume_context       jsonb not null default '{}'::jsonb,
  qa_history           jsonb not null default '[]'::jsonb,
  coding_task          jsonb,
  code_submission      jsonb,
  code_followup        jsonb,
  scratchpad_notes     text not null default '' check (length(scratchpad_notes) <= 3000),
  bookmarked_questions jsonb not null default '[]'::jsonb,
  integrity_score      integer not null default 100 check (integrity_score between 0 and 100),
  integrity_events     jsonb not null default '[]'::jsonb,
  scorecard            jsonb,
  overall_score        integer check (overall_score is null or overall_score between 0 and 100),
  verdict              text check (verdict is null or length(verdict) <= 80),
  retry_requested      boolean not null default false,
  retry_status         text not null default 'none' check (retry_status in ('none', 'pending', 'approved', 'rejected')),
  retry_note           text check (retry_note is null or length(retry_note) <= 400),
  saved_at             timestamptz,
  completed_at         timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create index if not exists mock_interviews_student_idx
  on public.mock_interviews (student_id, created_at desc);

create index if not exists mock_interviews_slot_idx
  on public.mock_interviews (slot_id, status, created_at);

create index if not exists mock_interviews_eval_idx
  on public.mock_interviews (evaluator_id, status, created_at desc);


-- Helper matching is_admin()/is_hod()/sees_department() pattern.
create or replace function public.is_faculty()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role::text = 'faculty');
$$;
revoke all on function public.is_faculty() from public, anon;
grant execute on function public.is_faculty() to authenticated;


-- ------------------------------------------------------------
-- 3. RLS Policies & Anti-Tamper Trigger
-- ------------------------------------------------------------
alter table public.mock_interview_slots enable row level security;

drop policy if exists "slots: read visible to section, staff, or booked" on public.mock_interview_slots;
create policy "slots: read visible to section, staff, or booked"
  on public.mock_interview_slots for select to authenticated
  using (
    host_id = (select auth.uid())
    or (select public.sees_department())
    or (select public.is_faculty())
    or section_id is null
    or public.studies_in_section(section_id)
  );

drop policy if exists "slots: faculty or office admin writes" on public.mock_interview_slots;
create policy "slots: faculty or office admin writes"
  on public.mock_interview_slots for insert to authenticated
  with check (
    (host_id = (select auth.uid()) and (select public.is_faculty()))
    or (select public.is_admin())
  );

drop policy if exists "slots: host or office admin updates" on public.mock_interview_slots;
create policy "slots: host or office admin updates"
  on public.mock_interview_slots for update to authenticated
  using (
    (host_id = (select auth.uid()) and (select public.is_faculty()))
    or (select public.is_admin())
  )
  with check (
    (host_id = (select auth.uid()) and (select public.is_faculty()))
    or (select public.is_admin())
  );

drop policy if exists "slots: host or office admin deletes" on public.mock_interview_slots;
create policy "slots: host or office admin deletes"
  on public.mock_interview_slots for delete to authenticated
  using (
    (host_id = (select auth.uid()) and (select public.is_faculty()))
    or (select public.is_admin())
  );

revoke all on public.mock_interview_slots from anon, authenticated;
grant select, insert, update, delete on public.mock_interview_slots to authenticated;


alter table public.mock_interviews enable row level security;

drop policy if exists "interviews: student, evaluator, mentor, or dept reads" on public.mock_interviews;
create policy "interviews: student, evaluator, mentor, or dept reads"
  on public.mock_interviews for select to authenticated
  using (
    student_id = (select auth.uid())
    or evaluator_id = (select auth.uid())
    or public.mentors(student_id)
    or (select public.sees_department())
  );

drop policy if exists "interviews: student deletes un-locked AI sessions" on public.mock_interviews;
create policy "interviews: student deletes un-locked AI sessions"
  on public.mock_interviews for delete to authenticated
  using (
    student_id = (select auth.uid())
    and mode = 'ai'
    and status <> 'locked_violation'
  );

revoke all on public.mock_interviews from anon, authenticated;
grant select, delete on public.mock_interviews to authenticated;


create or replace function private.protect_mock_interview_fields()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Block direct REST score/integrity/verdict tampering; guarded RPCs & service_role bypass via local setting.
  if auth.uid() is not null and current_setting('nest.allow_interview_mutation', true) is distinct from '1' then
    new.id := old.id;
    new.student_id := old.student_id;
    new.slot_id := old.slot_id;
    new.evaluator_id := old.evaluator_id;
    new.mode := old.mode;
    new.strict_mode := old.strict_mode;
    new.status := old.status;
    new.qa_history := old.qa_history;
    new.integrity_score := old.integrity_score;
    new.integrity_events := old.integrity_events;
    new.scorecard := old.scorecard;
    new.overall_score := old.overall_score;
    new.verdict := old.verdict;
    new.retry_status := old.retry_status;
    new.completed_at := old.completed_at;
    new.created_at := old.created_at;
  end if;
  return new;
end;
$$;

drop trigger if exists mock_interviews_protect on public.mock_interviews;
create trigger mock_interviews_protect
  before update on public.mock_interviews
  for each row execute function private.protect_mock_interview_fields();


-- ------------------------------------------------------------
-- 4. Private Daily AI Claim Rate Limit (5/day) + Refund
-- ------------------------------------------------------------
create table if not exists private.mock_interview_claims (
  student_id uuid not null references public.profiles (id) on delete cascade,
  claimed_at timestamptz not null default now()
);

create index if not exists mock_interview_claims_student_idx
  on private.mock_interview_claims (student_id, claimed_at desc);

alter table private.mock_interview_claims enable row level security;

create or replace function public.claim_mock_interview()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
begin
  if v_uid is null then raise exception 'Sign in required.'; end if;
  select role::text into v_role from public.profiles where id = v_uid;
  if v_role is distinct from 'student' then
    raise exception 'AI mock interviews are only available for student accounts.' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtext('mock_int:' || v_uid::text));

  if (
    select count(*)
      from private.mock_interview_claims
     where student_id = v_uid
       and claimed_at > now() - interval '1 day'
  ) >= 5 then
    raise exception 'Daily limit reached: 5 new AI mock interviews per day. Resume a saved session or practice past questions below.';
  end if;

  insert into private.mock_interview_claims (student_id) values (v_uid);
end;
$$;

revoke all on function public.claim_mock_interview() from public, anon;
grant execute on function public.claim_mock_interview() to authenticated;


create or replace function public.release_failed_mock_interview_claim(p_student_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_student_id is null then return; end if;
  perform pg_advisory_xact_lock(hashtext('mock_int:' || p_student_id::text));

  with latest_claim as (
    select ctid
      from private.mock_interview_claims
     where student_id = p_student_id
       and claimed_at > now() - interval '5 minutes'
     order by claimed_at desc
     limit 1
  )
  delete from private.mock_interview_claims
   where ctid in (select ctid from latest_claim);
end;
$$;

revoke all on function public.release_failed_mock_interview_claim(uuid) from public, anon, authenticated;
grant execute on function public.release_failed_mock_interview_claim(uuid) to service_role;


-- ------------------------------------------------------------
-- 5. Student Safe Checkpoint / Save / Bookmark / Manual Sync RPC
-- ------------------------------------------------------------
create or replace function public.save_interview_checkpoint(
  p_interview_id uuid,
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
  v_row public.mock_interviews%rowtype;
  v_bms jsonb;
  v_qtext text;
  v_ev jsonb;
  v_pen integer;
  v_tier integer;
  v_new_score integer;
begin
  if v_uid is null then raise exception 'Sign in required.'; end if;

  perform pg_advisory_xact_lock(hashtext('mock_upd:' || p_interview_id::text));

  select * into v_row
    from public.mock_interviews
   where id = p_interview_id
     and student_id = v_uid;

  if not found then
    raise exception 'Interview session not found or access denied.' using errcode = '42501';
  end if;

  perform set_config('nest.allow_interview_mutation', '1', true);

  if p_action = 'save_pause' then
    if v_row.status = 'locked_violation' or v_row.status = 'completed' then
      raise exception 'Cannot pause a locked or completed interview.';
    end if;
    update public.mock_interviews
       set status = 'paused_saved',
           scratchpad_notes = coalesce(left(p_payload->>'notes', 3000), scratchpad_notes),
           saved_at = now(),
           updated_at = now()
     where id = p_interview_id;

  elsif p_action = 'resume_saved' then
    if v_row.status <> 'paused_saved' then
      raise exception 'Only saved sessions can be resumed here.';
    end if;
    update public.mock_interviews
       set status = 'in_progress',
           updated_at = now()
     where id = p_interview_id;

  elsif p_action = 'save_notes' then
    update public.mock_interviews
       set scratchpad_notes = left(coalesce(p_payload->>'notes', ''), 3000),
           updated_at = now()
     where id = p_interview_id;

  elsif p_action = 'toggle_bookmark' then
    v_qtext := left(btrim(coalesce(p_payload->>'question', '')), 400);
    if v_qtext = '' then raise exception 'Missing question text.'; end if;
    v_bms := coalesce(v_row.bookmarked_questions, '[]'::jsonb);
    if exists (select 1 from jsonb_array_elements_text(v_bms) t(val) where t.val = v_qtext) then
      select coalesce(jsonb_agg(to_jsonb(t.val)), '[]'::jsonb)
        into v_bms
        from jsonb_array_elements_text(v_bms) t(val)
       where t.val <> v_qtext;
    else
      v_bms := v_bms || to_jsonb(v_qtext);
    end if;
    update public.mock_interviews
       set bookmarked_questions = v_bms,
           updated_at = now()
     where id = p_interview_id;

  elsif p_action = 'sync_code_draft' then
    if v_row.status in ('locked_violation', 'completed') then
      raise exception 'Session is closed or locked.';
    end if;
    update public.mock_interviews
       set code_submission = jsonb_build_object(
             'language', left(coalesce(p_payload->>'language', 'javascript'), 30),
             'code', left(coalesce(p_payload->>'code', ''), 12000),
             'updated_at', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
           ),
           updated_at = now()
     where id = p_interview_id;

  elsif p_action = 'log_manual_proctor' then
    v_pen := greatest(0, least(40, coalesce((p_payload->>'penalty')::integer, 10)));
    v_tier := greatest(1, least(3, coalesce((p_payload->>'tier')::integer, 2)));
    v_new_score := greatest(0, coalesce(v_row.integrity_score, 100) - v_pen);
    v_ev := jsonb_build_object(
      'type', left(coalesce(p_payload->>'type', 'focus_loss'), 50),
      'tier', v_tier,
      'detail', left(coalesce(p_payload->>'detail', ''), 200),
      'snapshot_path', nullif(left(coalesce(p_payload->>'snapshot_path', ''), 240), ''),
      'at', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    );
    update public.mock_interviews
       set integrity_score = v_new_score,
           integrity_events = coalesce(integrity_events, '[]'::jsonb) || v_ev,
           status = case when coalesce((p_payload->>'lock_session')::boolean, false) then 'locked_violation' else status end,
           updated_at = now()
     where id = p_interview_id;

  elsif p_action = 'request_retry' then
    if v_row.status <> 'locked_violation' then
      raise exception 'Only locked sessions can request a retry.';
    end if;
    update public.mock_interviews
       set retry_requested = true,
           retry_status = 'pending',
           retry_note = left(coalesce(p_payload->>'reason', ''), 400),
           updated_at = now()
     where id = p_interview_id;

  else
    raise exception 'Unsupported checkpoint action.';
  end if;

  select * into v_row from public.mock_interviews where id = p_interview_id;
  return jsonb_build_object(
    'id', v_row.id,
    'status', v_row.status,
    'scratchpad_notes', v_row.scratchpad_notes,
    'bookmarked_questions', v_row.bookmarked_questions,
    'code_submission', v_row.code_submission,
    'integrity_score', v_row.integrity_score,
    'integrity_events', v_row.integrity_events,
    'retry_requested', v_row.retry_requested,
    'retry_status', v_row.retry_status,
    'saved_at', v_row.saved_at,
    'updated_at', v_row.updated_at
  );
end;
$$;

revoke all on function public.save_interview_checkpoint(uuid, text, jsonb) from public, anon;
grant execute on function public.save_interview_checkpoint(uuid, text, jsonb) to authenticated;


-- ------------------------------------------------------------
-- 6. Slot Booking & Faculty Panel Controls
-- ------------------------------------------------------------
create or replace function public.book_mock_interview_slot(p_slot_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_slot public.mock_interview_slots%rowtype;
  v_existing uuid;
  v_count integer;
  v_res_ctx jsonb := '{}'::jsonb;
  v_new public.mock_interviews%rowtype;
begin
  if v_uid is null then raise exception 'Sign in required.'; end if;
  select role::text into v_role from public.profiles where id = v_uid;
  if v_role is distinct from 'student' then
    raise exception 'Only students can book mock interview slots.' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtext('mock_slot:' || p_slot_id::text));

  select * into v_slot from public.mock_interview_slots where id = p_slot_id;
  if not found or v_slot.status not in ('open', 'live') then
    raise exception 'This mock interview slot is closed or unavailable.';
  end if;

  if v_slot.section_id is not null and not public.studies_in_section(v_slot.section_id) then
    raise exception 'This slot is scoped to another section.' using errcode = '42501';
  end if;

  select id into v_existing
    from public.mock_interviews
   where slot_id = p_slot_id and student_id = v_uid
   limit 1;

  if v_existing is not null then
    select * into v_new from public.mock_interviews where id = v_existing;
    return to_jsonb(v_new);
  end if;

  select count(*) into v_count from public.mock_interviews where slot_id = p_slot_id;
  if v_count >= v_slot.max_students then
    raise exception 'This mock slot is full.';
  end if;

  select coalesce(
    (select jsonb_build_object(
       'resume_title', r.resume_title,
       'overall_score', r.overall_score,
       'target_role', r.target_role,
       'summary_critique', r.review_data->>'summary_critique',
       'strong_points', r.review_data->'strong_points',
       'loopholes', r.review_data->'loopholes',
       'missing_keywords', r.review_data->'audit'->'missing_keywords'
     )
     from public.ai_resume_reviews r
     where r.student_id = v_uid
     order by r.created_at desc
     limit 1),
    '{}'::jsonb
  ) into v_res_ctx;

  insert into public.mock_interviews (
    student_id, slot_id, evaluator_id, mode, round_type, target_role,
    strict_mode, status, current_stage, resume_context
  )
  values (
    v_uid, p_slot_id, v_slot.host_id, 'manual', v_slot.round_type, v_slot.target_role,
    v_slot.strict_mode, 'created', 'qa', v_res_ctx
  )
  returning * into v_new;

  return to_jsonb(v_new);
end;
$$;

revoke all on function public.book_mock_interview_slot(uuid) from public, anon;
grant execute on function public.book_mock_interview_slot(uuid) to authenticated;


create or replace function public.faculty_manage_mock_session(
  p_interview_id uuid,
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
  v_role text;
  v_row public.mock_interviews%rowtype;
  v_tech integer;
  v_code integer;
  v_comm integer;
  v_fit integer;
  v_pres integer;
  v_overall integer;
  v_verdict text;
  v_tags jsonb;
  v_scorecard jsonb;
begin
  if v_uid is null then raise exception 'Sign in required.'; end if;
  select role::text into v_role from public.profiles where id = v_uid;
  if v_role not in ('faculty', 'admin') then
    raise exception 'Only the evaluating faculty or office admin can manage panel sessions.' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtext('mock_upd:' || p_interview_id::text));
  select * into v_row from public.mock_interviews where id = p_interview_id;
  if not found then raise exception 'Interview session not found.'; end if;

  if v_role = 'faculty' and v_row.evaluator_id is distinct from v_uid and not public.mentors(v_row.student_id) then
    raise exception 'You are not assigned as evaluator or mentor for this session.' using errcode = '42501';
  end if;

  perform set_config('nest.allow_interview_mutation', '1', true);

  if p_action = 'start_live' then
    update public.mock_interviews
       set status = 'in_progress', updated_at = now()
     where id = p_interview_id;
    if v_row.slot_id is not null then
      update public.mock_interview_slots set status = 'live', updated_at = now() where id = v_row.slot_id;
    end if;

  elsif p_action = 'push_task' then
    update public.mock_interviews
       set coding_task = jsonb_build_object(
             'title', left(coalesce(p_payload->>'title', 'Live Coding Challenge'), 160),
             'prompt', left(coalesce(p_payload->>'prompt', ''), 2000),
             'language', left(coalesce(p_payload->>'language', 'javascript'), 30),
             'starter_code', left(coalesce(p_payload->>'starter_code', ''), 4000),
             'closed', false,
             'pushed_at', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
           ),
           current_stage = 'coding',
           updated_at = now()
     where id = p_interview_id;

  elsif p_action = 'close_task' then
    update public.mock_interviews
       set coding_task = jsonb_set(coalesce(coding_task, '{}'::jsonb), '{closed}', 'true'::jsonb, true),
           current_stage = 'code_followup',
           updated_at = now()
     where id = p_interview_id;

  elsif p_action = 'review_retry' then
    if (p_payload->>'decision') = 'approved' then
      update public.mock_interviews
         set status = 'in_progress',
             retry_status = 'approved',
             retry_note = left(coalesce(p_payload->>'note', 'Approved by evaluator'), 400),
             updated_at = now()
       where id = p_interview_id;
    else
      update public.mock_interviews
         set retry_status = 'rejected',
             retry_note = left(coalesce(p_payload->>'note', 'Declined'), 400),
             updated_at = now()
       where id = p_interview_id;
    end if;

  elsif p_action = 'grade' then
    v_tech := greatest(0, least(100, coalesce((p_payload->>'technical')::integer, 70)));
    v_code := greatest(0, least(100, coalesce((p_payload->>'coding')::integer, 70)));
    v_fit  := greatest(0, least(100, coalesce((p_payload->>'resume_fit')::integer, 70)));
    v_comm := greatest(0, least(100, coalesce((p_payload->>'communication')::integer, 70)));
    v_pres := greatest(0, least(100, coalesce((p_payload->>'presence')::integer, coalesce(v_row.integrity_score, 85))));

    v_overall := round(
      v_tech * 0.30 + v_code * 0.25 + v_fit * 0.20 + v_comm * 0.15 + v_pres * 0.10
    )::integer;

    v_verdict := left(btrim(coalesce(p_payload->>'verdict',
      case when v_overall >= 80 then 'Placement Ready'
           when v_overall >= 62 then 'Promising — Polish Gaps'
           else 'Needs Mock Retake' end)), 80);

    v_tags := case when jsonb_typeof(p_payload->'tags') = 'array' then p_payload->'tags' else '[]'::jsonb end;
    v_scorecard := jsonb_build_object(
      'pillars', jsonb_build_object(
        'technical', v_tech,
        'coding', v_code,
        'resume_fit', v_fit,
        'communication', v_comm,
        'integrity', v_pres
      ),
      'tags', v_tags,
      'evaluator_notes', left(coalesce(p_payload->>'notes', ''), 2000),
      'weak_topics', case when jsonb_typeof(p_payload->'weak_topics') = 'array' then p_payload->'weak_topics' else '[]'::jsonb end
    );

    update public.mock_interviews
       set status = 'completed',
           current_stage = 'done',
           evaluator_id = coalesce(evaluator_id, v_uid),
           overall_score = v_overall,
           verdict = v_verdict,
           scorecard = v_scorecard,
           completed_at = now(),
           updated_at = now()
     where id = p_interview_id;

  else
    raise exception 'Unsupported faculty interview action.';
  end if;

  select * into v_row from public.mock_interviews where id = p_interview_id;
  return to_jsonb(v_row);
end;
$$;

revoke all on function public.faculty_manage_mock_session(uuid, text, jsonb) from public, anon;
grant execute on function public.faculty_manage_mock_session(uuid, text, jsonb) to authenticated;


-- ------------------------------------------------------------
-- 7. Anonymous Cohort Benchmarks
-- ------------------------------------------------------------
create or replace function public.get_interview_cohort_benchmarks(p_target_role text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_cnt integer := 0;
  v_avg integer := 0;
  v_clean integer := 0;
begin
  if v_uid is null then raise exception 'Sign in required.'; end if;

  select count(*), coalesce(round(avg(overall_score))::integer, 0),
         count(*) filter (where integrity_score >= 85)
    into v_cnt, v_avg, v_clean
    from public.mock_interviews
   where status = 'completed'
     and (btrim(coalesce(p_target_role, '')) = '' or lower(target_role) = lower(btrim(p_target_role)));

  return jsonb_build_object(
    'completed_count', v_cnt,
    'avg_score', v_avg,
    'clean_integrity_pct', case when v_cnt > 0 then round(100.0 * v_clean / v_cnt)::integer else 100 end
  );
end;
$$;

revoke all on function public.get_interview_cohort_benchmarks(text) from public, anon;
grant execute on function public.get_interview_cohort_benchmarks(text) to authenticated;


-- ------------------------------------------------------------
-- 8. Private Evidence Snapshots Bucket (Tier-2 Violation Proof)
-- ------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('interview-snapshots', 'interview-snapshots', false, 524288, array['image/jpeg', 'image/webp'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create or replace function private.interview_snapshot_owner(p_name text)
returns uuid
language sql
immutable
as $$
  select case when split_part(p_name, '/', 1) ~ '^[0-9a-f-]{36}$'
              then split_part(p_name, '/', 1)::uuid end;
$$;

revoke all on function private.interview_snapshot_owner(text) from public, anon;
grant execute on function private.interview_snapshot_owner(text) to authenticated;

drop policy if exists "interview snapshots: student uploads to own folder" on storage.objects;
create policy "interview snapshots: student uploads to own folder"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'interview-snapshots' and private.interview_snapshot_owner(name) = (select auth.uid()));

drop policy if exists "interview snapshots: student, mentor, faculty and dept read" on storage.objects;
create policy "interview snapshots: student, mentor, faculty and dept read"
  on storage.objects for select to authenticated
  using (bucket_id = 'interview-snapshots' and (
    private.interview_snapshot_owner(name) = (select auth.uid())
    or public.mentors(private.interview_snapshot_owner(name))
    or exists (
      select 1 from public.mock_interviews m
       where m.student_id = private.interview_snapshot_owner(name)
         and m.evaluator_id = (select auth.uid())
    )
    or (select public.sees_department())
  ));


insert into private.applied_migrations (version) values ('20261206030000')
on conflict (version) do nothing;
