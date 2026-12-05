-- ============================================================
-- Quiz fixes, found testing the AI quiz end to end.
--
--  1. Live mode: a student could ask for any question's answer while the
--     teacher revealed Q1. Now only questions the class has reached.
--  2. The AI debrief names the students below 40%. It was saved on
--     quizzes, which students can read; it moves to quiz_debriefs, staff only.
--  3. Answers and explanations were shown to a student as soon as they
--     submitted, while classmates were still taking the quiz. Now once the
--     quiz closes.
--  4. The HOD changes nothing: quizzes are made, edited, hosted, closed and
--     retries decided by their teacher or the office admin. The HOD still
--     sees every quiz, leaderboard, analytics and attempt.
--  5. Closing a self-paced quiz finalises attempts still in progress, as
--     ending a live one already did, so those students get their score.
--  6. The speed bonus used the time the browser reported; it is measured
--     by the server now.
--  7. Saving a quiz's questions is one transaction (save_quiz_questions),
--     so a failed save no longer leaves the quiz empty, and it refuses once
--     students have attempted it.
--  8. Weak-spot drills spend AI credit: a few per student per day
--     (claim_quiz_drill, called by the edge function).
--  9. A teacher reads another teacher's questions and answer key only once
--     that quiz has closed.
--
-- Run after 20261205010000_quiz_live_host.sql. Safe to run more than once.
-- ============================================================

do $$
declare later boolean;
begin
  if to_regclass('private.applied_migrations') is null then
    raise exception 'Run 20261119000000_review_fixes.sql first.';
  end if;
  if not exists (select 1 from private.applied_migrations where version = '20261205010000') then
    raise exception 'Run 20261205010000_quiz_live_host.sql first.';
  end if;
  execute 'select exists (select 1 from private.applied_migrations where version > $1)'
     into later using '20261205020000';
  if later then
    raise exception 'A later migration is already applied; running 20261205020000 again would undo it.';
  end if;
end $$;


-- ------------------------------------------------------------
-- 1. Live feedback only for questions already reached.
-- ------------------------------------------------------------
create or replace function public.get_live_question_feedback(
  p_attempt_id uuid,
  p_question_id uuid
)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_uid  uuid := auth.uid();
  v_att  public.quiz_attempts%rowtype;
  v_quiz public.quizzes%rowtype;
  v_q    public.quiz_questions%rowtype;
  v_ans  public.quiz_answers%rowtype;
  v_has_pulse boolean;
  v_idx      integer;
begin
  if v_uid is null then raise exception 'Sign in required.'; end if;
  select * into v_att from public.quiz_attempts where id = p_attempt_id and student_id = v_uid;
  if not found then raise exception 'Attempt not found.'; end if;
  select * into v_quiz from public.quizzes where id = v_att.quiz_id;

  if v_quiz.delivery_mode <> 'live' or v_quiz.live_stage not in ('reveal', 'ended') then
    raise exception 'Wait for your teacher to reveal the answer.';
  end if;

  select * into v_q from public.quiz_questions where id = p_question_id and quiz_id = v_quiz.id;
  if not found then raise exception 'Question not found.'; end if;

  -- Only a question the class has already reached: during the reveal of Q1,
  -- Q5's answer stays hidden. Once the quiz has ended, all of them.
  select ord.pos - 1 into v_idx
    from jsonb_array_elements_text(v_att.question_order) with ordinality as ord(qid, pos)
   where ord.qid = v_q.id::text;
  if v_idx is null then raise exception 'Question not found.'; end if;
  if v_quiz.live_stage <> 'ended' and v_idx > v_quiz.live_question_index then
    raise exception 'Wait for your teacher to reveal the answer.';
  end if;
  select * into v_ans from public.quiz_answers where attempt_id = v_att.id and question_id = v_q.id;
  select exists (
    select 1 from public.quiz_live_pulses
     where quiz_id = v_quiz.id and question_id = v_q.id and student_id = v_uid
  ) into v_has_pulse;

  return jsonb_build_object(
    'question_id', v_q.id,
    'options', v_q.options,
    'correct_index', v_q.correct_index,
    'selected_index', v_ans.selected_index,
    'is_correct', coalesce(v_ans.is_correct, false),
    'explanation', v_q.explanation,
    'distractor_explanations', v_q.distractor_explanations,
    'pulsed', v_has_pulse
  );
end;
$$;


-- ------------------------------------------------------------
-- 2. The debrief, where only staff can read it.
-- ------------------------------------------------------------
create table if not exists public.quiz_debriefs (
  quiz_id      uuid primary key references public.quizzes (id) on delete cascade,
  debrief      jsonb not null,
  generated_by uuid references public.profiles (id) on delete set null,
  generated_at timestamptz not null default now()
);

alter table public.quiz_debriefs enable row level security;
drop policy if exists "managers and department read debriefs" on public.quiz_debriefs;
create policy "managers and department read debriefs" on public.quiz_debriefs for select
  using (public.can_manage_quiz(quiz_id) or (select public.sees_department()));
revoke all on public.quiz_debriefs from anon, authenticated;
grant select on public.quiz_debriefs to authenticated;
-- Written only by the generate-quiz-debrief function, with the secret key.

do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'quizzes' and column_name = 'ai_debrief_json') then
    insert into public.quiz_debriefs (quiz_id, debrief)
    select id, ai_debrief_json from public.quizzes where ai_debrief_json is not null
    on conflict (quiz_id) do nothing;
    alter table public.quizzes drop column ai_debrief_json;
  end if;
end $$;


-- ------------------------------------------------------------
-- 3. Review shows answers once the quiz is closed.
-- ------------------------------------------------------------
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
    -- Answers only once the quiz has closed, so nobody who finished first
    -- can pass them to classmates still taking it.
    if not v_quiz.release_answers or v_quiz.status <> 'closed' then
      return jsonb_build_object(
        'attempt', jsonb_build_object(
          'id', v_att.id, 'status', v_att.status, 'score', v_att.score,
          'max_score', v_att.max_score, 'correct_count', v_att.correct_count,
          'answered_count', v_att.answered_count
        ),
        'released', false,
        'reason', case when v_quiz.release_answers then 'quiz_open' else 'not_released' end,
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

drop policy if exists "read released own or managed quiz answers" on public.quiz_answers;
create policy "read released own or managed quiz answers" on public.quiz_answers for select
  using (
    exists (
      select 1
        from public.quiz_attempts a
        join public.quizzes q on q.id = a.quiz_id
       where a.id = attempt_id
         and (
           (a.student_id = (select auth.uid()) and a.status = 'submitted' and q.release_answers and q.status = 'closed')
           or public.can_manage_quiz(a.quiz_id)
           or public.mentors(a.student_id)
           or (select public.sees_department())
         )
    )
  );


-- ------------------------------------------------------------
-- 4. Who manages a quiz: its creator, the teacher of its class, the office
--    admin. Not the HOD (reading goes through sees_department()).
-- ------------------------------------------------------------
create or replace function public.can_manage_quiz(p_quiz_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.quizzes q
     where q.id = p_quiz_id
       and not public.is_hod()
       and (
         q.created_by = auth.uid()
         or public.is_admin()
         or (q.assignment_id is not null and public.teaches_assignment(q.assignment_id))
       )
  );
$$;

drop policy if exists "staff creates quizzes in own name" on public.quizzes;
create policy "staff creates quizzes in own name" on public.quizzes for insert
  with check ((select public.is_staff()) and not (select public.is_hod()) and created_by = (select auth.uid()));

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
  if not public.can_manage_quiz(v_req.quiz_id) then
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

create or replace function public.quiz_live_advance(
  p_quiz_id uuid,
  p_action text
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_quiz    public.quizzes%rowtype;
  v_q_count integer;
begin
  if auth.uid() is null then raise exception 'Sign in required.'; end if;
  if not public.can_manage_quiz(p_quiz_id) then
    raise exception 'Not permitted to host this quiz.' using errcode = '42501';
  end if;
  if p_action not in ('lobby', 'start', 'reveal', 'next', 'end') then
    raise exception 'Invalid live action.';
  end if;

  select * into v_quiz from public.quizzes where id = p_quiz_id for update;
  if not found then raise exception 'Quiz not found.'; end if;
  select count(*)::integer into v_q_count from public.quiz_questions where quiz_id = p_quiz_id;
  if v_q_count = 0 then raise exception 'Add at least one question before hosting.'; end if;

  if p_action = 'lobby' then
    update public.quizzes
       set status = 'live', delivery_mode = 'live', live_stage = 'lobby',
           live_question_index = 0, live_question_started_at = null
     where id = p_quiz_id returning * into v_quiz;
  elsif p_action = 'start' then
    update public.quizzes
       set status = 'live', delivery_mode = 'live', live_stage = 'question',
           live_question_index = 0, live_question_started_at = now()
     where id = p_quiz_id returning * into v_quiz;
  elsif p_action = 'reveal' then
    update public.quizzes
       set live_stage = 'reveal'
     where id = p_quiz_id returning * into v_quiz;
  elsif p_action = 'next' then
    if v_quiz.live_question_index + 1 >= v_q_count then
      p_action := 'end';
    else
      update public.quizzes
         set live_stage = 'question',
             live_question_index = v_quiz.live_question_index + 1,
             live_question_started_at = now()
       where id = p_quiz_id returning * into v_quiz;
    end if;
  end if;

  if p_action = 'end' then
    update public.quizzes
       set live_stage = 'ended', status = 'closed'
     where id = p_quiz_id returning * into v_quiz;

    -- Finalize any in-progress attempts cleanly so every student sees their scorecard.
    update public.quiz_attempts a
       set status = 'submitted',
           finished_at = coalesce(a.finished_at, now()),
           answered_count = s.answered_cnt,
           correct_count = s.correct_cnt,
           score = s.total_pts
      from (
        select att.id,
               count(ans.id)::integer as answered_cnt,
               count(ans.id) filter (where ans.is_correct)::integer as correct_cnt,
               coalesce(sum(ans.points_awarded), 0) as total_pts
          from public.quiz_attempts att
          left join public.quiz_answers ans on ans.attempt_id = att.id
         where att.quiz_id = p_quiz_id and att.status = 'in_progress'
         group by att.id
      ) s
     where a.id = s.id;
  end if;

  return jsonb_build_object(
    'quiz_id', v_quiz.id,
    'status', v_quiz.status,
    'live_stage', v_quiz.live_stage,
    'live_question_index', v_quiz.live_question_index,
    'live_question_started_at', v_quiz.live_question_started_at,
    'total_questions', v_q_count
  );
end;
$$;


-- ------------------------------------------------------------
-- 5. Closing a quiz finalises the attempts still open.
-- ------------------------------------------------------------
create or replace function private.finish_open_quiz_attempts()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.quiz_attempts a
     set status = 'submitted',
         finished_at = coalesce(a.finished_at, now()),
         answered_count = s.answered_cnt,
         correct_count = s.correct_cnt,
         score = s.total_pts
    from (
      select att.id,
             count(ans.id)::integer as answered_cnt,
             count(ans.id) filter (where ans.is_correct)::integer as correct_cnt,
             coalesce(sum(ans.points_awarded), 0) as total_pts
        from public.quiz_attempts att
        left join public.quiz_answers ans on ans.attempt_id = att.id
       where att.quiz_id = new.id and att.status = 'in_progress'
       group by att.id
    ) s
   where a.id = s.id;
  return null;
end;
$$;
revoke all on function private.finish_open_quiz_attempts() from public, anon, authenticated;

drop trigger if exists quizzes_close_finishes_attempts on public.quizzes;
create trigger quizzes_close_finishes_attempts
  after update of status on public.quizzes
  for each row when (new.status = 'closed' and old.status is distinct from 'closed')
  execute function private.finish_open_quiz_attempts();


-- ------------------------------------------------------------
-- 6. Server-measured answer time.
-- ------------------------------------------------------------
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
  v_since      timestamptz;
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
  if v_quiz.delivery_mode = 'live' then
    if v_quiz.live_stage <> 'question' then
      raise exception 'This question is not accepting answers right now.';
    end if;
    if (v_att.question_order ->> v_quiz.live_question_index) is distinct from p_question_id::text then
      raise exception 'You can only answer the current live question.';
    end if;
  else
    if v_quiz.ends_at is not null and now() > v_quiz.ends_at + interval '10 seconds' then
      raise exception 'The quiz deadline has passed.';
    end if;
    if v_quiz.total_time_sec is not null
       and now() > v_att.started_at + make_interval(secs => v_quiz.total_time_sec + 10) then
      raise exception 'Time is up for this attempt.';
    end if;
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

  -- Time on the question, measured by the server: since the teacher opened
  -- it (live), or since the previous answer or the start (self-paced). The
  -- browser's own figure counts only if it is longer, so sending 0 earns nothing.
  if v_quiz.delivery_mode = 'live' then
    v_since := coalesce(v_quiz.live_question_started_at, v_att.started_at);
  else
    select greatest(v_att.started_at, max(answered_at)) into v_since
      from public.quiz_answers where attempt_id = p_attempt_id;
    v_since := coalesce(v_since, v_att.started_at);
  end if;
  v_clamped_ms := greatest(v_clamped_ms,
                           least(3600000, greatest(0, (extract(epoch from (now() - v_since)) * 1000)::integer)));

  v_is_correct := (v_canonical = v_q.correct_index);

  if not v_is_correct then
    v_points := 0;
  elsif v_quiz.scoring_mode = 'accuracy' then
    v_points := v_q.points;
  else
    v_ref_sec := coalesce(v_quiz.time_per_question_sec, 60)::numeric;
    v_speed := greatest(0::numeric, least(1::numeric, 1.0 - (v_clamped_ms::numeric / 1000.0) / v_ref_sec));
    v_points := round(v_q.points * (0.6 + 0.4 * v_speed), 2);
  end if;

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

  return jsonb_build_object(
    'ok', true,
    'question_id', p_question_id,
    'answered_count', v_answered
  );
end;
$$;


-- ------------------------------------------------------------
-- 7. Save a quiz's questions in one go.
-- ------------------------------------------------------------
create or replace function public.save_quiz_questions(p_quiz_id uuid, p_questions jsonb)
returns integer language plpgsql security invoker set search_path = public as $$
declare n integer;
begin
  if not public.can_manage_quiz(p_quiz_id) then
    raise exception 'You cannot edit this quiz.' using errcode = '42501';
  end if;
  if exists (select 1 from public.quiz_attempts where quiz_id = p_quiz_id) then
    raise exception 'Students have already attempted this quiz, so its questions are locked. Use Reuse & Remix for a new version.';
  end if;
  if jsonb_typeof(p_questions) <> 'array' or jsonb_array_length(p_questions) = 0 then
    raise exception 'Add at least one question.';
  end if;

  delete from public.quiz_questions where quiz_id = p_quiz_id;
  insert into public.quiz_questions (quiz_id, position, prompt, options, correct_index, topic_tag,
                                     explanation, distractor_explanations, points)
  select p_quiz_id, x.position, x.prompt, x.options, x.correct_index,
         coalesce(nullif(btrim(x.topic_tag), ''), 'General'), coalesce(x.explanation, ''),
         coalesce(x.distractor_explanations, '["","","",""]'::jsonb), coalesce(x.points, 100)
    from jsonb_to_recordset(p_questions) as x(position integer, prompt text, options jsonb, correct_index smallint,
                                              topic_tag text, explanation text, distractor_explanations jsonb, points integer);
  get diagnostics n = row_count;
  return n;
end;
$$;


-- ------------------------------------------------------------
-- 8. A few weak-spot drills per student per day.
-- ------------------------------------------------------------
create table if not exists private.quiz_drill_claims (
  student_id uuid not null references public.profiles (id) on delete cascade,
  quiz_id    uuid not null references public.quizzes (id) on delete cascade,
  claimed_at timestamptz not null default now()
);
create index if not exists quiz_drill_claims_student_idx on private.quiz_drill_claims (student_id, claimed_at desc);

create or replace function public.claim_quiz_drill(p_quiz_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Sign in required.'; end if;
  perform pg_advisory_xact_lock(hashtext('quiz_drill:' || v_uid::text));
  if (select count(*) from private.quiz_drill_claims
       where student_id = v_uid and quiz_id = p_quiz_id and claimed_at > now() - interval '1 day') >= 3 then
    raise exception 'Daily limit reached: 3 drills per quiz. Try again tomorrow.';
  end if;
  if (select count(*) from private.quiz_drill_claims
       where student_id = v_uid and claimed_at > now() - interval '1 day') >= 10 then
    raise exception 'Daily limit reached: 10 drills a day. Try again tomorrow.';
  end if;
  insert into private.quiz_drill_claims (student_id, quiz_id) values (v_uid, p_quiz_id);
end;
$$;


-- ------------------------------------------------------------
-- 9. Another teacher's answer key only once the quiz has closed.
-- ------------------------------------------------------------
drop policy if exists "staff reads quiz questions" on public.quiz_questions;
create policy "staff reads quiz questions" on public.quiz_questions for select
  using (
    public.can_manage_quiz(quiz_id)
    or (select public.sees_department())
    or ((select public.is_staff()) and exists (
          select 1 from public.quizzes q where q.id = quiz_id and q.status = 'closed'))
  );


do $$
declare f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in ('save_quiz_questions', 'claim_quiz_drill')
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;


insert into private.applied_migrations (version) values ('20261205020000')
on conflict (version) do nothing;
