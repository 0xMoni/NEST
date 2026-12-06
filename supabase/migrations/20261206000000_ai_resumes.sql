-- ============================================================
-- AI Resume / ATS Scorer
--
-- Tables & functions:
--   - public.ai_resume_reviews (student history, score, review JSON,
--     and persisted 48-hour action checklist)
--   - private.resume_review_claims + public.claim_resume_review()
--     (daily per-student rate limit on AI resume analyses)
--
-- Security model:
--   - Only the review-resume Edge Function inserts scored reviews
--     via the service key (students cannot forge scores via REST).
--   - Students read, toggle checklist_state / rename resume_title,
--     and delete only their own reviews.
--   - Mentors read their own mentees' reviews (public.mentors(student_id)).
--   - Office admin and HOD read department reviews (public.sees_department()),
--     without write access (HOD remains view-only).
--
-- Run after 20261205040000_quiz_pick_sections.sql.
-- Safe to run more than once.
-- ============================================================

do $$
declare later boolean;
begin
  if to_regclass('private.applied_migrations') is null then
    raise exception 'Run 20261119000000_review_fixes.sql first.';
  end if;
  if not exists (select 1 from private.applied_migrations where version = '20261205040000') then
    raise exception 'Run 20261205040000_quiz_pick_sections.sql first.';
  end if;
  execute 'select exists (select 1 from private.applied_migrations where version > $1)'
     into later using '20261206000000';
  if later then
    raise exception 'A later migration is already applied; running 20261206000000 again would undo it.';
  end if;
end $$;


-- ------------------------------------------------------------
-- 1. Saved ATS resume reviews table.
-- ------------------------------------------------------------
create table if not exists public.ai_resume_reviews (
  id              uuid primary key default gen_random_uuid(),
  student_id      uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  resume_title    text not null default 'Resume Review'
                    check (length(btrim(resume_title)) between 1 and 200),
  target_role     text not null default 'Software Engineer'
                    check (length(btrim(target_role)) between 1 and 120),
  overall_score   integer not null default 0
                    check (overall_score between 0 and 100),
  score_badge     text not null default 'Reviewed'
                    check (length(btrim(score_badge)) between 1 and 80),
  review_data     jsonb not null
                    check (jsonb_typeof(review_data) = 'object'),
  checklist_state jsonb not null default '{}'::jsonb
                    check (jsonb_typeof(checklist_state) = 'object'),
  created_at      timestamptz not null default now()
);

create index if not exists ai_resume_reviews_student_idx
  on public.ai_resume_reviews (student_id, created_at desc);

-- Upgrade path if an older draft of ai_resume_reviews existed manually.
alter table public.ai_resume_reviews
  add column if not exists target_role text not null default 'Software Engineer',
  add column if not exists overall_score integer not null default 0,
  add column if not exists score_badge text not null default 'Reviewed',
  add column if not exists checklist_state jsonb not null default '{}'::jsonb;


-- ------------------------------------------------------------
-- 2. Trigger preventing students from tampering with scores/JSON.
-- ------------------------------------------------------------
create or replace function private.protect_ai_resume_review_fields()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Authenticated callers may only update checklist_state and resume_title.
  if auth.uid() is not null then
    new.id := old.id;
    new.student_id := old.student_id;
    new.target_role := old.target_role;
    new.overall_score := old.overall_score;
    new.score_badge := old.score_badge;
    new.review_data := old.review_data;
    new.created_at := old.created_at;
  end if;
  return new;
end;
$$;

drop trigger if exists ai_resume_reviews_protect on public.ai_resume_reviews;
create trigger ai_resume_reviews_protect
  before update on public.ai_resume_reviews
  for each row execute function private.protect_ai_resume_review_fields();


-- ------------------------------------------------------------
-- 3. Row-Level Security & least-privilege column grants.
-- ------------------------------------------------------------
alter table public.ai_resume_reviews enable row level security;

drop policy if exists "student manages own resume reviews" on public.ai_resume_reviews;
drop policy if exists "admin/faculty reads resume reviews" on public.ai_resume_reviews;
drop policy if exists "read own, mentee, or department resume reviews" on public.ai_resume_reviews;
drop policy if exists "student updates own resume checklist" on public.ai_resume_reviews;
drop policy if exists "student deletes own resume reviews" on public.ai_resume_reviews;

create policy "read own, mentee, or department resume reviews"
  on public.ai_resume_reviews for select
  using (
    student_id = (select auth.uid())
    or public.mentors(student_id)
    or (select public.sees_department())
  );

create policy "student updates own resume checklist"
  on public.ai_resume_reviews for update
  using (student_id = (select auth.uid()))
  with check (student_id = (select auth.uid()));

create policy "student deletes own resume reviews"
  on public.ai_resume_reviews for delete
  using (student_id = (select auth.uid()));

revoke all on public.ai_resume_reviews from anon, authenticated;
grant select, delete on public.ai_resume_reviews to authenticated;
grant update (checklist_state, resume_title) on public.ai_resume_reviews to authenticated;


-- ------------------------------------------------------------
-- 4. Per-student daily AI review limit (5 reviews / 24h).
-- ------------------------------------------------------------
create table if not exists private.resume_review_claims (
  student_id uuid not null references public.profiles (id) on delete cascade,
  claimed_at timestamptz not null default now()
);

create index if not exists resume_review_claims_student_idx
  on private.resume_review_claims (student_id, claimed_at desc);

alter table private.resume_review_claims enable row level security;

create or replace function public.claim_resume_review()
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
    raise exception 'ATS resume reviews are only available for student accounts.' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtext('resume_review:' || v_uid::text));

  if (
    select count(*)
      from private.resume_review_claims
     where student_id = v_uid
       and claimed_at > now() - interval '1 day'
  ) >= 5 then
    raise exception 'Daily limit reached: 5 ATS resume reviews per day. Edit your resume using your 48-hour checklist and try again tomorrow.';
  end if;

  insert into private.resume_review_claims (student_id) values (v_uid);
end;
$$;

revoke all on function public.claim_resume_review() from public, anon;
grant execute on function public.claim_resume_review() to authenticated;


insert into private.applied_migrations (version) values ('20261206000000')
on conflict (version) do nothing;
