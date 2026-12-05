-- ============================================================
-- NEST AI Quiz Engine (Mentimeter / Wayground-style + Adaptive)
--
-- Tables:
--   quizzes, quiz_questions, quiz_attempts, quiz_answers,
--   quiz_retry_requests, quiz_live_pulses
--
-- Security model:
--   - Students have NO direct SELECT on quiz_questions, so
--     correct_index, explanation and distractor_explanations
--     never reach the browser during an active attempt.
--   - Students never write quiz_attempts or quiz_answers directly:
--     every start, answer, violation lock, and finish goes through
--     SECURITY DEFINER RPCs that enforce timing, shuffling,
--     anti-cheat locks, and server-side grading.
--   - Retry requests mirror profile_edit_requests: a locked student
--     submits a reason, and only the teacher / admin / HOD can
--     approve one new attempt.
--
-- Run after 20261204000000_office_admin_and_hod.sql.
-- Safe to run more than once.
-- ============================================================

do $$
declare later boolean;
begin
  if to_regclass('private.applied_migrations') is null then
    raise exception 'Run 20261119000000_review_fixes.sql first.';
  end if;
  if not exists (select 1 from private.applied_migrations where version = '20261204000000') then
    raise exception 'Run 20261204000000_office_admin_and_hod.sql first.';
  end if;
  execute 'select exists (select 1 from private.applied_migrations where version > $1)'
     into later using '20261205000000';
  if later then
    raise exception 'A later migration is already applied; running 20261205000000 again would undo it.';
  end if;
end $$;


-- ------------------------------------------------------------
-- 1. Tables.
-- ------------------------------------------------------------
create table if not exists public.quizzes (
  id                        uuid primary key default gen_random_uuid(),
  title                     text not null check (length(btrim(title)) between 1 and 200),
  source_mode               text not null default 'manual'
                              check (source_mode in ('manual', 'ai', 'notes_upload')),
  delivery_mode             text not null default 'self_paced'
                              check (delivery_mode in ('self_paced', 'live')),
  topic                     text not null default '' check (length(topic) <= 200),
  target_scope              text not null default 'department'
                              check (target_scope in ('class', 'section', 'semester', 'department')),
  assignment_id             uuid references public.faculty_assignments (id) on delete cascade,
  section_id                uuid references public.sections (id) on delete cascade,
  semester                  smallint check (semester between 1 and 8),
  created_by                uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  created_by_name           text,
  time_per_question_sec     integer check (time_per_question_sec is null or time_per_question_sec between 5 and 600),
  total_time_sec            integer check (total_time_sec is null or total_time_sec between 30 and 14400),
  scoring_mode              text not null default 'accuracy_plus_speed'
                              check (scoring_mode in ('accuracy', 'accuracy_plus_speed')),
  question_pool_serve_count integer check (question_pool_serve_count is null or question_pool_serve_count >= 1),
  shuffle_questions         boolean not null default true,
  shuffle_options           boolean not null default true,
  status                    text not null default 'draft'
                              check (status in ('draft', 'live', 'closed')),
  show_leaderboard          boolean not null default true,
  release_answers           boolean not null default true,
  strict_mode               boolean not null default true,
  ai_debrief_json           jsonb,
  live_question_index       integer not null default 0 check (live_question_index >= 0),
  live_question_started_at  timestamptz,
  starts_at                 timestamptz,
  ends_at                   timestamptz,
  created_at                timestamptz not null default now(),
  check (num_nonnulls(assignment_id, section_id, semester) <= 1),
  check (ends_at is null or starts_at is null or ends_at > starts_at)
);

create index if not exists quizzes_created_by_idx on public.quizzes (created_by, created_at desc);
create index if not exists quizzes_status_idx on public.quizzes (status, created_at desc);
create index if not exists quizzes_assignment_id_idx on public.quizzes (assignment_id);
create index if not exists quizzes_section_id_idx on public.quizzes (section_id);

create table if not exists public.quiz_questions (
  id                      uuid primary key default gen_random_uuid(),
  quiz_id                 uuid not null references public.quizzes (id) on delete cascade,
  position                integer not null check (position >= 1),
  prompt                  text not null check (length(btrim(prompt)) between 1 and 2000),
  options                 jsonb not null
                            check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) = 4),
  correct_index           smallint not null check (correct_index between 0 and 3),
  topic_tag               text not null default 'General' check (length(btrim(topic_tag)) between 1 and 120),
  explanation             text not null default '',
  distractor_explanations jsonb not null default '["","","",""]'::jsonb
                            check (jsonb_typeof(distractor_explanations) = 'array'
                                   and jsonb_array_length(distractor_explanations) = 4),
  points                  integer not null default 100 check (points between 1 and 10000),
  unique (quiz_id, position)
);

create index if not exists quiz_questions_quiz_id_idx on public.quiz_questions (quiz_id, position);

create table if not exists public.quiz_attempts (
  id             uuid primary key default gen_random_uuid(),
  quiz_id        uuid not null references public.quizzes (id) on delete cascade,
  student_id     uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  attempt_no     integer not null default 1 check (attempt_no >= 1),
  status         text not null default 'in_progress'
                   check (status in ('in_progress', 'submitted', 'locked_violation')),
  question_order jsonb not null default '[]'::jsonb,
  option_orders  jsonb not null default '{}'::jsonb,
  score          numeric(10,2) not null default 0,
  max_score      numeric(10,2) not null default 0,
  correct_count  integer not null default 0,
  answered_count integer not null default 0,
  violation_type text check (violation_type is null or violation_type in ('tab_switch', 'window_blur', 'copy_attempt', 'fullscreen_exit')),
  violated_at    timestamptz,
  started_at     timestamptz not null default now(),
  finished_at    timestamptz,
  unique (quiz_id, student_id, attempt_no)
);

create index if not exists quiz_attempts_quiz_id_idx on public.quiz_attempts (quiz_id, status);
create index if not exists quiz_attempts_student_id_idx on public.quiz_attempts (student_id, started_at desc);

create table if not exists public.quiz_answers (
  id               uuid primary key default gen_random_uuid(),
  attempt_id       uuid not null references public.quiz_attempts (id) on delete cascade,
  question_id      uuid not null references public.quiz_questions (id) on delete cascade,
  selected_index   smallint not null check (selected_index between 0 and 3),
  displayed_index  smallint check (displayed_index between 0 and 3),
  confidence_level text not null default 'unsure'
                     check (confidence_level in ('guessing', 'unsure', 'sure')),
  is_correct       boolean not null,
  points_awarded   numeric(10,2) not null default 0,
  time_ms          integer not null default 0 check (time_ms >= 0),
  answered_at      timestamptz not null default now(),
  unique (attempt_id, question_id)
);

create index if not exists quiz_answers_attempt_id_idx on public.quiz_answers (attempt_id);
create index if not exists quiz_answers_question_id_idx on public.quiz_answers (question_id);

create table if not exists public.quiz_retry_requests (
  id          uuid primary key default gen_random_uuid(),
  quiz_id     uuid not null references public.quizzes (id) on delete cascade,
  attempt_id  uuid not null unique references public.quiz_attempts (id) on delete cascade,
  student_id  uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  reason      text not null check (length(btrim(reason)) between 3 and 1000),
  status      text not null default 'pending'
                check (status in ('pending', 'approved', 'rejected')),
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  review_note text,
  created_at  timestamptz not null default now()
);

create index if not exists quiz_retry_requests_status_idx on public.quiz_retry_requests (status, created_at);
create index if not exists quiz_retry_requests_quiz_id_idx on public.quiz_retry_requests (quiz_id);

create table if not exists public.quiz_live_pulses (
  id          uuid primary key default gen_random_uuid(),
  quiz_id     uuid not null references public.quizzes (id) on delete cascade,
  question_id uuid not null references public.quiz_questions (id) on delete cascade,
  student_id  uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  pulse_type  text not null default 'need_explanation'
                check (pulse_type in ('need_explanation')),
  created_at  timestamptz not null default now(),
  unique (quiz_id, question_id, student_id)
);

create index if not exists quiz_live_pulses_quiz_q_idx on public.quiz_live_pulses (quiz_id, question_id);


-- ------------------------------------------------------------
-- 2. Triggers for honest metadata.
-- ------------------------------------------------------------
create or replace function public.stamp_quiz()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    new.created_by := old.created_by;
    new.created_by_name := old.created_by_name;
    new.created_at := old.created_at;
  else
    select full_name into new.created_by_name from public.profiles where id = new.created_by;
  end if;

  new.target_scope := case
    when new.assignment_id is not null then 'class'
    when new.section_id is not null then 'section'
    when new.semester is not null then 'semester'
    else 'department'
  end;
  return new;
end;
$$;

drop trigger if exists quizzes_stamp on public.quizzes;
create trigger quizzes_stamp
  before insert or update on public.quizzes
  for each row execute function public.stamp_quiz();

create or replace function public.check_quiz_retry_request()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_att public.quiz_attempts%rowtype;
begin
  select * into v_att from public.quiz_attempts where id = new.attempt_id;
  if not found then
    raise exception 'Attempt not found.';
  end if;
  if v_att.student_id <> new.student_id or v_att.quiz_id <> new.quiz_id then
    raise exception 'Retry request does not match your attempt.';
  end if;
  if v_att.status <> 'locked_violation' then
    raise exception 'Only a locked violation attempt can request a retry.';
  end if;
  return new;
end;
$$;

drop trigger if exists quiz_retry_requests_check on public.quiz_retry_requests;
create trigger quiz_retry_requests_check
  before insert on public.quiz_retry_requests
  for each row execute function public.check_quiz_retry_request();

revoke all on function public.stamp_quiz(), public.check_quiz_retry_request() from public, anon, authenticated;


-- ------------------------------------------------------------
-- 3. Authorization helper functions.
-- ------------------------------------------------------------
create or replace function public.quiz_is_for_me(
  p_assignment_id uuid,
  p_section_id uuid,
  p_semester smallint
)
returns boolean language sql stable security definer set search_path = public as $$
  select case
    when public.is_staff() then true
    when p_assignment_id is not null then public.studies_in_class(p_assignment_id)
    when p_section_id is not null then public.studies_in_section(p_section_id)
    when p_semester is not null then exists (
      select 1
        from public.section_students ss
        join public.sections s on s.id = ss.section_id
        join public.academic_terms t on t.id = s.term_id
       where ss.student_id = auth.uid()
         and t.is_current
         and s.semester = p_semester
    )
    else true
  end;
$$;

create or replace function public.can_manage_quiz(p_quiz_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.quizzes q
     where q.id = p_quiz_id
       and (
         q.created_by = auth.uid()
         or public.sees_department()
         or (q.assignment_id is not null and public.teaches_assignment(q.assignment_id))
       )
  );
$$;

revoke all on function public.quiz_is_for_me(uuid, uuid, smallint), public.can_manage_quiz(uuid) from public, anon;
grant execute on function public.quiz_is_for_me(uuid, uuid, smallint), public.can_manage_quiz(uuid) to authenticated;


-- ------------------------------------------------------------
-- 4. Row-Level Security.
-- ------------------------------------------------------------

-- quizzes: staff read all quizzes; eligible students read live/closed only.
alter table public.quizzes enable row level security;

drop policy if exists "staff or eligible student reads quizzes" on public.quizzes;
create policy "staff or eligible student reads quizzes" on public.quizzes for select
  using (
    (select public.is_staff())
    or (
      status in ('live', 'closed')
      and public.quiz_is_for_me(assignment_id, section_id, semester)
    )
  );

drop policy if exists "staff creates quizzes in own name" on public.quizzes;
create policy "staff creates quizzes in own name" on public.quizzes for insert
  with check ((select public.is_staff()) and created_by = (select auth.uid()));

drop policy if exists "creator or department updates quizzes" on public.quizzes;
create policy "creator or department updates quizzes" on public.quizzes for update
  using (public.can_manage_quiz(id))
  with check (public.can_manage_quiz(id));

drop policy if exists "creator or department deletes quizzes" on public.quizzes;
create policy "creator or department deletes quizzes" on public.quizzes for delete
  using (public.can_manage_quiz(id));

revoke all on public.quizzes from anon;
grant select, insert, update, delete on public.quizzes to authenticated;

-- quiz_questions: STRICTLY staff/managers only — students read sanitized data via RPCs.
alter table public.quiz_questions enable row level security;

drop policy if exists "managers manage quiz questions" on public.quiz_questions;
drop policy if exists "staff reads quiz questions" on public.quiz_questions;
drop policy if exists "managers insert quiz questions" on public.quiz_questions;
drop policy if exists "managers update quiz questions" on public.quiz_questions;
drop policy if exists "managers delete quiz questions" on public.quiz_questions;

create policy "staff reads quiz questions" on public.quiz_questions for select
  using ((select public.is_staff()));

create policy "managers insert quiz questions" on public.quiz_questions for insert
  with check (public.can_manage_quiz(quiz_id));

create policy "managers update quiz questions" on public.quiz_questions for update
  using (public.can_manage_quiz(quiz_id))
  with check (public.can_manage_quiz(quiz_id));

create policy "managers delete quiz questions" on public.quiz_questions for delete
  using (public.can_manage_quiz(quiz_id));

revoke all on public.quiz_questions from anon;
grant select, insert, update, delete on public.quiz_questions to authenticated;

-- quiz_attempts: students read own; managers/mentors/department read. Writes via RPC only.
alter table public.quiz_attempts enable row level security;

drop policy if exists "student reads own attempts" on public.quiz_attempts;
drop policy if exists "managers or mentors read attempts" on public.quiz_attempts;
drop policy if exists "read own or managed quiz attempts" on public.quiz_attempts;
create policy "read own or managed quiz attempts" on public.quiz_attempts for select
  using (
    student_id = (select auth.uid())
    or public.can_manage_quiz(quiz_id)
    or public.mentors(student_id)
    or (select public.sees_department())
  );

revoke all on public.quiz_attempts from anon;
grant select on public.quiz_attempts to authenticated;

-- quiz_answers: managers/mentors/department read; students read own ONLY after submission + release_answers.
-- All writes happen inside submit_quiz_answer() RPC.
alter table public.quiz_answers enable row level security;

drop policy if exists "student reads released submitted answers" on public.quiz_answers;
drop policy if exists "managers or mentors read quiz answers" on public.quiz_answers;
drop policy if exists "read released own or managed quiz answers" on public.quiz_answers;
create policy "read released own or managed quiz answers" on public.quiz_answers for select
  using (
    exists (
      select 1
        from public.quiz_attempts a
        join public.quizzes q on q.id = a.quiz_id
       where a.id = attempt_id
         and (
           (a.student_id = (select auth.uid()) and a.status = 'submitted' and q.release_answers)
           or public.can_manage_quiz(a.quiz_id)
           or public.mentors(a.student_id)
           or (select public.sees_department())
         )
    )
  );

revoke all on public.quiz_answers from anon;
grant select on public.quiz_answers to authenticated;

-- quiz_retry_requests: students insert & read own; managers read & decide via RPC.
alter table public.quiz_retry_requests enable row level security;

drop policy if exists "student reads own retry requests" on public.quiz_retry_requests;
drop policy if exists "managers read retry requests" on public.quiz_retry_requests;
drop policy if exists "read own or managed retry requests" on public.quiz_retry_requests;
create policy "read own or managed retry requests" on public.quiz_retry_requests for select
  using (
    student_id = (select auth.uid())
    or public.can_manage_quiz(quiz_id)
    or (select public.sees_department())
  );

drop policy if exists "student inserts own retry request" on public.quiz_retry_requests;
create policy "student inserts own retry request" on public.quiz_retry_requests for insert
  with check (
    student_id = (select auth.uid())
    and status = 'pending'
    and reviewed_by is null
    and reviewed_at is null
  );

revoke all on public.quiz_retry_requests from anon;
grant select, insert on public.quiz_retry_requests to authenticated;

-- quiz_live_pulses: students insert own; student or managers read pulses.
alter table public.quiz_live_pulses enable row level security;

drop policy if exists "student sends and reads own pulses" on public.quiz_live_pulses;
drop policy if exists "managers read quiz pulses" on public.quiz_live_pulses;
drop policy if exists "read own or managed quiz pulses" on public.quiz_live_pulses;
drop policy if exists "student sends quiz pulse" on public.quiz_live_pulses;

create policy "read own or managed quiz pulses" on public.quiz_live_pulses for select
  using (
    student_id = (select auth.uid())
    or public.can_manage_quiz(quiz_id)
    or (select public.sees_department())
  );

create policy "student sends quiz pulse" on public.quiz_live_pulses for insert
  with check (
    student_id = (select auth.uid())
    and exists (
      select 1 from public.quizzes q
       where q.id = quiz_id
         and q.status = 'live'
         and public.quiz_is_for_me(q.assignment_id, q.section_id, q.semester)
    )
  );

revoke all on public.quiz_live_pulses from anon;
grant select, insert on public.quiz_live_pulses to authenticated;


-- ------------------------------------------------------------
-- 5. Server-side Quiz Runner, Grading & Analytics RPCs.
-- ------------------------------------------------------------

-- Helper: shuffle an integer array using random()
create or replace function private.shuffled_option_order(p_shuffle boolean)
returns jsonb language sql volatile as $$
  select case
    when not p_shuffle then '[0, 1, 2, 3]'::jsonb
    else (
      select jsonb_agg(i order by random())
        from generate_series(0, 3) as i
    )
  end;
$$;
revoke all on function private.shuffled_option_order(boolean) from public, anon, authenticated;

-- Helper: sanitize questions for an attempt WITHOUT correct_index or explanations.
create or replace function private.build_sanitized_questions(
  p_quiz_id uuid,
  p_question_order jsonb,
  p_option_orders jsonb
)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', q.id,
      'position', ord.pos,
      'prompt', q.prompt,
      'topic_tag', q.topic_tag,
      'points', q.points,
      'options', (
        select jsonb_agg(q.options -> ((p_option_orders -> q.id::text) ->> opt_pos)::int order by opt_pos)
          from generate_series(0, 3) as opt_pos
      )
    ) order by ord.pos
  ), '[]'::jsonb)
  from jsonb_array_elements_text(p_question_order) with ordinality as ord(qid, pos)
  join public.quiz_questions q on q.id = ord.qid::uuid and q.quiz_id = p_quiz_id;
$$;
revoke all on function private.build_sanitized_questions(uuid, jsonb, jsonb) from public, anon, authenticated;

-- 5a. Start or resume a quiz attempt (no answer keys returned).
create or replace function public.start_quiz_attempt(p_quiz_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid        uuid := auth.uid();
  v_quiz       public.quizzes%rowtype;
  v_last       public.quiz_attempts%rowtype;
  v_retry      public.quiz_retry_requests%rowtype;
  v_attempt    public.quiz_attempts%rowtype;
  v_q_order    jsonb;
  v_opt_orders jsonb;
  v_max_score  numeric(10,2);
  v_answered   jsonb;
  v_next_no    integer := 1;
begin
  if v_uid is null then
    raise exception 'Sign in required.';
  end if;

  select * into v_quiz from public.quizzes where id = p_quiz_id;
  if not found then
    raise exception 'Quiz not found.';
  end if;
  if v_quiz.status <> 'live' then
    raise exception 'This quiz is not currently open.';
  end if;
  if v_quiz.starts_at is not null and now() < v_quiz.starts_at then
    raise exception 'This quiz has not started yet.';
  end if;
  if not public.quiz_is_for_me(v_quiz.assignment_id, v_quiz.section_id, v_quiz.semester) then
    raise exception 'You are not eligible for this quiz.';
  end if;

  select * into v_last
    from public.quiz_attempts
   where quiz_id = p_quiz_id and student_id = v_uid
   order by attempt_no desc
   limit 1
   for update;

  if found then
    if v_last.status = 'in_progress' then
      -- Auto-finalize cleanly (without raising, so the status update commits) if time elapsed.
      if (v_quiz.total_time_sec is not null
          and now() > v_last.started_at + make_interval(secs => v_quiz.total_time_sec + 5))
         or (v_quiz.ends_at is not null and now() > v_quiz.ends_at + interval '5 seconds') then
        update public.quiz_attempts
           set status = 'submitted',
               finished_at = coalesce(
                 finished_at,
                 least(
                   coalesce(v_quiz.ends_at, now()),
                   case when v_quiz.total_time_sec is not null
                        then v_last.started_at + make_interval(secs => v_quiz.total_time_sec)
                        else now() end
                 )
               )
         where id = v_last.id
         returning * into v_last;
        return jsonb_build_object(
          'expired', true,
          'attempt', jsonb_build_object(
            'id', v_last.id,
            'attempt_no', v_last.attempt_no,
            'status', v_last.status,
            'score', v_last.score,
            'max_score', v_last.max_score,
            'correct_count', v_last.correct_count,
            'answered_count', v_last.answered_count,
            'total_served', jsonb_array_length(v_last.question_order)
          )
        );
      end if;

      select coalesce(jsonb_agg(question_id::text), '[]'::jsonb) into v_answered
        from public.quiz_answers where attempt_id = v_last.id;

      return jsonb_build_object(
        'attempt', jsonb_build_object(
          'id', v_last.id,
          'attempt_no', v_last.attempt_no,
          'status', v_last.status,
          'started_at', v_last.started_at,
          'server_now', now(),
          'answered_count', v_last.answered_count,
          'max_score', v_last.max_score,
          'answered_question_ids', v_answered
        ),
        'quiz', jsonb_build_object(
          'id', v_quiz.id,
          'title', v_quiz.title,
          'topic', v_quiz.topic,
          'delivery_mode', v_quiz.delivery_mode,
          'scoring_mode', v_quiz.scoring_mode,
          'time_per_question_sec', v_quiz.time_per_question_sec,
          'total_time_sec', v_quiz.total_time_sec,
          'strict_mode', v_quiz.strict_mode,
          'show_leaderboard', v_quiz.show_leaderboard,
          'release_answers', v_quiz.release_answers,
          'ends_at', v_quiz.ends_at
        ),
        'questions', private.build_sanitized_questions(p_quiz_id, v_last.question_order, v_last.option_orders)
      );
    elsif v_last.status = 'submitted' then
      raise exception 'You have already completed this quiz.';
    elsif v_last.status = 'locked_violation' then
      select * into v_retry
        from public.quiz_retry_requests
       where attempt_id = v_last.id;

      if not found then
        raise exception 'Quiz locked due to violation (%). Request retry permission from your teacher.', coalesce(v_last.violation_type, 'rule violation');
      elsif v_retry.status = 'pending' then
        raise exception 'Your retry request is pending teacher approval.';
      elsif v_retry.status = 'rejected' then
        raise exception 'Your retry request was declined by your teacher.';
      end if;

      -- Approved: start next attempt.
      v_next_no := v_last.attempt_no + 1;
    end if;
  end if;

  if v_quiz.ends_at is not null and now() > v_quiz.ends_at then
    raise exception 'This quiz window has ended.';
  end if;

  with picked as (
    select id, points,
           row_number() over (
             order by case when v_quiz.shuffle_questions then random() else position::double precision end,
                      position asc
           ) as rn
      from public.quiz_questions
     where quiz_id = p_quiz_id
  ),
  bounded as (
    select id, points, rn
      from picked
     where v_quiz.question_pool_serve_count is null or rn <= v_quiz.question_pool_serve_count
  )
  select coalesce(jsonb_agg(id::text order by rn), '[]'::jsonb),
         coalesce(jsonb_object_agg(id::text, private.shuffled_option_order(v_quiz.shuffle_options)), '{}'::jsonb),
         coalesce(sum(points), 0)
    into v_q_order, v_opt_orders, v_max_score
    from bounded;

  if jsonb_array_length(v_q_order) = 0 then
    raise exception 'This quiz has no questions yet.';
  end if;

  insert into public.quiz_attempts (
    quiz_id, student_id, attempt_no, status, question_order, option_orders, max_score
  ) values (
    p_quiz_id, v_uid, v_next_no, 'in_progress', v_q_order, v_opt_orders, v_max_score
  )
  returning * into v_attempt;

  return jsonb_build_object(
    'attempt', jsonb_build_object(
      'id', v_attempt.id,
      'attempt_no', v_attempt.attempt_no,
      'status', v_attempt.status,
      'started_at', v_attempt.started_at,
      'server_now', now(),
      'answered_count', 0,
      'max_score', v_attempt.max_score,
      'answered_question_ids', '[]'::jsonb
    ),
    'quiz', jsonb_build_object(
      'id', v_quiz.id,
      'title', v_quiz.title,
      'topic', v_quiz.topic,
      'delivery_mode', v_quiz.delivery_mode,
      'scoring_mode', v_quiz.scoring_mode,
      'time_per_question_sec', v_quiz.time_per_question_sec,
      'total_time_sec', v_quiz.total_time_sec,
      'strict_mode', v_quiz.strict_mode,
      'show_leaderboard', v_quiz.show_leaderboard,
      'release_answers', v_quiz.release_answers,
      'ends_at', v_quiz.ends_at
    ),
    'questions', private.build_sanitized_questions(p_quiz_id, v_attempt.question_order, v_attempt.option_orders)
  );
end;
$$;

-- 5b. Submit & grade one answer server-side.
create or replace function public.submit_quiz_answer(
  p_attempt_id uuid,
  p_question_id uuid,
  p_displayed_index integer,
  p_confidence_level text,
  p_time_ms integer
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid        uuid := auth.uid();
  v_att        public.quiz_attempts%rowtype;
  v_quiz       public.quizzes%rowtype;
  v_q          public.quiz_questions%rowtype;
  v_canonical  smallint;
  v_is_correct boolean;
  v_points     numeric(10,2);
  v_ref_sec    numeric;
  v_speed      numeric;
  v_clamped_ms integer := greatest(0, least(coalesce(p_time_ms, 0), 3600000));
  v_answered   integer;
  v_correct    integer;
  v_score      numeric(10,2);
begin
  if v_uid is null then raise exception 'Sign in required.'; end if;
  if p_displayed_index is null or p_displayed_index < 0 or p_displayed_index > 3 then
    raise exception 'Invalid option selected.';
  end if;
  if p_confidence_level not in ('guessing', 'unsure', 'sure') then
    raise exception 'Invalid confidence level.';
  end if;

  select * into v_att
    from public.quiz_attempts
   where id = p_attempt_id and student_id = v_uid
   for update;

  if not found then raise exception 'Attempt not found.'; end if;
  if v_att.status <> 'in_progress' then
    raise exception 'This attempt is no longer active (%).', v_att.status;
  end if;

  select * into v_quiz from public.quizzes where id = v_att.quiz_id;
  if v_quiz.status <> 'live' then
    raise exception 'This quiz has been closed.';
  end if;
  if v_quiz.ends_at is not null and now() > v_quiz.ends_at + interval '10 seconds' then
    raise exception 'The quiz deadline has passed.';
  end if;
  if v_quiz.total_time_sec is not null
     and now() > v_att.started_at + make_interval(secs => v_quiz.total_time_sec + 10) then
    raise exception 'Time is up for this attempt.';
  end if;

  if not (v_att.question_order ? p_question_id::text) then
    raise exception 'Question does not belong to this attempt.';
  end if;

  v_canonical := ((v_att.option_orders -> p_question_id::text) ->> p_displayed_index)::smallint;
  if v_canonical is null or v_canonical < 0 or v_canonical > 3 then
    raise exception 'Invalid option mapping.';
  end if;

  select * into v_q from public.quiz_questions
   where id = p_question_id and quiz_id = v_att.quiz_id;
  if not found then raise exception 'Question not found.'; end if;

  v_is_correct := (v_canonical = v_q.correct_index);

  if not v_is_correct then
    v_points := 0;
  elsif v_quiz.scoring_mode = 'accuracy' then
    v_points := v_q.points;
  else
    -- Speed bonus scaled cleanly within 60%..100% of q.points so max_score never drifts.
    v_ref_sec := coalesce(v_quiz.time_per_question_sec, 60)::numeric;
    v_speed := greatest(0::numeric, least(1::numeric, 1.0 - (v_clamped_ms::numeric / 1000.0) / v_ref_sec));
    v_points := round(v_q.points * (0.6 + 0.4 * v_speed), 2);
  end if;

  -- Idempotent on network retry: do not fail or double-score on duplicate submission.
  insert into public.quiz_answers (
    attempt_id, question_id, selected_index, displayed_index,
    confidence_level, is_correct, points_awarded, time_ms
  ) values (
    p_attempt_id, p_question_id, v_canonical, p_displayed_index,
    p_confidence_level, v_is_correct, v_points, v_clamped_ms
  )
  on conflict (attempt_id, question_id) do nothing;

  select count(*)::integer,
         count(*) filter (where is_correct)::integer,
         coalesce(sum(points_awarded), 0)
    into v_answered, v_correct, v_score
    from public.quiz_answers
   where attempt_id = p_attempt_id;

  update public.quiz_attempts
     set answered_count = v_answered,
         correct_count = v_correct,
         score = v_score
   where id = p_attempt_id;

  -- Return acknowledgement only; never reveal is_correct during active attempt.
  return jsonb_build_object(
    'ok', true,
    'question_id', p_question_id,
    'answered_count', v_answered
  );
end;
$$;

-- 5c. Immediately lock an attempt on anti-cheat violation.
create or replace function public.report_quiz_violation(
  p_attempt_id uuid,
  p_violation_type text
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_att public.quiz_attempts%rowtype;
begin
  if v_uid is null then raise exception 'Sign in required.'; end if;
  if p_violation_type not in ('tab_switch', 'window_blur', 'copy_attempt', 'fullscreen_exit') then
    raise exception 'Invalid violation type.';
  end if;

  select * into v_att
    from public.quiz_attempts
   where id = p_attempt_id and student_id = v_uid
   for update;

  if not found then raise exception 'Attempt not found.'; end if;

  if v_att.status = 'in_progress' then
    update public.quiz_attempts
       set status = 'locked_violation',
           violation_type = p_violation_type,
           violated_at = now(),
           finished_at = now(),
           score = 0
     where id = p_attempt_id
     returning * into v_att;
  end if;

  return jsonb_build_object(
    'attempt_id', v_att.id,
    'status', v_att.status,
    'violation_type', v_att.violation_type,
    'violated_at', v_att.violated_at
  );
end;
$$;

-- 5d. Finalize an attempt cleanly.
create or replace function public.finish_quiz_attempt(p_attempt_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid      uuid := auth.uid();
  v_att      public.quiz_attempts%rowtype;
  v_answered integer;
  v_correct  integer;
  v_score    numeric(10,2);
begin
  if v_uid is null then raise exception 'Sign in required.'; end if;

  select * into v_att
    from public.quiz_attempts
   where id = p_attempt_id and student_id = v_uid
   for update;

  if not found then raise exception 'Attempt not found.'; end if;
  if v_att.status = 'locked_violation' then
    raise exception 'Attempt is locked due to a violation and cannot be submitted.';
  end if;

  if v_att.status = 'in_progress' then
    select count(*)::integer,
           count(*) filter (where is_correct)::integer,
           coalesce(sum(points_awarded), 0)
      into v_answered, v_correct, v_score
      from public.quiz_answers
     where attempt_id = p_attempt_id;

    update public.quiz_attempts
       set status = 'submitted',
           answered_count = v_answered,
           correct_count = v_correct,
           score = v_score,
           finished_at = now()
     where id = p_attempt_id
     returning * into v_att;
  end if;

  return jsonb_build_object(
    'attempt_id', v_att.id,
    'status', v_att.status,
    'score', v_att.score,
    'max_score', v_att.max_score,
    'correct_count', v_att.correct_count,
    'answered_count', v_att.answered_count,
    'total_served', jsonb_array_length(v_att.question_order)
  );
end;
$$;

-- 5e. Teacher / admin / HOD approves or rejects a retry request.
create or replace function public.approve_or_reject_quiz_retry(
  p_request_id uuid,
  p_decision text,
  p_review_note text default null
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_req public.quiz_retry_requests%rowtype;
begin
  if v_uid is null then raise exception 'Sign in required.'; end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'Decision must be approved or rejected.';
  end if;

  select * into v_req
    from public.quiz_retry_requests
   where id = p_request_id
   for update;

  if not found then raise exception 'Retry request not found.'; end if;
  if not public.can_manage_quiz(v_req.quiz_id) and not public.sees_department() then
    raise exception 'You cannot decide retry requests for this quiz.' using errcode = '42501';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'This request has already been decided (%).', v_req.status;
  end if;

  update public.quiz_retry_requests
     set status = p_decision,
         reviewed_by = v_uid,
         reviewed_at = now(),
         review_note = nullif(btrim(p_review_note), '')
   where id = p_request_id
   returning * into v_req;

  return jsonb_build_object(
    'id', v_req.id,
    'status', v_req.status,
    'reviewed_at', v_req.reviewed_at
  );
end;
$$;

-- 5f. Ranked leaderboard (one latest/best attempt per student).
create or replace function public.quiz_leaderboard(p_quiz_id uuid)
returns table (
  rank           bigint,
  attempt_id     uuid,
  student_id     uuid,
  full_name      text,
  usn            text,
  attempt_no     integer,
  status         text,
  score          numeric,
  max_score      numeric,
  accuracy_pct   numeric,
  correct_count  integer,
  answered_count integer,
  total_served   integer,
  duration_sec   integer,
  is_me          boolean
)
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid  uuid := auth.uid();
  v_quiz public.quizzes%rowtype;
begin
  if v_uid is null then raise exception 'Sign in required.'; end if;
  select * into v_quiz from public.quizzes where id = p_quiz_id;
  if not found then raise exception 'Quiz not found.'; end if;

  if not public.can_manage_quiz(p_quiz_id) and not public.sees_department() then
    if not (v_quiz.show_leaderboard
            and v_quiz.status in ('live', 'closed')
            and public.quiz_is_for_me(v_quiz.assignment_id, v_quiz.section_id, v_quiz.semester)) then
      raise exception 'Leaderboard is not available.' using errcode = '42501';
    end if;
  end if;

  return query
  with latest as (
    select distinct on (a.student_id)
           a.*,
           jsonb_array_length(a.question_order)::integer as served_cnt
      from public.quiz_attempts a
     where a.quiz_id = p_quiz_id
     order by a.student_id,
              case a.status when 'submitted' then 0 when 'in_progress' then 1 else 2 end,
              a.attempt_no desc
  ),
  ranked as (
    select case when public.can_manage_quiz(p_quiz_id) or public.sees_department() or l.student_id = v_uid
                then l.id else null end as attempt_id,
           l.student_id,
           p.full_name,
           p.usn,
           l.attempt_no,
           l.status,
           l.score,
           l.max_score,
           case when l.served_cnt > 0
                then round((100.0 * l.correct_count) / l.served_cnt, 1)
                else 0::numeric end as accuracy_pct,
           l.correct_count,
           l.answered_count,
           l.served_cnt,
           coalesce(extract(epoch from (coalesce(l.finished_at, now()) - l.started_at))::integer, 0) as duration_sec,
           (l.student_id = v_uid) as is_me
      from latest l
      join public.profiles p on p.id = l.student_id
  )
  select row_number() over (
           order by case when r.status = 'submitted' then 0 else 1 end,
                    r.score desc,
                    r.correct_count desc,
                    r.answered_count desc,
                    r.duration_sec asc
         ) as rank,
         r.*
    from ranked r
   order by rank;
end;
$$;

-- 5g. Per-student weak areas & Confidence Misconception Matrix.
create or replace function public.student_quiz_weak_areas(
  p_quiz_id uuid,
  p_student_id uuid default auth.uid()
)
returns table (
  topic_tag              text,
  total_questions        integer,
  answered_count         integer,
  correct_count          integer,
  accuracy_pct           numeric,
  dangerous_blind_spots  integer,
  lucky_guesses          integer,
  mastered               integer,
  needs_review           integer
)
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid   uuid := auth.uid();
  v_staff boolean;
  v_att   public.quiz_attempts%rowtype;
begin
  if v_uid is null then raise exception 'Sign in required.'; end if;
  if p_student_id is null then raise exception 'Student id required.'; end if;
  v_staff := public.can_manage_quiz(p_quiz_id) or public.sees_department() or public.mentors(p_student_id);
  if p_student_id <> v_uid and not v_staff then
    raise exception 'Not permitted to view this student''s weak areas.' using errcode = '42501';
  end if;

  select * into v_att
    from public.quiz_attempts a
   where a.quiz_id = p_quiz_id and a.student_id = p_student_id
   order by case a.status when 'submitted' then 0 else 1 end, a.attempt_no desc
   limit 1;

  if not found then
    return;
  end if;

  -- Students cannot inspect weak areas / answer correctness until submitted.
  if p_student_id = v_uid and not v_staff and v_att.status <> 'submitted' then
    raise exception 'Complete and submit the quiz first.';
  end if;

  return query
  with served as (
    select q.id as question_id,
           q.topic_tag,
           ans.confidence_level,
           ans.is_correct
      from jsonb_array_elements_text(v_att.question_order) as ord(qid)
      join public.quiz_questions q on q.id = ord.qid::uuid and q.quiz_id = p_quiz_id
      left join public.quiz_answers ans on ans.attempt_id = v_att.id and ans.question_id = q.id
  )
  select s.topic_tag,
         count(*)::integer as total_questions,
         count(s.is_correct)::integer as answered_count,
         count(*) filter (where s.is_correct is true)::integer as correct_count,
         round((100.0 * count(*) filter (where s.is_correct is true)) / greatest(1, count(*)), 1) as accuracy_pct,
         count(*) filter (where s.confidence_level = 'sure' and s.is_correct is false)::integer as dangerous_blind_spots,
         count(*) filter (where s.confidence_level = 'guessing' and s.is_correct is true)::integer as lucky_guesses,
         count(*) filter (where s.confidence_level = 'sure' and s.is_correct is true)::integer as mastered,
         count(*) filter (
           where s.is_correct is null
              or s.confidence_level = 'unsure'
              or (s.confidence_level = 'guessing' and s.is_correct is false)
         )::integer as needs_review
    from served s
   group by s.topic_tag
   order by accuracy_pct asc, dangerous_blind_spots desc, s.topic_tag asc;
end;
$$;

-- 5h. Post-quiz review payload (with distractor explanations & misconception tags).
create or replace function public.get_quiz_attempt_review(p_attempt_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_uid     uuid := auth.uid();
  v_att     public.quiz_attempts%rowtype;
  v_quiz    public.quizzes%rowtype;
  v_stu     record;
  v_staff   boolean;
  v_items   jsonb;
begin
  if v_uid is null then raise exception 'Sign in required.'; end if;
  select * into v_att from public.quiz_attempts where id = p_attempt_id;
  if not found then raise exception 'Attempt not found.'; end if;
  select * into v_quiz from public.quizzes where id = v_att.quiz_id;
  select full_name, usn into v_stu from public.profiles where id = v_att.student_id;

  v_staff := public.can_manage_quiz(v_quiz.id) or public.sees_department() or public.mentors(v_att.student_id);
  if v_att.student_id <> v_uid and not v_staff then
    raise exception 'Not permitted to view this attempt.' using errcode = '42501';
  end if;
  if not v_staff then
    if v_att.status <> 'submitted' then
      raise exception 'Submit the quiz before reviewing answers.';
    end if;
    if not v_quiz.release_answers then
      return jsonb_build_object(
        'attempt', jsonb_build_object(
          'id', v_att.id, 'status', v_att.status, 'score', v_att.score,
          'max_score', v_att.max_score, 'correct_count', v_att.correct_count,
          'answered_count', v_att.answered_count
        ),
        'released', false,
        'items', '[]'::jsonb
      );
    end if;
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'position', ord.pos,
      'question_id', q.id,
      'prompt', q.prompt,
      'topic_tag', q.topic_tag,
      'options', q.options,
      'correct_index', q.correct_index,
      'selected_index', ans.selected_index,
      'confidence_level', ans.confidence_level,
      'is_correct', coalesce(ans.is_correct, false),
      'points', q.points,
      'points_awarded', coalesce(ans.points_awarded, 0),
      'time_ms', ans.time_ms,
      'explanation', q.explanation,
      'distractor_explanations', q.distractor_explanations,
      'quadrant', case
        when ans.id is null then 'needs_review'
        when ans.confidence_level = 'sure' and not ans.is_correct then 'dangerous_blind_spot'
        when ans.confidence_level = 'guessing' and ans.is_correct then 'lucky_guess'
        when ans.confidence_level = 'sure' and ans.is_correct then 'mastered'
        else 'needs_review'
      end
    ) order by ord.pos
  ), '[]'::jsonb)
  into v_items
  from jsonb_array_elements_text(v_att.question_order) with ordinality as ord(qid, pos)
  join public.quiz_questions q on q.id = ord.qid::uuid and q.quiz_id = v_quiz.id
  left join public.quiz_answers ans on ans.attempt_id = v_att.id and ans.question_id = q.id;

  return jsonb_build_object(
    'attempt', jsonb_build_object(
      'id', v_att.id,
      'quiz_id', v_att.quiz_id,
      'student_id', v_att.student_id,
      'student_name', v_stu.full_name,
      'student_usn', v_stu.usn,
      'attempt_no', v_att.attempt_no,
      'status', v_att.status,
      'score', v_att.score,
      'max_score', v_att.max_score,
      'correct_count', v_att.correct_count,
      'answered_count', v_att.answered_count,
      'violation_type', v_att.violation_type,
      'started_at', v_att.started_at,
      'finished_at', v_att.finished_at
    ),
    'released', true,
    'items', v_items
  );
end;
$$;

-- 5i. Teacher per-question analytics + option distractor distribution.
create or replace function public.quiz_question_analytics(p_quiz_id uuid)
returns table (
  question_id       uuid,
  "position"        integer,
  prompt            text,
  topic_tag         text,
  options           jsonb,
  correct_index     smallint,
  total_responses   integer,
  correct_responses integer,
  accuracy_pct      numeric,
  option_counts     jsonb,
  sure_wrong_counts jsonb,
  avg_time_ms       integer
)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in required.'; end if;
  if not public.can_manage_quiz(p_quiz_id) and not public.sees_department() then
    raise exception 'Not permitted to view quiz analytics.' using errcode = '42501';
  end if;

  return query
  with latest_sub as (
    select distinct on (att.student_id) att.id
      from public.quiz_attempts att
     where att.quiz_id = p_quiz_id and att.status = 'submitted'
     order by att.student_id, att.attempt_no desc
  ),
  valid_answers as (
    select ans.*
      from public.quiz_answers ans
      join latest_sub ls on ls.id = ans.attempt_id
  )
  select q.id as question_id,
         q.position,
         q.prompt,
         q.topic_tag,
         q.options,
         q.correct_index,
         count(a.id)::integer as total_responses,
         count(*) filter (where a.is_correct)::integer as correct_responses,
         case when count(a.id) > 0
              then round((100.0 * count(*) filter (where a.is_correct)) / count(a.id), 1)
              else 0::numeric end as accuracy_pct,
         jsonb_build_array(
           count(*) filter (where a.selected_index = 0),
           count(*) filter (where a.selected_index = 1),
           count(*) filter (where a.selected_index = 2),
           count(*) filter (where a.selected_index = 3)
         ) as option_counts,
         jsonb_build_array(
           count(*) filter (where a.selected_index = 0 and not a.is_correct and a.confidence_level = 'sure'),
           count(*) filter (where a.selected_index = 1 and not a.is_correct and a.confidence_level = 'sure'),
           count(*) filter (where a.selected_index = 2 and not a.is_correct and a.confidence_level = 'sure'),
           count(*) filter (where a.selected_index = 3 and not a.is_correct and a.confidence_level = 'sure')
         ) as sure_wrong_counts,
         coalesce(round(avg(a.time_ms))::integer, 0) as avg_time_ms
    from public.quiz_questions q
    left join valid_answers a on a.question_id = q.id
   where q.quiz_id = p_quiz_id
   group by q.id
   order by q.position;
end;
$$;

-- 5j. Safe student quiz list (includes question count without granting SELECT on quiz_questions).
create or replace function public.student_quiz_list()
returns table (
  quiz_id               uuid,
  title                 text,
  topic                 text,
  delivery_mode         text,
  target_scope          text,
  created_by_name       text,
  status                text,
  time_per_question_sec integer,
  total_time_sec        integer,
  scoring_mode          text,
  strict_mode           boolean,
  show_leaderboard      boolean,
  release_answers       boolean,
  starts_at             timestamptz,
  ends_at               timestamptz,
  created_at            timestamptz,
  question_count        integer,
  attempt_id            uuid,
  attempt_no            integer,
  attempt_status        text,
  score                 numeric,
  max_score             numeric,
  correct_count         integer,
  answered_count        integer,
  violation_type        text,
  retry_status          text,
  retry_note            text
)
language sql stable security definer set search_path = public as $$
  select q.id as quiz_id,
         q.title,
         q.topic,
         q.delivery_mode,
         q.target_scope,
         q.created_by_name,
         q.status,
         q.time_per_question_sec,
         q.total_time_sec,
         q.scoring_mode,
         q.strict_mode,
         q.show_leaderboard,
         q.release_answers,
         q.starts_at,
         q.ends_at,
         q.created_at,
         coalesce(q.question_pool_serve_count,
                  (select count(*)::integer from public.quiz_questions qq where qq.quiz_id = q.id)) as question_count,
         att.id as attempt_id,
         att.attempt_no,
         att.status as attempt_status,
         att.score,
         att.max_score,
         att.correct_count,
         att.answered_count,
         att.violation_type,
         req.status as retry_status,
         req.review_note as retry_note
    from public.quizzes q
    left join lateral (
      select a.* from public.quiz_attempts a
       where a.quiz_id = q.id and a.student_id = auth.uid()
       order by a.attempt_no desc
       limit 1
    ) att on true
    left join public.quiz_retry_requests req on req.attempt_id = att.id
   where q.status in ('live', 'closed')
     and public.quiz_is_for_me(q.assignment_id, q.section_id, q.semester)
   order by case q.status when 'live' then 0 else 1 end, q.created_at desc;
$$;

-- 5k. Staff retry permission queue (safe name + USN without full student profile access).
create or replace function public.staff_quiz_retry_queue(p_status text default null)
returns table (
  request_id     uuid,
  quiz_id        uuid,
  quiz_title     text,
  attempt_id     uuid,
  attempt_no     integer,
  student_id     uuid,
  student_name   text,
  student_usn    text,
  violation_type text,
  violated_at    timestamptz,
  answered_count integer,
  total_served   integer,
  reason         text,
  status         text,
  review_note    text,
  created_at     timestamptz,
  reviewed_at    timestamptz
)
language sql stable security definer set search_path = public as $$
  select r.id as request_id,
         r.quiz_id,
         q.title as quiz_title,
         r.attempt_id,
         a.attempt_no,
         r.student_id,
         p.full_name as student_name,
         p.usn as student_usn,
         a.violation_type,
         a.violated_at,
         a.answered_count,
         jsonb_array_length(a.question_order)::integer as total_served,
         r.reason,
         r.status,
         r.review_note,
         r.created_at,
         r.reviewed_at
    from public.quiz_retry_requests r
    join public.quizzes q on q.id = r.quiz_id
    join public.quiz_attempts a on a.id = r.attempt_id
    join public.profiles p on p.id = r.student_id
   where (public.can_manage_quiz(r.quiz_id) or public.sees_department())
     and (p_status is null or r.status = p_status)
   order by case r.status when 'pending' then 0 else 1 end, r.created_at desc;
$$;

do $$
declare f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in (
         'start_quiz_attempt', 'submit_quiz_answer', 'report_quiz_violation',
         'finish_quiz_attempt', 'approve_or_reject_quiz_retry',
         'quiz_leaderboard', 'student_quiz_weak_areas',
         'get_quiz_attempt_review', 'quiz_question_analytics', 'student_quiz_list',
         'staff_quiz_retry_queue'
       )
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;


insert into private.applied_migrations (version) values ('20261205000000')
on conflict (version) do nothing;
