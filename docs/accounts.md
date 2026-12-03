# Accounts

## Who signs in

| Role | Who | Home |
| --- | --- | --- |
| `student` | every student, imported from the department's mentor list | dashboard |
| `faculty` | every teacher, imported from the faculty list | today's classes |
| `admin` | the department office: sets up sections, subjects, teachers, batches, the timetable | setup checklist |
| `hod` | the HOD: sees everything, changes none of the setup | attendance overview |

A role comes only from the account's `app_metadata`, which only the secret key
(the scripts) can set. Nobody can give themselves a role from the app.

Students and staff sign in with their **email**. Signing in with a USN needs a
server step (looking up an email from a USN can't be done safely in the
browser) and isn't built yet. Students with no email on file have
`<usn>@eastpoint.ac.in` until the college sends theirs.

## Making accounts

Accounts are made with the scripts, never from the app (that needs the secret
key, which can't be in a web page):

```
python3 scripts/import-faculty.py  --file private-data/faculty.csv [--commit]
python3 scripts/import-students.py --file private-data/mentor-list.xlsx \
    --extra private-data/students-no-usn.csv --aliases private-data/mentor-aliases.csv [--commit]
python3 scripts/import-timetable.py --file private-data/timetable.json [--commit]
```

Each shows what it would do and writes nothing without `--commit`, and each is
safe to run again: existing accounts keep their password. Every file in
`private-data/` holds real people and is gitignored.

The HOD is the faculty row whose designation says HOD; `import-faculty.py`
makes it `hod`. The office admin is made by hand with the secret key (role
`admin`). Until the real office person is known, a demo admin exists:
`office.admin@example.com`.

## Passwords

Every new account starts on a shared default and carries `must_change_password`;
the database clears it only when the password really changes. Normally the
account is sent to pick its own password before anything else.

**During setup this is paused**: `PASSWORD_CHANGE_PAUSED = true` in
`web/js/api.js`, and the real accounts were made on `123456`
(`ALLOW_WEAK_SEED=1 SEED_PASSWORD=123456`). Both are undone before handing over;
see [next-steps.md](next-steps.md). Anyone can change their own password on the
**Account** page, or with "Forgot password".

## A fresh project to develop against

For a new, empty Supabase project (never the live one):

```
node scripts/seed-dev-users.mjs      # one invented account per role
node scripts/seed-demo-section.mjs   # an invented CSE-5A: subjects, teachers, 24 students, a timetable
```

These are invented people with the password `123456`. Never seed them into the
live project: they are known credentials on a public repo.
