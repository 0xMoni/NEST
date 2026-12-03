#!/usr/bin/env python3
"""Import this term's students, with their mentors, from the department's
mentor list.

The mentor list is the one sheet the department keeps current: one tab per
section ("3-CSE A(I)", "5-CSE-B", "7-CSE C"…), a USN, a name and the mentor
on every row, and, since the December 2026 copy, an EMAIL ID column.
A student's address is the first of:

  the sheet  the EMAIL ID column (typos like "gamil.com" are corrected, and
             an address two students share is used for neither)
  --emails   an older roster .xlsx (the one scripts/import-roster.py reads);
             any USN found there gets that address. Leave it out for the
             2025-26 roster: its gmail addresses don't belong to the students
             on their rows, and some USN addresses are a row out.
  --extra    a CSV of name,email for students on the list with no USN yet
             (the sheet says DIPLOMA); they are matched by name
  anyone left gets <usn>@--domain

Mentor cells keep a history, newest first: "Mrs. A(Prof. B(Prof. C))".
The first name is the mentor now. Spellings vary ("Keshavan", "Dr..Keshavan",
"Mr. Kesavan"), so --aliases maps each spelling to a faculty email:

    spelling,email
    Dr. Keshavan,kesavan.mv@eastpoint.ac.in
    Prof NehaHarde,            <- blank: the student gets no mentor for now

Spellings are compared without titles, dots or spaces. One that is not in
the file stops a --commit; the dry run lists them.

Every file here holds real names, so keep them in private-data/ (ignored)
and note that nothing here prints a student's name or address.

    python3 scripts/import-students.py --file private-data/mentor-list.xlsx \\
        --emails private-data/roster.xlsx --extra private-data/extra.csv \\
        --aliases private-data/mentor-aliases.csv [--skip-sheet 8] [--commit]

Without --commit it reads, checks and reports, and writes nothing. Run again
once the college sends missing addresses: accounts already made keep their
password and get the new address.
"""

import argparse, csv, importlib.util, os, re, sys
from decimal import Decimal

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location("roster", os.path.join(HERE, "import-roster.py"))
roster = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(roster)

USN_RE = roster.USN_RE
# "3-CSE A(I)", "5-CSE-A", "7-CSE B ", "8-CSE-B": semester, department, section.
# The bracketed letter is the section's first-year name and is dropped.
SHEET_RE = re.compile(r"^\s*(\d)\s*-?\s*([A-Za-z]+)\s*[-_\s]\s*([A-Za-z])\s*(\(.*\))?\s*$")


def key(name):
    """A spelling with titles, dots and spaces taken out: 'Dr..Keshavan' -> 'keshavan'."""
    s = re.sub(r"^\s*((dr|mr|mrs|ms|prof)\b\.*\s*)+", "", (name or "").lower())
    return re.sub(r"[^a-z]", "", s)


def current_mentor(cell):
    return re.sub(r"\s+", " ", (cell or "").split("(")[0]).strip()


# Excel keeps some phone numbers as numbers, which come out as "7.204249908E9".
def phone_of(cell):
    v = (cell or "").strip()
    if re.fullmatch(r"\d+(\.\d+)?[eE]\+?\d+", v):
        v = format(Decimal(v), "f").split(".")[0]
    ph = re.sub(r"[^\d]", "", v.split("/")[0])
    return ph[-10:] if len(ph) >= 10 else ""


# Typing slips seen in the sheets: "gamil.com", "gmail.con".
DOMAIN_FIXES = {"gamil.com": "gmail.com", "gmial.com": "gmail.com", "gmail.con": "gmail.com",
                "gmail.co": "gmail.com", "gmai.com": "gmail.com"}


def email_of(cell):
    """-> (address, was it corrected), or ("", False) if the cell isn't an address."""
    e = re.sub(r"\s+", "", (cell or "")).lower().rstrip(".")
    if not re.fullmatch(r"[^@]+@[^@]+\.[a-z]{2,}", e):
        return "", False
    user, dom = e.split("@")
    return (f"{user}@{DOMAIN_FIXES[dom]}", True) if dom in DOMAIN_FIXES else (e, False)


def header(rows):
    """-> (row index, {usn, name, mentor, phone, email}) or None."""
    for i, r in enumerate(rows[:15]):
        low = {k: re.sub(r"\s+", " ", v.lower()) for k, v in r.items()}
        usn = next((k for k, v in low.items() if v == "usn"), None)
        if not usn:
            continue
        mentors = [k for k, v in sorted(low.items()) if "mentor" in v and "2nd" not in v]
        if not mentors:
            continue
        mentor = mentors[-1]
        # Two tabs label the student's name column "Mentor Name" as well; the
        # name is whichever named column comes first that isn't the mentor.
        name = next((k for k, v in sorted(low.items()) if "name" in v and k != mentor), None)
        phone = next((k for k, v in sorted(low.items())
                      if ("mobile" in v or "phone" in v) and "parent" not in v), None)
        email = next((k for k, v in sorted(low.items()) if "mail" in v), None)
        if name:
            return i, {"usn": usn, "name": name, "mentor": mentor, "phone": phone, "email": email}
    return None


def parse(path, skip):
    students, pending, problems = [], [], []
    for sheet, rows in roster.read_sheets(path):
        m = SHEET_RE.match(sheet)
        if not m:
            problems.append(("sheet", sheet.strip(), "skipped, not a section"))
            continue
        sem, dept, sec = int(m.group(1)), m.group(2).upper(), m.group(3).upper()
        label = f"{dept}-{sem}{sec}"
        if any(s and (label.startswith(f"{dept}-{s}") or s.lower() in sheet.lower()) for s in skip):
            problems.append(("sheet", sheet.strip(), "skipped (--skip-sheet)"))
            continue
        h = header(rows)
        if not h:
            problems.append(("sheet", sheet.strip(), "no header with USN and mentor"))
            continue
        start, cols = h
        for r in rows[start + 1:]:
            name = (r.get(cols["name"]) or "").strip()
            raw = (r.get(cols["usn"]) or "").upper().replace(" ", "")
            if not name or name.lower().startswith("signature"):
                continue
            row = {"usn": raw if USN_RE.match(raw) else None, "full_name": re.sub(r"\s+", " ", name).title(),
                   "mentor": current_mentor(r.get(cols["mentor"])), "dept": dept, "semester": sem,
                   "section": sec, "label": label, "email": "", "fixed": False, "phone": ""}
            if cols["phone"]:
                row["phone"] = phone_of(r.get(cols["phone"]))
            if cols["email"]:
                row["email"], row["fixed"] = email_of(r.get(cols["email"]))
            if row["usn"]:
                students.append(row)
            elif raw in ("DIPLOMA", ""):
                pending.append(row)
            else:
                problems.append((label, raw[:14], "not a USN"))
    return students, pending, problems


def address_changes(sb, everyone):
    """Accounts already made whose address the sheet now gives differently:
    [(id, usn, new address)]."""
    have, page = {}, 0
    while True:
        rows = sb._call("GET", "/rest/v1/profiles?select=id,usn,email&role=eq.student"
                               f"&usn=not.is.null&order=usn&limit=1000&offset={page * 1000}")
        have.update({r["usn"]: (r["id"], (r["email"] or "").lower()) for r in rows})
        if len(rows) < 1000:
            return [(have[s["usn"]][0], s["usn"], s["email"]) for s in everyone
                    if s["usn"] in have and have[s["usn"]][1] != s["email"]]
        page += 1


def change_addresses(sb, todo):
    """Apply them. One can wait on another (a row given its neighbour's address
    last time), so go round until nothing more moves. -> USNs left unchanged."""
    while todo:
        left = []
        for uid, usn, mail in todo:
            try:
                sb._call("PUT", f"/auth/v1/admin/users/{uid}", {"email": mail, "email_confirm": True})
            except RuntimeError:
                left.append((uid, usn, mail))
        if len(left) == len(todo):
            return [usn for _, usn, _ in left]
        todo = left
    return []


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--file", required=True, help="the mentor list .xlsx")
    ap.add_argument("--emails", help="an older roster .xlsx to take addresses from, by USN")
    ap.add_argument("--extra", help="CSV name,email for students with no USN yet")
    ap.add_argument("--aliases", required=True, help="CSV spelling,email for mentors")
    ap.add_argument("--skip-sheet", action="append", default=[], help="e.g. 8 to leave out 8th sem")
    ap.add_argument("--domain", default="eastpoint.ac.in")
    ap.add_argument("--commit", action="store_true")
    args = ap.parse_args()

    roster.env_from_local()
    url = os.environ.get("SUPABASE_URL") or os.environ.get("NEXT_PUBLIC_SUPABASE_URL")
    secret = os.environ.get("SUPABASE_SECRET_KEY")
    if not url or not secret:
        sys.exit("Missing SUPABASE_URL or SUPABASE_SECRET_KEY in .env.local")
    sb = roster.Supabase(url, secret)

    students, pending, problems = parse(args.file, args.skip_sheet)

    seen, unique, dupes = set(), [], 0
    for s in students:
        if s["usn"] in seen:
            dupes += 1
        else:
            seen.add(s["usn"]); unique.append(s)

    # addresses
    from_roster = {}
    if args.emails:
        old, _, _ = roster.parse(args.emails, None)
        from_roster = {o["usn"]: o["email"] for o in old if o["email"]}
    # The sheet's own address comes first, then last year's roster. An address
    # two students share can't sign in either of them, so neither keeps it.
    got_sheet = got_old = made_up = fixed = 0
    for s in unique:
        s["source"] = "sheet" if s["email"] else ""
        if not s["email"] and s["usn"] in from_roster:
            s["email"] = from_roster[s["usn"]].lower(); s["source"] = "roster"
    count = {}
    for s in unique:
        if s["email"]:
            count[s["email"]] = count.get(s["email"], 0) + 1
    shared_usns = []
    for s in unique:
        if s["email"] and count[s["email"]] > 1:
            shared_usns.append(s["usn"]); s["email"] = ""; s["source"] = ""
        if s["source"] == "sheet":
            got_sheet += 1; fixed += s["fixed"]
        elif s["source"] == "roster":
            got_old += 1
        else:
            s["email"] = f"{s['usn'].lower()}@{args.domain}"; made_up += 1

    extra = {}
    if args.extra:
        for r in csv.reader(open(args.extra, encoding="utf-8-sig")):
            if len(r) >= 2 and "@" in r[1]:
                extra[re.sub(r"[^a-z]", "", r[0].lower())] = r[1].strip().lower()
    no_usn_in, no_usn_out = [], 0
    for p in pending:
        k = re.sub(r"[^a-z]", "", p["full_name"].lower())
        hits = {v for n, v in extra.items() if n.startswith(k) or k.startswith(n)} if k else set()
        if len(hits) == 1:
            p["email"] = hits.pop(); no_usn_in.append(p)
        else:
            no_usn_out += 1
    everyone = unique + no_usn_in

    # mentors
    aliases = {}
    for r in csv.reader(open(args.aliases, encoding="utf-8-sig")):
        if r and r[0].strip() and r[0].strip().lower() != "spelling":
            aliases[key(r[0])] = (r[1].strip().lower() if len(r) > 1 else "")
    faculty = {p["email"].lower(): p["id"] for p in
               sb._call("GET", "/rest/v1/profiles?select=id,email&role=in.(faculty,admin)")}
    unknown, not_faculty, per_mentor, no_mentor = {}, set(), {}, 0
    for s in everyone:
        if not s["mentor"]:
            no_mentor += 1; s["mentor_id"] = None; continue
        k = key(s["mentor"])
        if k not in aliases:
            unknown[s["mentor"]] = unknown.get(s["mentor"], 0) + 1; s["mentor_id"] = None; continue
        mail = aliases[k]
        if not mail:
            no_mentor += 1; s["mentor_id"] = None; continue
        if mail not in faculty:
            not_faculty.add(mail); s["mentor_id"] = None; continue
        s["mentor_id"] = faculty[mail]
        per_mentor[mail] = per_mentor.get(mail, 0) + 1

    by_section = {}
    for s in everyone:
        by_section.setdefault((s["dept"], s["semester"], s["section"]), []).append(s)

    print(f"\n  {os.path.basename(args.file)}\n")
    for (d, sem, sec), g in sorted(by_section.items()):
        print(f"    {d}-{sem}{sec}  {len(g):>3} students, {sum(1 for s in g if s['mentor_id']):>3} with a mentor")
    print(f"\n    {len(everyone)} students in {len(by_section)} sections")
    print(f"    addresses: {got_sheet} from the sheet, {got_old} from the old roster, "
          f"{len(no_usn_in)} from --extra, {made_up} made up as <usn>@{args.domain}")
    if fixed:
        print(f"    {fixed} addresses had a typo in the domain (gamil.com, gmail.con), corrected")
    if shared_usns:
        print(f"    {len(shared_usns)} students share an address with another student, so it was not used: "
              + ", ".join(sorted(shared_usns)))
    if no_usn_in:
        print(f"    {len(no_usn_in)} have no USN yet and go in on their address alone")
    if no_usn_out:
        print(f"    {no_usn_out} rows with no USN and no address in --extra, left out")
    if dupes:
        print(f"    {dupes} USNs repeated on another tab, second one skipped")
    print(f"\n    mentors: {len(per_mentor)} faculty mentoring "
          f"{sum(per_mentor.values())} students; {no_mentor} students with no mentor on purpose")
    for mail, n in sorted(per_mentor.items(), key=lambda x: -x[1]):
        print(f"      {n:>3}  {mail}")
    if unknown:
        print(f"\n    {len(unknown)} mentor spellings not in {os.path.basename(args.aliases)}:")
        for k, n in sorted(unknown.items(), key=lambda x: -x[1]):
            print(f"      {n:>3}  {k}")
    if not_faculty:
        print(f"\n    In the aliases but no faculty account yet (those students get no mentor):")
        for m in sorted(not_faculty):
            print(f"      {m}")
    for where, what, why in problems:
        print(f"    {where}: {what} — {why}")

    moves = address_changes(sb, everyone)
    if moves:
        print(f"\n    {len(moves)} students already have an account under a different address; "
              "it will be changed to the one above")

    if not args.commit:
        print("\n  Nothing written. Re-run with --commit to create these accounts.\n")
        return
    if unknown:
        sys.exit("\n  Not writing: add the spellings above to the aliases file first.\n")

    stuck = change_addresses(sb, moves)
    if moves:
        print(f"\n    {len(moves) - len(stuck)} addresses changed"
              + (f"; not changed (address taken): {', '.join(stuck)}" if stuck else ""))

    password = roster.starting_password()
    made = existed = failed = linked = 0
    print()
    for (d, sem, sec), g in sorted(by_section.items()):
        sid = sb.section_id(d, sem, sec)
        ids = []
        for s in g:
            meta = {"full_name": s["full_name"], "role": "student", "usn": s["usn"],
                    "phone": s["phone"], "dept": d, "semester": sem}
            try:
                s["id"] = sb.create_user(s["email"], password, meta); made += 1
            except RuntimeError as e:
                q = (f"/rest/v1/profiles?usn=eq.{s['usn']}&select=id" if s["usn"]
                     else f"/rest/v1/profiles?email=eq.{s['email']}&select=id")
                rows = sb._call("GET", q)
                if rows:
                    s["id"] = rows[0]["id"]; existed += 1
                else:
                    failed += 1; s["id"] = None
                    print(f"      {s['usn'] or '(no USN)'}  {str(e)[:120]}")
            if s["id"]:
                ids.append(s["id"])
        refused = sb.enrol(sid, ids)
        pairs = [{"mentor_id": s["mentor_id"], "student_id": s["id"]} for s in g if s["id"] and s["mentor_id"]]
        for i in range(0, len(pairs), 100):
            sb._call("POST", "/rest/v1/mentorships?on_conflict=student_id", pairs[i:i + 100],
                     {"Prefer": "resolution=merge-duplicates"})
        linked += len(pairs)
        print(f"    {d}-{sem}{sec}  {len(ids) - len(refused):>3} enrolled, {len(pairs):>3} mentors linked"
              + (f", {len(refused)} already in another section" if refused else ""))
        failed += len(refused)

    print(f"\n    {made} created, {existed} already existed, {failed} failed or not enrolled, "
          f"{linked} mentor links\n")


if __name__ == "__main__":
    main()
