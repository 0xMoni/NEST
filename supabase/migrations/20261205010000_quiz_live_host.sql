-- ============================================================
-- Live Host Mode (Mentimeter-style presenter + Silent Pulse)
--
-- Adds live_stage ('lobby' | 'question' | 'reveal' | 'ended'),
-- Realtime publication for quizzes and quiz_live_pulses,
-- server-side live presenter controls (quiz_live_advance,
-- quiz_live_question_stats), anonymous Silent "I'm Lost" pulse
-- (send_quiz_live_pulse), and post-reveal per-question feedback
-- (get_live_question_feedback) without ever leaking answers
-- during an active question.
--
-- Run after 20261205000000_ai_quiz_engine.sql. Safe to run more
-- than once.
-- ============================================================

do $$
declare later boolean;
begin
  if to_regclass('private.applied_migrations') is null then
    raise exception 'Run 20261119000000_review_fixes.sql first.';
  end if;
  if not exists (select 1 from private.applied_migrations where version = '20261205000000') then
    raise exception 'Run 20261205000000_ai_quiz_engine.sql first.';
  end if;
  execute 'select exists (select 1 from private.applied_migrations where version > $1)'
     into later using '20261205010000';
  if later then
    raise exception 'A later migration is already applied; running 20261205010000 again would undo it.';
  end if;
end $$;


-- ------------------------------------------------------------
-- 1. Live stage column + Realtime publication.
-- ------------------------------------------------------------
alter table public.quizzes
  add column if not exists live_stage text not null default 'lobby'
  check (live_stage in ('lobby', 'question', 'reveal', 'ended'));

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'quizzes'
    ) then
      alter publication supabase_realtime add table public.quizzes;
    end if;
    if not exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'quiz_live_pulses'
    ) then
      alter publication supabase_realtime add table public.quiz_live_pulses;
    end if;
  end if;
end $$;


-- ------------------------------------------------------------
-- 2. Update start_quiz_attempt & submit_quiz_answer for Live Mode.
--    Live quizzes preserve canonical question & option order so
--    every student matches the classroom projector's A/B/C/D.
-- ------------------------------------------------------------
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
  v_is_live    boolean;
begin
  if v_uid is null then raise exception 'Sign in required.'; end if;

  select * into v_quiz from public.quizzes where id = p_quiz_id;
  if not found then raise exception 'Quiz not found.'; end if;
  if v_quiz.status <> 'live' then raise exception 'This quiz is not currently open.'; end if;
  if v_quiz.starts_at is not null and now() < v_quiz.starts_at then
    raise exception 'This quiz has not started yet.';
  end if;
  if not public.quiz_is_for_me(v_quiz.assignment_id, v_quiz.section_id, v_quiz.semester) then
    raise exception 'You are not eligible for this quiz.';
  end if;

  v_is_live := (v_quiz.delivery_mode = 'live');

  select * into v_last
    from public.quiz_attempts
   where quiz_id = p_quiz_id and student_id = v_uid
   order by attempt_no desc
   limit 1
   for update;

  if found then
    if v_last.status = 'in_progress' then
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
            'id', v_last.id, 'attempt_no', v_last.attempt_no, 'status', v_last.status,
            'score', v_last.score, 'max_score', v_last.max_score,
            'correct_count', v_last.correct_count, 'answered_count', v_last.answered_count,
            'total_served', jsonb_array_length(v_last.question_order)
          )
        );
      end if;

      select coalesce(jsonb_agg(question_id::text), '[]'::jsonb) into v_answered
        from public.quiz_answers where attempt_id = v_last.id;

      return jsonb_build_object(
        'attempt', jsonb_build_object(
          'id', v_last.id, 'attempt_no', v_last.attempt_no, 'status', v_last.status,
          'started_at', v_last.started_at, 'server_now', now(),
          'answered_count', v_last.answered_count, 'max_score', v_last.max_score,
          'answered_question_ids', v_answered
        ),
        'quiz', jsonb_build_object(
          'id', v_quiz.id, 'title', v_quiz.title, 'topic', v_quiz.topic,
          'delivery_mode', v_quiz.delivery_mode, 'scoring_mode', v_quiz.scoring_mode,
          'time_per_question_sec', v_quiz.time_per_question_sec, 'total_time_sec', v_quiz.total_time_sec,
          'strict_mode', v_quiz.strict_mode, 'show_leaderboard', v_quiz.show_leaderboard,
          'release_answers', v_quiz.release_answers, 'ends_at', v_quiz.ends_at,
          'live_stage', v_quiz.live_stage, 'live_question_index', v_quiz.live_question_index,
          'live_question_started_at', v_quiz.live_question_started_at
        ),
        'questions', private.build_sanitized_questions(p_quiz_id, v_last.question_order, v_last.option_orders)
      );
    elsif v_last.status = 'submitted' then
      raise exception 'You have already completed this quiz.';
    elsif v_last.status = 'locked_violation' then
      select * into v_retry from public.quiz_retry_requests where attempt_id = v_last.id;
      if not found then
        raise exception 'Quiz locked due to violation (%). Request retry permission from your teacher.', coalesce(v_last.violation_type, 'rule violation');
      elsif v_retry.status = 'pending' then
        raise exception 'Your retry request is pending teacher approval.';
      elsif v_retry.status = 'rejected' then
        raise exception 'Your retry request was declined by your teacher.';
      end if;
      v_next_no := v_last.attempt_no + 1;
    end if;
  end if;

  if v_quiz.ends_at is not null and now() > v_quiz.ends_at then
    raise exception 'This quiz window has ended.';
  end if;

  with picked as (
    select id, points,
           row_number() over (
             order by case when (not v_is_live and v_quiz.shuffle_questions) then random() else position::double precision end,
                      position asc
           ) as rn
      from public.quiz_questions
     where quiz_id = p_quiz_id
  ),
  bounded as (
    select id, points, rn
      from picked
     where v_is_live or v_quiz.question_pool_serve_count is null or rn <= v_quiz.question_pool_serve_count
  )
  select coalesce(jsonb_agg(id::text order by rn), '[]'::jsonb),
         coalesce(jsonb_object_agg(id::text, private.shuffled_option_order((not v_is_live) and v_quiz.shuffle_options)), '{}'::jsonb),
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
      'id', v_attempt.id, 'attempt_no', v_attempt.attempt_no, 'status', v_attempt.status,
      'started_at', v_attempt.started_at, 'server_now', now(),
      'answered_count', 0, 'max_score', v_attempt.max_score,
      'answered_question_ids', '[]'::jsonb
    ),
    'quiz', jsonb_build_object(
      'id', v_quiz.id, 'title', v_quiz.title, 'topic', v_quiz.topic,
      'delivery_mode', v_quiz.delivery_mode, 'scoring_mode', v_quiz.scoring_mode,
      'time_per_question_sec', v_quiz.time_per_question_sec, 'total_time_sec', v_quiz.total_time_sec,
      'strict_mode', v_quiz.strict_mode, 'show_leaderboard', v_quiz.show_leaderboard,
      'release_answers', v_quiz.release_answers, 'ends_at', v_quiz.ends_at,
      'live_stage', v_quiz.live_stage, 'live_question_index', v_quiz.live_question_index,
      'live_question_started_at', v_quiz.live_question_started_at
    ),
    'questions', private.build_sanitized_questions(p_quiz_id, v_attempt.question_order, v_attempt.option_orders)
  );
end;
$$;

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
-- 3. Live Host Presenter RPCs & Silent "I'm Lost" Pulse.
-- ------------------------------------------------------------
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
  if not public.can_manage_quiz(p_quiz_id) and not public.sees_department() then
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

create or replace function public.quiz_live_question_stats(p_quiz_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_quiz         public.quizzes%rowtype;
  v_q            public.quiz_questions%rowtype;
  v_q_count      integer;
  v_participants integer;
  v_resp         integer;
  v_counts       jsonb;
  v_sure_wrong   jsonb;
  v_pulses       integer;
  v_pulse_pct    numeric;
begin
  if auth.uid() is null then raise exception 'Sign in required.'; end if;
  if not public.can_manage_quiz(p_quiz_id) and not public.sees_department() then
    raise exception 'Not permitted.' using errcode = '42501';
  end if;

  select * into v_quiz from public.quizzes where id = p_quiz_id;
  if not found then raise exception 'Quiz not found.'; end if;

  select count(*)::integer into v_q_count from public.quiz_questions where quiz_id = p_quiz_id;

  select * into v_q
    from public.quiz_questions
   where quiz_id = p_quiz_id
   order by position asc
   offset v_quiz.live_question_index
   limit 1;

  select count(*)::integer into v_participants
    from (
      select distinct on (a.student_id) a.status
        from public.quiz_attempts a
       where a.quiz_id = p_quiz_id
       order by a.student_id, a.attempt_no desc
    ) latest
   where latest.status in ('in_progress', 'submitted');

  if v_q.id is null then
    return jsonb_build_object(
      'live_stage', v_quiz.live_stage,
      'live_question_index', v_quiz.live_question_index,
      'total_questions', v_q_count,
      'participants', v_participants,
      'question', null
    );
  end if;

  with latest_active as (
    select distinct on (a.student_id) a.id
      from public.quiz_attempts a
     where a.quiz_id = p_quiz_id
     order by a.student_id,
              case a.status when 'submitted' then 0 when 'in_progress' then 1 else 2 end,
              a.attempt_no desc
  )
  select count(ans.id)::integer,
         jsonb_build_array(
           count(*) filter (where ans.selected_index = 0),
           count(*) filter (where ans.selected_index = 1),
           count(*) filter (where ans.selected_index = 2),
           count(*) filter (where ans.selected_index = 3)
         ),
         jsonb_build_array(
           count(*) filter (where ans.selected_index = 0 and not ans.is_correct and ans.confidence_level = 'sure'),
           count(*) filter (where ans.selected_index = 1 and not ans.is_correct and ans.confidence_level = 'sure'),
           count(*) filter (where ans.selected_index = 2 and not ans.is_correct and ans.confidence_level = 'sure'),
           count(*) filter (where ans.selected_index = 3 and not ans.is_correct and ans.confidence_level = 'sure')
         )
    into v_resp, v_counts, v_sure_wrong
    from public.quiz_answers ans
    join latest_active la on la.id = ans.attempt_id
   where ans.question_id = v_q.id;

  select count(*)::integer into v_pulses
    from public.quiz_live_pulses
   where quiz_id = p_quiz_id and question_id = v_q.id;

  v_pulse_pct := case when v_participants > 0
    then round((100.0 * v_pulses) / v_participants, 1)
    else 0::numeric end;

  return jsonb_build_object(
    'live_stage', v_quiz.live_stage,
    'live_question_index', v_quiz.live_question_index,
    'live_question_started_at', v_quiz.live_question_started_at,
    'total_questions', v_q_count,
    'participants', v_participants,
    'responses_count', coalesce(v_resp, 0),
    'option_counts', coalesce(v_counts, '[0,0,0,0]'::jsonb),
    'sure_wrong_counts', coalesce(v_sure_wrong, '[0,0,0,0]'::jsonb),
    'pulse_count', v_pulses,
    'pulse_pct', v_pulse_pct,
    'lost_alert', v_participants > 0 and v_pulse_pct > 30,
    'question', jsonb_build_object(
      'id', v_q.id,
      'position', v_q.position,
      'prompt', v_q.prompt,
      'options', v_q.options,
      'correct_index', v_q.correct_index,
      'topic_tag', v_q.topic_tag,
      'explanation', v_q.explanation
    )
  );
end;
$$;

create or replace function public.send_quiz_live_pulse(
  p_quiz_id uuid,
  p_question_id uuid
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid  uuid := auth.uid();
  v_quiz public.quizzes%rowtype;
begin
  if v_uid is null then raise exception 'Sign in required.'; end if;
  select * into v_quiz from public.quizzes where id = p_quiz_id;
  if not found then raise exception 'Quiz not found.'; end if;
  if v_quiz.delivery_mode <> 'live' or v_quiz.status <> 'live' or v_quiz.live_stage <> 'reveal' then
    raise exception 'Explanation pulses are available when the teacher reveals the answer.';
  end if;
  if not public.quiz_is_for_me(v_quiz.assignment_id, v_quiz.section_id, v_quiz.semester) then
    raise exception 'Not permitted.' using errcode = '42501';
  end if;

  insert into public.quiz_live_pulses (quiz_id, question_id, student_id, pulse_type)
  values (p_quiz_id, p_question_id, v_uid, 'need_explanation')
  on conflict (quiz_id, question_id, student_id) do nothing;

  return jsonb_build_object('ok', true);
end;
$$;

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

do $$
declare f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in (
         'quiz_live_advance', 'quiz_live_question_stats',
         'send_quiz_live_pulse', 'get_live_question_feedback'
       )
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;


insert into private.applied_migrations (version) values ('20261205010000')
on conflict (version) do nothing;
