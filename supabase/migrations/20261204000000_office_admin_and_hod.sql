-- ============================================================
-- An office admin, and the HOD as the one who oversees.
--
-- Until now 'admin' was the HOD, and the HOD did everything: accounts,
-- sections, subjects, who teaches what, batches, the timetable. That is
-- the department office's work. Now:
--
--  admin  the office: sets up and changes everything above, and can see
--         everything (as before — every existing "admin writes …" rule
--         stays as it is)
--  hod    new: sees everything an admin sees (people, classes, the
--         timetable, attendance, marks, reports, certificates, alerts) and
--         changes none of the setup. Posts news and moderates it, and can
--         remove a certificate, as before.
--
-- The HOD's account moves from 'admin' to 'hod' (set its app_metadata
-- role with the secret key, as for any role).
--
-- 'hod' is compared as text below: a new enum value can't be used as
-- a value in the same transaction that adds it.
--
-- Run after 20261203000000_class_groups.sql. Safe to run more than once.
-- ============================================================

do $$
declare later boolean;
begin
  if to_regclass('private.applied_migrations') is null then
    raise exception 'Run 20261119000000_review_fixes.sql first.';
  end if;
  if not exists (select 1 from private.applied_migrations where version = '20261203000000') then
    raise exception 'Run 20261203000000_class_groups.sql first.';
  end if;
  execute 'select exists (select 1 from private.applied_migrations where version > $1)'
     into later using '20261204000000';
  if later then
    raise exception 'A later migration is already applied; running 20261204000000 again would undo it.';
  end if;
end $$;

alter type public.user_role add value if not exists 'hod';


-- ------------------------------------------------------------
-- 1. Who is who.
-- ------------------------------------------------------------
create or replace function public.is_hod()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role::text = 'hod');
$$;

-- The office or the HOD: may see the whole department.
create or replace function public.sees_department()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role::text in ('admin', 'hod'));
$$;

-- Staff post news; the HOD is staff.
create or replace function public.is_staff()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role::text in ('faculty', 'admin', 'hod'));
$$;

revoke all on function public.is_hod(), public.sees_department() from public, anon;
grant execute on function public.is_hod(), public.sees_department() to authenticated;


-- ------------------------------------------------------------
-- 2. What the HOD could see as admin, they still see. Each rule below
--    let the admin read (or moderate); it now lets the HOD too. The rule
--    is rewritten from its own text, so its other conditions stay.
-- ------------------------------------------------------------
do $$
declare
  p record;
  roles text;
begin
  for p in
    select * from pg_policies
     where (schemaname, tablename, policyname) in (
       ('public', 'profiles',            'admin reads every profile'),
       ('public', 'attendance_sessions', 'admin reads sessions'),
       ('public', 'attendance_records',  'admin reads attendance'),
       ('public', 'assessments',         'admin reads assessments'),
       ('public', 'marks',               'admin reads marks'),
       ('public', 'mentor_alerts',       'admin reads alerts'),
       ('public', 'ai_roadmaps',         'mentor or admin reads roadmaps'),
       ('public', 'ai_quiz_attempts',    'mentor or admin reads quiz attempts'),
       ('public', 'certificates',        'admin reads certificates'),
       ('public', 'certificates',        'admin removes certificates'),
       ('public', 'posts',               'edit own posts, or any as HOD'),
       ('public', 'posts',               'remove own posts, or any as HOD'),
       ('storage', 'objects',            'certificates: student, mentor and HOD read'),
       ('storage', 'objects',            'certificates: HOD removes any file'))
       and coalesce(qual, '') like '%is_admin()%'
  loop
    select string_agg(case when r = 'public' then 'public' else quote_ident(r) end, ', ')
      into roles from unnest(p.roles) r;
    execute format('drop policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
    execute format('create policy %I on %I.%I as %s for %s to %s using (%s)%s',
      p.policyname, p.schemaname, p.tablename, p.permissive, p.cmd, roles,
      replace(p.qual, 'is_admin()', 'sees_department()'),
      case when p.with_check is null then ''
           else format(' with check (%s)', replace(p.with_check, 'is_admin()', 'sees_department()')) end);
  end loop;
end $$;

-- The setup the office writes, the HOD reads.
do $$
declare t text;
begin
  foreach t in array array['section_students', 'faculty_assignments', 'timetable_slots',
                           'mentorships', 'class_group_students', 'profile_edit_requests']
  loop
    execute format('drop policy if exists %I on public.%I', 'HOD reads ' || replace(t, '_', ' '), t);
    execute format('create policy %I on public.%I for select using ((select public.is_hod()))',
                   'HOD reads ' || replace(t, '_', ' '), t);
  end loop;
end $$;


-- ------------------------------------------------------------
-- 3. Functions that let the admin see something let the HOD see it.
--    Rewritten from their own definitions, only the check changes.
-- ------------------------------------------------------------
do $$
declare f record;
begin
  for f in
    select p.oid, pg_get_functiondef(p.oid) as def
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where (n.nspname, p.proname) in (('private', 'class_roster'), ('private', 'class_members'),
                                      ('public', 'attendance_register'), ('public', 'section_attendance_summary'))
       and pg_get_functiondef(p.oid) like '%public.is_admin()%'
  loop
    execute replace(f.def, 'public.is_admin()', 'public.sees_department()');
  end loop;
end $$;

-- Staff see every post; the HOD is staff.
do $$
declare d text;
begin
  select pg_get_functiondef('public.post_is_for_me'::regproc) into d;
  if d like '%role in (''faculty'', ''admin'')%' then
    execute replace(d, 'role in (''faculty'', ''admin'')', 'role::text in (''faculty'', ''admin'', ''hod'')');
  end if;
end $$;


insert into private.applied_migrations (version) values ('20261204000000')
on conflict (version) do nothing;
