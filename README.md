# NEST

Nurturing Education & Student Tracking: attendance, marks and mentoring for a
college department that runs on spreadsheets.

- **Student**: timetable, attendance, published marks, mentor and alerts, news, certificates, profile
- **Faculty**: mark attendance, enter and publish marks, class reports and Excel, mentees and their requests
- **Office admin**: sets up the department: sections, subjects, who teaches what, lab batches and electives, the timetable
- **HOD**: sees everything, changes none of the setup; attendance overview and students below 75%

## Run it

```
cp web/config.example.js web/config.js   # Supabase URL + publishable key
npm run dev                              # serves web/ on http://localhost:3000
```

Plain HTML, CSS and JavaScript, no build step. The database is Supabase; setting
one up is in [`docs/supabase-setup.md`](docs/supabase-setup.md).

## How it fits together

The browser talks to Supabase directly as the signed-in person. **Row-level
security decides who sees and changes what**; the pages only decide what to show.
So `supabase/migrations/` is the security of the whole app.

```
web/                 the app: <role>/ pages, js/pages/ one script each, js/api.js shared
supabase/            migrations (apply in filename order) and the check-certificate function
scripts/             imports: faculty, students and mentors, timetable
docs/                setup, accounts, how it works, what's next
```

More in [`docs/how-it-works.md`](docs/how-it-works.md), [`docs/accounts.md`](docs/accounts.md)
and [`docs/next-steps.md`](docs/next-steps.md).
