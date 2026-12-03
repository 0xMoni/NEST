# What's next

## Done

- Every page for students, faculty, the office admin and the HOD (see the README)
- Sign-in, forgot / reset password, change password, a forced change on first sign-in (paused, see below)
- Access rules for every table, checked against Supabase's advisor
- Terms, news & events, certificates with an automatic check (`check-certificate`), per-student reports
- Attendance to Excel: a class, or a whole section
- Lab batches and electives; two batches can share a period
- Office admin and a view-only HOD with an attendance overview
- The live project (Supabase, Mumbai) holds the real department: 31 faculty, the
  HOD, 870 students in 13 sections with their mentors, and the 3rd and 5th sem
  timetable

## Before the demo

- [ ] Host `web/` (Vercel) and set Supabase's **Site URL** and **Redirect URLs** to the real address
- [ ] Set up SMTP so password-reset emails come from the college, not Supabase's test sender

## Before handing the project over

- [ ] **Turn the first-sign-in password change back on**: `PASSWORD_CHANGE_PAUSED = false` in `web/js/api.js`. Everyone still on the default password is then made to pick their own.
- [ ] **Stop using the shared setup password `123456`.** Import any later batches without `ALLOW_WEAK_SEED`.
- [ ] Replace the demo office admin (`office.admin@example.com`) with the real office person.
- [ ] Check the list of admin and HOD accounts (query in `docs/supabase-setup.md`).

## Waiting on the college

- [ ] Real email addresses for students still on `<usn>@eastpoint.ac.in`; re-run `import-students.py` and they move over
- [ ] Accounts for teachers in the timetable or mentor list who don't have one yet; their classes and mentees are linked once they do
- [ ] 5th sem elective choices, and who is in which lab batch (today: halves by USN)
- [ ] The 7th and 8th sem timetables

## Needs a small server (Supabase Edge Functions)

- [ ] Sign in and reset with a USN instead of an email
- [ ] The office admin creates accounts and resets logins from the People page (today: the scripts)
- [ ] AI roadmap and quiz
- [ ] Certificates: read text from photos and scans (OCR)

## Later (see `docs/teacher-features.md`)

- [ ] The office admin enrols students and assigns mentors from the app (today: the import scripts)
- [ ] Tasks and reminders
- [ ] Notifications
