-- ============================================================
-- A closed quiz stays closed.
--
-- Once a quiz closes, students who took it can see the answers (when
-- the teacher releases them). Going live again let classmates who hadn't
-- taken it yet sit it with those answers already out. To run a quiz
-- again, the teacher uses Reuse & Remix, which makes a new one.
--
-- Run after 20261205020000_quiz_fixes.sql. Safe to run more than once.
-- ============================================================

do $$
declare later boolean;
begin
  if to_regclass('private.applied_migrations') is null then
    raise exception 'Run 20261119000000_review_fixes.sql first.';
  end if;
  if not exists (select 1 from private.applied_migrations where version = '20261205020000') then
    raise exception 'Run 20261205020000_quiz_fixes.sql first.';
  end if;
  execute 'select exists (select 1 from private.applied_migrations where version > $1)'
     into later using '20261205030000';
  if later then
    raise exception 'A later migration is already applied; running 20261205030000 again would undo it.';
  end if;
end $$;


create or replace function private.closed_quiz_stays_closed()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'This quiz is closed. Use Reuse & Remix to run it again.';
end;
$$;

drop trigger if exists quizzes_closed_stays_closed on public.quizzes;
create trigger quizzes_closed_stays_closed
  before update of status on public.quizzes
  for each row when (old.status = 'closed' and new.status is distinct from 'closed')
  execute function private.closed_quiz_stays_closed();


insert into private.applied_migrations (version) values ('20261205030000')
on conflict (version) do nothing;
