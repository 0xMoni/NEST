-- ============================================================
-- ATS Resume Scorer: release claim on failed Edge evaluation
--
-- If AI evaluation or DB insert fails after claiming a daily slot,
-- only the Edge Function (service_role) may release that failed claim
-- so transient errors never consume a student's 5/day limit.
--
-- Run after 20261206000000_ai_resumes.sql.
-- Safe to run more than once.
-- ============================================================

do $$
declare later boolean;
begin
  if to_regclass('private.applied_migrations') is null then
    raise exception 'Run 20261119000000_review_fixes.sql first.';
  end if;
  if not exists (select 1 from private.applied_migrations where version = '20261206000000') then
    raise exception 'Run 20261206000000_ai_resumes.sql first.';
  end if;
  execute 'select exists (select 1 from private.applied_migrations where version > $1)'
     into later using '20261206010000';
  if later then
    raise exception 'A later migration is already applied; running 20261206010000 again would undo it.';
  end if;
end $$;


create or replace function public.release_failed_resume_claim(p_student_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_student_id is null then
    return;
  end if;

  perform pg_advisory_xact_lock(hashtext('resume_review:' || p_student_id::text));

  with latest_claim as (
    select ctid
      from private.resume_review_claims
     where student_id = p_student_id
       and claimed_at > now() - interval '5 minutes'
     order by claimed_at desc
     limit 1
  )
  delete from private.resume_review_claims
   where ctid in (select ctid from latest_claim);
end;
$$;

revoke all on function public.release_failed_resume_claim(uuid) from public, anon, authenticated;
grant execute on function public.release_failed_resume_claim(uuid) to service_role;


-- One-time cleanup of earlier phantom claims where zero saved reviews exist.
do $$
begin
  if not exists (select 1 from private.applied_migrations where version = '20261206010000') then
    delete from private.resume_review_claims c
     where not exists (
       select 1 from public.ai_resume_reviews r where r.student_id = c.student_id
     );
  end if;
end $$;


insert into private.applied_migrations (version) values ('20261206010000')
on conflict (version) do nothing;
