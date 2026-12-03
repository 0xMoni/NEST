#!/usr/bin/env python3
"""Load a term's subjects, who teaches what, lab batches, electives and the
weekly timetable from a JSON file written from the department's timetable.

The file (keep it in private-data/):

    {"subjects": [{"code": "24CS31", "name": "Engineering Mathematics",
                   "semester": 3, "credits": 4}, ...],
     "sections": {
       "CSE-3A": {
         "classes": {
           "MATHS":   {"subject": "24CS31", "teacher": "Mrs. T Thulasi"},
           "DS LAB":  {"subject": "24CSL35", "teacher": "…", "batches": ["A1", "A2"]},
           "PEC1":    {"electives": {"Full Stack": {"subject": "24CS55A", "teacher": "…"},
                                     "Cloud":      {"subject": "24CS55B", "teacher": "…"}}}
         },
         "week": {"Mon": ["MATHS", null, "DS LAB A1 / AEC LAB A2", ...6 periods], ...}
       }}}

Teachers are named exactly as on their NEST account; "?Name" marks someone
with no account yet, and their classes are left out (and listed). A period
is a class name, null (no subject teacher: aptitude, mentoring, NSS…), a
batch pair "DS LAB A1 / AEC LAB A2", or an elective name, which puts every
elective of that kind in the period.

Lab batches are filled by USN order, first half in the first batch, but only
while a batch is empty: once the HOD has changed one on the Structure page,
running this again leaves it alone. Elective groups start empty; the HOD
adds each student's choice.

Each run replaces the timetable of the sections in the file, so it is safe to
run again after correcting the file. Needs the 20261203000000_class_groups
migration.

    python3 scripts/import-timetable.py --file private-data/timetable.json [--commit]
"""
import argparse, importlib.util, json, os, sys, urllib.parse

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location("roster", os.path.join(HERE, "import-roster.py"))
roster = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(roster)

DAYS = {"Mon": 1, "Tue": 2, "Wed": 3, "Thu": 4, "Fri": 5, "Sat": 6}
q = urllib.parse.quote


def units(classes):
    """class name -> [(subject code, teacher, group or None)]"""
    out = {}
    for name, c in classes.items():
        if "electives" in c:
            out[name] = [(e["subject"], e["teacher"], g) for g, e in c["electives"].items()]
        elif "batches" in c:
            out[name] = [(c["subject"], c["teacher"], b) for b in c["batches"]]
        else:
            out[name] = [(c["subject"], c["teacher"], None)]
    return out


def cell_units(cell, by_class, where):
    """A period's text -> the (subject, teacher, group) units in it."""
    if cell is None:
        return []
    got = []
    for part in [p.strip() for p in cell.split("/")]:
        name, _, group = part.rpartition(" ")
        if name in by_class and any(u[2] == group for u in by_class[name]):
            got += [u for u in by_class[name] if u[2] == group]
        elif part in by_class:
            got += by_class[part]
        else:
            sys.exit(f"  {where}: '{part}' is not one of this section's classes")
    return got


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--file", required=True)
    ap.add_argument("--commit", action="store_true")
    args = ap.parse_args()

    roster.env_from_local()
    url = os.environ.get("SUPABASE_URL") or os.environ.get("NEXT_PUBLIC_SUPABASE_URL")
    secret = os.environ.get("SUPABASE_SECRET_KEY")
    if not url or not secret:
        sys.exit("Missing SUPABASE_URL or SUPABASE_SECRET_KEY in .env.local")
    sb = roster.Supabase(url, secret)
    data = json.load(open(args.file, encoding="utf-8"))

    faculty = {p["full_name"]: p["id"] for p in
               sb._call("GET", "/rest/v1/profiles?select=id,full_name&role=in.(faculty,admin)")}
    sections = {f"{s['dept']}-{s['semester']}{s['name']}": s["id"] for s in
                sb._call("GET", "/rest/v1/sections?select=id,dept,semester,name,academic_terms!inner(is_current)"
                                "&academic_terms.is_current=is.true")}

    missing, unknown, plan = {}, set(), []
    for label, sec in data["sections"].items():
        if label not in sections:
            sys.exit(f"  {label} is not a section in the current term")
        by_class = units(sec["classes"])
        slots = []
        for day, periods in sec["week"].items():
            if len(periods) != 6:
                sys.exit(f"  {label} {day}: {len(periods)} periods, expected 6")
            for p, cell in enumerate(periods, 1):
                for u in cell_units(cell, by_class, f"{label} {day} P{p}"):
                    slots.append((DAYS[day], p, u))
        keep = []
        for us in by_class.values():
            for u in us:
                t = u[1]
                if t.startswith("?"):
                    missing.setdefault(t[1:], set()).add(f"{label} {u[0]}" + (f" {u[2]}" if u[2] else ""))
                elif t not in faculty:
                    unknown.add(t)
                else:
                    keep.append(u)
        plan.append((label, keep, [s for s in slots if s[2] in keep], len(slots)))

    print(f"\n  {os.path.basename(args.file)}: {len(data['subjects'])} subjects, {len(plan)} sections\n")
    for label, keep, slots, all_slots in plan:
        groups = sum(1 for u in keep if u[2])
        print(f"    {label}  {len(keep):>2} classes ({groups} batches/electives), "
              f"{len(slots):>2} of {all_slots} periods" + ("" if len(slots) == all_slots else " (rest need a teacher account)"))

    # a teacher in two rooms at once
    seen, clashes = {}, []
    for label, keep, slots, _ in plan:
        for d, p, u in slots:
            k = (u[1], d, p)
            if k in seen and seen[k] != (label, u[0]):
                clashes.append(f"{u[1]} on day {d} P{p}: {seen[k][0]} {seen[k][1]} and {label} {u[0]}")
            seen.setdefault(k, (label, u[0]))
    if clashes:
        print(f"\n    {len(clashes)} periods where one teacher is in two sections (check the file):")
        for c in clashes[:12]:
            print(f"      {c}")
    if missing:
        print("\n    No NEST account yet, so their classes are left out:")
        for t, where in sorted(missing.items()):
            print(f"      {t}: {', '.join(sorted(where))}")
    if unknown:
        print("\n    Not the name of any faculty account (fix the file):")
        for t in sorted(unknown):
            print(f"      {t}")
        if args.commit:
            sys.exit("\n  Not writing until every teacher name matches an account.\n")

    if not args.commit:
        print("\n  Nothing written. Re-run with --commit.\n")
        return

    sb._call("POST", "/rest/v1/subjects?on_conflict=code", data["subjects"],
             {"Prefer": "resolution=merge-duplicates"})
    subject = {s["code"]: s["id"] for s in sb._call("GET", "/rest/v1/subjects?select=id,code")}

    print()
    for label, keep, slots, _ in plan:
        sid = sections[label]
        have = {(a["subject_id"], a["group_name"]): a for a in
                sb._call("GET", f"/rest/v1/faculty_assignments?select=id,subject_id,group_name,faculty_id&section_id=eq.{sid}")}
        ids = {}
        for code, teacher, group in keep:
            k = (subject[code], group)
            if k in have:
                a = have[k]
                if a["faculty_id"] != faculty[teacher]:
                    sb._call("PATCH", f"/rest/v1/faculty_assignments?id=eq.{a['id']}", {"faculty_id": faculty[teacher]})
            else:
                a = sb._call("POST", "/rest/v1/faculty_assignments",
                             {"section_id": sid, "subject_id": subject[code], "faculty_id": faculty[teacher], "group_name": group},
                             {"Prefer": "return=representation"})[0]
            ids[(code, teacher, group)] = a["id"]

        # lab batches: first half by USN in the first batch, while empty
        students = sorted(sb._call("GET", f"/rest/v1/section_students?select=student_id,profiles!inner(usn)&section_id=eq.{sid}"),
                          key=lambda r: (r["profiles"]["usn"] is None, r["profiles"]["usn"] or "", r["student_id"]))
        half, filled = (len(students) + 1) // 2, 0
        for name, c in data["sections"][label]["classes"].items():
            for i, b in enumerate(c.get("batches", [])):
                aid = ids.get((c["subject"], c["teacher"], b))
                if not aid or sb._call("GET", f"/rest/v1/class_group_students?select=student_id&assignment_id=eq.{aid}&limit=1"):
                    continue
                part = students[:half] if i == 0 else students[half:]
                if part:
                    sb._call("POST", "/rest/v1/class_group_students",
                             [{"assignment_id": aid, "student_id": s["student_id"]} for s in part])
                    filled += 1

        # the section's week, replaced
        all_ids = [a["id"] for a in sb._call("GET", f"/rest/v1/faculty_assignments?select=id&section_id=eq.{sid}")]
        if all_ids:
            sb._call("DELETE", f"/rest/v1/timetable_slots?assignment_id=in.({','.join(all_ids)})")
        rows = [{"assignment_id": ids[u], "day_of_week": d, "period": p} for d, p, u in slots]
        if rows:
            sb._call("POST", "/rest/v1/timetable_slots", rows)
        print(f"    {label}  {len(ids):>2} classes, {filled} batches filled, {len(rows):>2} periods on the timetable")
    print()


if __name__ == "__main__":
    main()
