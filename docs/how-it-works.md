# How NEST works

```mermaid
flowchart LR
  subgraph Browser["Browser: plain HTML, CSS, JS (web/)"]
    L[login · forgot · reset<br/>change-password] --> G{js/api.js<br/>signed in? default password?<br/>right role?}
    G --> ST[student/<br/>dashboard, attendance, scorecard, timetable,<br/>mentor, news, certificates, profile]
    G --> FA[faculty/<br/>home, attendance, class report,<br/>marks, mentees, news]
    G --> AD[admin/ — office admin and HOD<br/>overview, people, structure,<br/>timetable, news]
  end
  subgraph Supabase["Supabase (the database and the rules)"]
    AU[Auth: email + password]
    RLS{{Row-level security:<br/>each person sees only their own rows}}
    T[(terms, sections, subjects, faculty_assignments,<br/>class_group_students, timetable_slots)]
    AT[(attendance_sessions,<br/>attendance_records)]
    MK[(assessments, marks)]
    MN[(mentorships, mentor_alerts, profile_edit_requests,<br/>posts, certificates)]
    EF[Edge Function:<br/>check-certificate]
  end
  L -- sign in --> AU
  ST & FA & AD -- every query, as the signed-in person --> RLS
  RLS --> T & AT & MK & MN
  ST -- on upload --> EF
```

Every page is a thin HTML file in `web/<role>/` that loads `js/api.js` and its own
script from `js/pages/`. `api.js` holds the gate (signed in, past the forced
password change, the right role), draws the sidebar layout, and has the shared
helpers.

The browser key is public by design. What keeps one student out of another's
marks is row-level security in `supabase/migrations/`: the pages only decide
what to show, so a change to who can see what is a migration, never a page edit.

## The ideas the rest hangs off

- **Term → section → class.** Sections belong to an academic term; one is
  current, and pages show it. A *class* (`faculty_assignments`) is one teacher
  teaching one subject to a section.
- **Batches and electives.** A class can be for part of a section: a lab batch
  (`A1`, `A2`) or an elective (`Full Stack`). Its students are listed in
  `class_group_students`, and two such classes can share a period. Everything
  that asks "is this student in this class" goes through `public.in_class()`:
  the roll a teacher marks, a student's timetable and attendance, the exports.
- **Office admin and HOD.** Both use the `admin/` pages. The admin (`is_admin()`)
  changes the setup; the HOD (`is_hod()`) sees the same pages without the
  controls, and the database refuses their changes. `sees_department()` is
  either.
- **Mentors.** Every student has one mentor (`mentorships`), who sees their
  attendance and marks in every subject, sends alerts, opens locked profile
  sections and verifies certificates.
- **Certificates.** Students upload to a private Storage bucket; the
  `check-certificate` Edge Function reads each one and advises the mentor, who
  decides. (`backend/` is the original Python checker, kept for its Google Drive
  filing, which the app doesn't use.)
