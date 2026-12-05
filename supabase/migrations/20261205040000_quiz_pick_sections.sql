-- ============================================================
-- A quiz goes to the sections the teacher ticks.
--
-- "Whole department" and "Semester" were one pick away from sending a quiz
-- to every student. The builder now offers a teacher's own classes, or tick
-- boxes for sections (target_scope 'sections', listed in quiz_sections).
-- A 'sections' quiz with nothing ticked reaches nobody, never everyone.
-- Quizzes made for a section, semester or the department before this keep
-- working as they were.
--
-- Run after 20261205030000_closed_quiz_stays_closed.sql. Safe to run more than once.
-- ============================================================

do $$
declare later boolean;
begin
  if to_regclass('private.applied_migrations') is null then
    raise exception 'Run 20261119000000_review_fixes.sql first.';
  end if;
  if not exists (select 1 from private.applied_migrations where version = '20261205030000') then
    raise exception 'Run 20261205030000_closed_quiz_stays_closed.sql first.';
  end if;
  execute 'select exists (select 1 from private.applied_migrations where version > $1)'
     into later using '20261205040000';
  if later then
    raise exception 'A later migration is already applied; running 20261205040000 again would undo it.';
  end if;
end $$;


-- ------------------------------------------------------------
-- 1. The new scope and its list of sections.
-- ------------------------------------------------------------
alter table public.quizzes drop constraint if exists quizzes_target_scope_check;
alter table public.quizzes add constraint quizzes_target_scope_check
  check (target_scope in ('class', 'section', 'semester', 'department', 'sections'));

create table if not exists public.quiz_sections (
  quiz_id    uuid not null references public.quizzes (id) on delete cascade,
  section_id uuid not null references public.sections (id) on delete cascade,
  primary key (quiz_id, section_id)
);
create index if not exists quiz_sections_section_idx on public.quiz_sections (section_id);

alter table public.quiz_sections enable row level security;

drop policy if exists "staff read quiz sections" on public.quiz_sections;
create policy "staff read quiz sections" on public.quiz_sections for select
  using ((select public.is_staff()));

-- Written only through set_quiz_sections().
revoke all on public.quiz_sections from anon, authenticated;
grant select on public.quiz_sections to authenticated;

-- The scope follows the columns, as before; 'sections' when the page asks
-- for it and names no class, section or semester.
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
    when new.target_scope = 'sections' then 'sections'
    else 'department'
  end;
  return new;
end;
$$;
revoke all on function public.stamp_quiz() from public, anon, authenticated;


-- ------------------------------------------------------------
-- 2. Ticking the sections: one call, replaces the list.
-- ------------------------------------------------------------
create or replace function public.set_quiz_sections(p_quiz_id uuid, p_section_ids uuid[])
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_n integer;
begin
  if not public.can_manage_quiz(p_quiz_id) then
    raise exception 'Only the quiz''s teacher can choose who takes it.';
  end if;
  if exists (select 1 from unnest(coalesce(p_section_ids, '{}')) x(id)
              where not exists (select 1 from public.sections s where s.id = x.id)) then
    raise exception 'One of those sections no longer exists.';
  end if;

  delete from public.quiz_sections where quiz_id = p_quiz_id;
  insert into public.quiz_sections (quiz_id, section_id)
  select distinct p_quiz_id, x.id from unnest(coalesce(p_section_ids, '{}')) x(id);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.set_quiz_sections(uuid, uuid[]) from public, anon;
grant execute on function public.set_quiz_sections(uuid, uuid[]) to authenticated;


-- ------------------------------------------------------------
-- 3. "Is this quiz for me?", by quiz.
-- ------------------------------------------------------------
create or replace function public.quiz_for_me(p_quiz_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select case
    when public.is_staff() then true
    else coalesce((
      select case
        when q.target_scope = 'sections' then exists (
          select 1 from public.quiz_sections qs
           where qs.quiz_id = q.id and public.studies_in_section(qs.section_id))
        else public.quiz_is_for_me(q.assignment_id, q.section_id, q.semester)
      end
        from public.quizzes q where q.id = p_quiz_id), false)
  end;
$$;
revoke all on function public.quiz_for_me(uuid) from public, anon;
grant execute on function public.quiz_for_me(uuid) to authenticated;


-- ------------------------------------------------------------
-- 4. Everything that asked quiz_is_for_me() asks quiz_for_me().
--    The functions are unchanged otherwise.
-- ------------------------------------------------------------
drop policy if exists "staff or eligible student reads quizzes" on public.quizzes;
create policy "staff or eligible student reads quizzes" on public.quizzes for select
  using (
    (select public.is_staff())
    or (
      status in ('live', 'closed')
      and public.quiz_for_me(id)
    )
  );

drop policy if exists "student sends quiz pulse" on public.quiz_live_pulses;
create policy "student sends quiz pulse" on public.quiz_live_pulses for insert
  with check (
    student_id = (select auth.uid())
    and exists (
      select 1 from public.quizzes q
       where q.id = quiz_id
         and q.status = 'live'
         and public.quiz_for_me(q.id)
    )
  );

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
  if not public.quiz_for_me(v_quiz.id) then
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
  if not public.quiz_for_me(v_quiz.id) then
    raise exception 'Not permitted.' using errcode = '42501';
  end if;

  insert into public.quiz_live_pulses (quiz_id, question_id, student_id, pulse_type)
  values (p_quiz_id, p_question_id, v_uid, 'need_explanation')
  on conflict (quiz_id, question_id, student_id) do nothing;

  return jsonb_build_object('ok', true);
end;
$$;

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
            and public.quiz_for_me(v_quiz.id)) then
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
     and public.quiz_for_me(q.id)
   order by case q.status when 'live' then 0 else 1 end, q.created_at desc;
$$;


insert into private.applied_migrations (version) values ('20261205040000')
on conflict (version) do nothing;
