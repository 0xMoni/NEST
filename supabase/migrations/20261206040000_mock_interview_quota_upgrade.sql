-- Upgrade daily AI Mock Interview limit from 5/day to 30/day for campus labs,
-- practice runs, and placement drives, and expose safe quota status RPC.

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
  ) >= 30 then
    raise exception 'Daily limit reached: 30 AI mock interviews per day. Resume a saved session or practice past questions below.';
  end if;

  insert into private.mock_interview_claims (student_id) values (v_uid);
end;
$$;

revoke all on function public.claim_mock_interview() from public, anon;
grant execute on function public.claim_mock_interview() to authenticated;


create or replace function public.get_mock_interview_quota()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_used integer := 0;
  v_limit integer := 30;
begin
  if v_uid is null then raise exception 'Sign in required.'; end if;

  select count(*)
    into v_used
    from private.mock_interview_claims
   where student_id = v_uid
     and claimed_at > now() - interval '1 day';

  return jsonb_build_object(
    'used_today', v_used,
    'daily_limit', v_limit,
    'remaining', greatest(0, v_limit - v_used)
  );
end;
$$;

revoke all on function public.get_mock_interview_quota() from public, anon;
grant execute on function public.get_mock_interview_quota() to authenticated;

insert into private.applied_migrations (version) values ('20261206040000')
on conflict (version) do nothing;
