-- ============================================================
-- Lab batches and electives.
--
-- Until now a class (faculty_assignments row) was taught to a whole
-- section, and a section had one class per period. The college's
-- timetable has two things that don't fit:
--
--  - lab batches: "DS LAB(A1)/AEC LAB(A2)" — half the section in one
--    lab, half in another, same period, different teachers
--  - electives: PEC-1 Full Stack and PEC-1 Cloud run in the same
--    period; each student takes one
--
-- So a class can now belong to part of a section:
--
--  faculty_assignments.group_name   null = the whole section (as
--                                   before); otherwise the batch or
--                                   elective, e.g. 'A1', 'Full Stack'
--  class_group_students             who is in a grouped class
--
-- A grouped class with nobody in it yet has no students: it shows an
-- empty list rather than guessing. The HOD fills it on the Structure
-- page, or scripts/import-timetable.py does.
--
-- Everything that asks "is this student in this class" now goes
-- through public.in_class(): the class list a teacher marks, who can
-- be marked, attendance and marks a student and their mentor see, a
-- student's timetable and teachers, and the Excel exports. Two
-- grouped classes may share a period; a whole-section class still
-- can't share one with anything.
--
-- Run after 20261127000000_certificate_checks.sql. Safe to run more
-- than once.
-- ============================================================

do $$
declare later boolean;
begin
  if to_regclass('private.applied_migrations') is null then
    raise exception 'Run 20261119000000_review_fixes.sql first.';
  end if;
  if not exists (select 1 from private.applied_migrations where version = '20261127000000') then
    raise exception 'Run 20261127000000_certificate_checks.sql first.';
  end if;
  execute 'select exists (select 1 from private.applied_migrations where version > $1)'
     into later using '20261203000000';
  if later then
    raise exception 'A later migration is already applied; running 20261203000000 again would undo it.';
  end if;
end $$;


-- ------------------------------------------------------------
-- 1. A class can be for one group of a section.
-- ------------------------------------------------------------
alter table public.faculty_assignments add column if not exists group_name text;

alter table public.faculty_assignments drop constraint if exists faculty_assignments_group_name_tidy;
alter table public.faculty_assignments add constraint faculty_assignments_group_name_tidy
  check (group_name is null or (group_name = btrim(group_name) and length(group_name) between 1 and 40));

-- One teacher per subject per section becomes one per subject per
-- section per group. The old constraint was made unnamed, so find it.
do $$
declare c text;
begin
  for c in
    select con.conname
      from pg_constraint con
     where con.conrelid = 'public.faculty_assignments'::regclass
       and con.contype = 'u'
       and con.conname <> 'faculty_assignments_one_per_group'
       and (select array_agg(a.attname::text order by a.attname)
              from unnest(con.conkey) k join pg_attribute a
                on a.attrelid = con.conrelid and a.attnum = k)
           = array['section_id', 'subject_id']
  loop
    execute format('alter table public.faculty_assignments drop constraint %I', c);
  end loop;
end $$;

alter table public.faculty_assignments drop constraint if exists faculty_assignments_one_per_group;
alter table public.faculty_assignments add constraint faculty_assignments_one_per_group
  unique nulls not distinct (section_id, subject_id, group_name);


-- ------------------------------------------------------------
-- 2. Who is in a grouped class.
-- ------------------------------------------------------------
create table if not exists public.class_group_students (
  assignment_id uuid not null references public.faculty_assignments on delete cascade,
  student_id    uuid not null references public.profiles on delete cascade,
  primary key (assignment_id, student_id)
);
create index if not exists class_group_students_student_id_idx
  on public.class_group_students (student_id);

-- Only students of that section, and only into a grouped class.
create or replace function public.class_group_student_fits()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (
    select 1 from public.faculty_assignments fa
      join public.section_students ss on ss.section_id = fa.section_id
     where fa.id = new.assignment_id and ss.student_id = new.student_id
  ) then
    raise exception using errcode = '23514',
      message = 'That student isn''t in this class''s section.';
  end if;
  if exists (select 1 from public.faculty_assignments where id = new.assignment_id and group_name is null) then
    raise exception using errcode = '23514',
      message = 'This class is for the whole section; give it a batch or elective name first.';
  end if;
  return new;
end;
$$;
drop trigger if exists class_group_students_fit on public.class_group_students;
create trigger class_group_students_fit
  before insert or update on public.class_group_students
  for each row execute function public.class_group_student_fits();

-- Leaving a section takes a student out of its groups too.
create or replace function public.leave_section_groups()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from public.class_group_students g
   using public.faculty_assignments fa
   where fa.id = g.assignment_id
     and fa.section_id = old.section_id
     and g.student_id = old.student_id;
  return old;
end;
$$;
drop trigger if exists section_students_leave_groups on public.section_students;
create trigger section_students_leave_groups
  after delete on public.section_students
  for each row execute function public.leave_section_groups();

-- A class going back to the whole section has no group list.
create or replace function public.whole_section_drops_group()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.group_name is null and old.group_name is not null then
    delete from public.class_group_students where assignment_id = new.id;
  end if;
  return new;
end;
$$;
drop trigger if exists faculty_assignments_whole_section on public.faculty_assignments;
create trigger faculty_assignments_whole_section
  after update of group_name on public.faculty_assignments
  for each row execute function public.whole_section_drops_group();

revoke all on function public.class_group_student_fits(), public.leave_section_groups(),
  public.whole_section_drops_group() from public, anon, authenticated;


-- ------------------------------------------------------------
-- 3. "Is this student in this class?" — one answer for everything.
-- ------------------------------------------------------------
create or replace function public.in_class(a_id uuid, stu uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
      from public.faculty_assignments fa
      join public.section_students ss on ss.section_id = fa.section_id and ss.student_id = stu
     where fa.id = a_id
       and (fa.group_name is null
            or exists (select 1 from public.class_group_students g
                        where g.assignment_id = fa.id and g.student_id = stu))
  );
$$;

-- The signed-in student is in this class, this term.
create or replace function public.studies_in_class(a_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.faculty_assignments fa
     where fa.id = a_id
       and public.studies_in_section(fa.section_id)
       and public.in_class(fa.id, auth.uid())
  );
$$;

create or replace function public.enrolled_in_session(sess uuid, stu uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.attendance_sessions s
     where s.id = sess and public.in_class(s.assignment_id, stu)
  );
$$;

create or replace function public.enrolled_for_assessment(asm uuid, stu uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.assessments a
     where a.id = asm and public.in_class(a.assignment_id, stu)
  );
$$;

create or replace function public.mentors_in_assignment(a_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.mentorships m
     where m.mentor_id = auth.uid() and public.in_class(a_id, m.student_id)
  );
$$;

do $$
declare f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in ('in_class', 'studies_in_class', 'enrolled_in_session',
                         'enrolled_for_assessment', 'mentors_in_assignment')
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;


-- ------------------------------------------------------------
-- 4. Who may see the group lists, and students see only their classes.
-- ------------------------------------------------------------
alter table public.class_group_students enable row level security;

drop policy if exists "admin writes class groups" on public.class_group_students;
create policy "admin writes class groups" on public.class_group_students
  for all using ((select public.is_admin())) with check ((select public.is_admin()));

drop policy if exists "faculty reads own class groups" on public.class_group_students;
create policy "faculty reads own class groups" on public.class_group_students
  for select using (public.teaches_assignment(assignment_id));

drop policy if exists "student reads own class groups" on public.class_group_students;
create policy "student reads own class groups" on public.class_group_students
  for select using (student_id = (select auth.uid()));

drop policy if exists "mentor reads mentees' class groups" on public.class_group_students;
create policy "mentor reads mentees' class groups" on public.class_group_students
  for select using (public.mentors(student_id));

revoke all on public.class_group_students from anon;
grant select, insert, update, delete on public.class_group_students to authenticated;

drop policy if exists "student reads their section's assignments" on public.faculty_assignments;
create policy "student reads their section's assignments" on public.faculty_assignments
  for select using (public.studies_in_class(id));

drop policy if exists "read timetable for your own classes" on public.timetable_slots;
create policy "read timetable for your own classes" on public.timetable_slots
  for select using (public.teaches_assignment(assignment_id) or public.studies_in_class(assignment_id));

drop policy if exists "student reads sessions of their section" on public.attendance_sessions;
create policy "student reads sessions of their section" on public.attendance_sessions
  for select using (public.studies_in_class(assignment_id));

drop policy if exists "student reads published assessments" on public.assessments;
create policy "student reads published assessments" on public.assessments
  for select using (published and public.studies_in_class(assignment_id));


-- ------------------------------------------------------------
-- 5. Class lists by class, not by section.
-- ------------------------------------------------------------
-- Name and USN of everyone in each class the signed-in teacher teaches
-- (every class, for the HOD).
create or replace function private.class_members()
returns table (assignment_id uuid, section_id uuid, student_id uuid, full_name text, usn text)
language sql stable security definer set search_path = public as $$
  select fa.id, fa.section_id, p.id, p.full_name, p.usn
    from public.faculty_assignments fa
    join public.section_students ss on ss.section_id = fa.section_id
    join public.profiles p on p.id = ss.student_id
   where (fa.faculty_id = auth.uid() or public.is_admin())
     and (fa.group_name is null
          or exists (select 1 from public.class_group_students g
                      where g.assignment_id = fa.id and g.student_id = ss.student_id));
$$;
revoke all on function private.class_members() from public, anon;
grant execute on function private.class_members() to authenticated;

create or replace view public.v_class_members with (security_invoker = on) as
  select * from private.class_members();
revoke all on public.v_class_members from anon;
grant select on public.v_class_members to authenticated;

-- Who teaches the signed-in student: only their own batches and electives.
create or replace function private.my_teachers()
returns table (assignment_id uuid, section_id uuid, subject_id uuid,
               subject_code text, subject_name text, faculty_name text)
language sql stable security definer set search_path = public as $$
  select fa.id, fa.section_id, fa.subject_id, s.code, s.name, p.full_name
    from public.faculty_assignments fa
    join public.subjects s on s.id = fa.subject_id
    join public.profiles p on p.id = fa.faculty_id
   where public.studies_in_section(fa.section_id)
     and public.in_class(fa.id, auth.uid());
$$;


-- ------------------------------------------------------------
-- 6. Two groups may share a period; a whole-section class may not.
-- ------------------------------------------------------------
create or replace function public.prevent_section_double_booking()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (
    select 1
      from public.timetable_slots t
      join public.faculty_assignments a on a.id = t.assignment_id
      join public.faculty_assignments b on b.id = new.assignment_id
     where t.day_of_week = new.day_of_week
       and t.period = new.period
       and a.section_id = b.section_id
       and t.assignment_id <> new.assignment_id
       and (a.group_name is null or b.group_name is null)
  ) then
    raise exception using errcode = '23505',
      message = 'That section already has a class in this period. Clear it first.';
  end if;
  return new;
end;
$$;

create or replace function public.prevent_section_double_marking()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  clash text;
begin
  select sub.name into clash
    from public.attendance_sessions s
    join public.faculty_assignments a on a.id = s.assignment_id
    join public.faculty_assignments b on b.id = new.assignment_id
    join public.subjects sub on sub.id = a.subject_id
   where s.held_on = new.held_on
     and s.period = new.period
     and a.section_id = b.section_id
     and s.assignment_id <> new.assignment_id
     and (a.group_name is null or b.group_name is null)
   limit 1;
  if clash is not null then
    raise exception using errcode = '23505',
      message = 'This section already has ' || clash || ' marked for that period on that day.';
  end if;
  return new;
end;
$$;


-- ------------------------------------------------------------
-- 7. The Excel exports: a class's sheet lists that class's students;
--    the section sheet names each class's group.
-- ------------------------------------------------------------
create or replace function public.attendance_register(p_assignment_id uuid, p_from date default null, p_to date default null)
returns jsonb language plpgsql stable set search_path = public as $$
declare
  cls    record;
  result jsonb;
begin
  if not (public.teaches_assignment(p_assignment_id) or public.is_admin()) then
    raise exception using errcode = '42501',
      message = 'Only the teacher of this class or the HOD can export its attendance.';
  end if;
  select fa.id, fa.section_id, s.code, s.name, fa.group_name,
         sec.dept || '-' || sec.semester || sec.name as section,
         p.full_name as faculty_name
    into cls
    from public.faculty_assignments fa
    join public.subjects s   on s.id = fa.subject_id
    join public.sections sec on sec.id = fa.section_id
    left join public.profiles p on p.id = fa.faculty_id
   where fa.id = p_assignment_id;
  if cls.id is null then
    raise exception using errcode = 'P0002', message = 'No such class.';
  end if;
  with sess as (
    select id, held_on, period,
           row_number() over (order by held_on, period) as n
      from public.attendance_sessions
     where assignment_id = p_assignment_id
       and (p_from is null or held_on >= p_from)
       and (p_to   is null or held_on <= p_to)
  ),
  roster as (
    select student_id, usn, full_name from public.v_class_members where assignment_id = p_assignment_id
  ),
  grid as (
    select r.student_id, r.usn, r.full_name, sess.n,
           case when ar.status is null then null
                when ar.status = 'absent' then 'A'
                else 'P' end as mark
      from roster r
      cross join sess
      left join public.attendance_records ar
             on ar.session_id = sess.id and ar.student_id = r.student_id
  ),
  per_student as (
    select student_id, usn, full_name,
           jsonb_agg(to_jsonb(mark) order by n) as marks,
           count(mark)                              as held,
           count(*) filter (where mark = 'P')       as attended
      from grid
     group by student_id, usn, full_name
  ),
  -- students with no sessions in range still belong on the sheet
  everyone as (
    select r.student_id, r.usn, r.full_name,
           coalesce(ps.marks, '[]'::jsonb) as marks,
           coalesce(ps.held, 0)     as held,
           coalesce(ps.attended, 0) as attended
      from roster r
      left join per_student ps on ps.student_id = r.student_id
  )
  select jsonb_build_object(
    'class', jsonb_build_object(
      'assignment_id', cls.id,
      'subject_code',  cls.code,
      'subject_name',  cls.name,
      'group_name',    cls.group_name,
      'section',       cls.section,
      'faculty_name',  cls.faculty_name),
    'from', p_from,
    'to',   p_to,
    'sessions', coalesce((select jsonb_agg(jsonb_build_object('held_on', held_on, 'period', period) order by n) from sess), '[]'::jsonb),
    'students', coalesce((select jsonb_agg(jsonb_build_object(
        'student_id', student_id,
        'usn',        usn,
        'name',       full_name,
        'marks',      marks,
        'held',       held,
        'attended',   attended,
        'percentage', case when held > 0 then round(100.0 * attended / held, 1) end
      ) order by usn nulls last, full_name) from everyone), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;

create or replace function public.section_attendance_summary(p_section_id uuid)
returns jsonb language plpgsql stable set search_path = public as $$
declare
  label  text;
  result jsonb;
begin
  if not public.is_admin() then
    raise exception using errcode = '42501',
      message = 'Only the HOD can export a whole section''s attendance.';
  end if;
  select dept || '-' || semester || name into label from public.sections where id = p_section_id;
  if label is null then
    raise exception using errcode = 'P0002', message = 'No such section.';
  end if;
  with classes as (
    select fa.id, s.code, s.name, fa.group_name, p.full_name as faculty_name,
           (select count(*) from public.attendance_sessions x where x.assignment_id = fa.id) as held,
           row_number() over (order by s.code, fa.group_name nulls first) as n
      from public.faculty_assignments fa
      join public.subjects s on s.id = fa.subject_id
      left join public.profiles p on p.id = fa.faculty_id
     where fa.section_id = p_section_id
  ),
  counts as (
    select ar.student_id, sess.assignment_id,
           count(*) as held,
           count(*) filter (where ar.status <> 'absent') as attended
      from public.attendance_records ar
      join public.attendance_sessions sess on sess.id = ar.session_id
     where sess.assignment_id in (select id from classes)
     group by ar.student_id, sess.assignment_id
  ),
  roster as (
    select student_id, usn, full_name from public.v_class_roster where section_id = p_section_id
  ),
  per_student as (
    select r.student_id, r.usn, r.full_name,
           jsonb_agg(case when c.held is null then null else jsonb_build_object(
             'held', c.held, 'attended', c.attended,
             'percentage', round(100.0 * c.attended / c.held, 1)) end order by cl.n) as subjects,
           coalesce(sum(c.held), 0)     as held,
           coalesce(sum(c.attended), 0) as attended
      from roster r
      cross join classes cl
      left join counts c on c.student_id = r.student_id and c.assignment_id = cl.id
     group by r.student_id, r.usn, r.full_name
  )
  select jsonb_build_object(
    'section', jsonb_build_object('section_id', p_section_id, 'label', label),
    'classes', coalesce((select jsonb_agg(jsonb_build_object(
        'assignment_id', id, 'subject_code', code, 'subject_name', name, 'group_name', group_name,
        'faculty_name', faculty_name, 'held', held) order by n) from classes), '[]'::jsonb),
    'students', coalesce((select jsonb_agg(jsonb_build_object(
        'student_id', r.student_id, 'usn', r.usn, 'name', r.full_name,
        'subjects', coalesce(ps.subjects, '[]'::jsonb),
        'held', coalesce(ps.held, 0), 'attended', coalesce(ps.attended, 0),
        'percentage', case when ps.held > 0 then round(100.0 * ps.attended / ps.held, 1) end
      ) order by r.usn nulls last, r.full_name)
      from roster r left join per_student ps on ps.student_id = r.student_id), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;


insert into private.applied_migrations (version) values ('20261203000000')
on conflict (version) do nothing;
