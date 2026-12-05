/* Overview. The office admin sees how much of the department is set up and
   what is missing; the HOD sees how the department is doing: attendance by
   section, and who is below 75%. Both get the section's attendance in Excel. */
(async function () {
  'use strict';
  var N = NEST, sb = N.sb, esc = N.esc, must = N.must;
  var me = await N.requireRole(['admin', 'hod']);
  var term = await N.currentTerm();   // pages show the current term's sections
  var hod = me.role === 'hod';
  var app = N.shell(me, { active: 'home', title: 'Overview', sub: hod ? 'How the department is doing this term.' : 'The department at a glance.' });

  function count(table, filter) {
    var q = sb.from(table).select('*', { count: 'exact', head: true });
    if (filter) q = filter(q);
    return must(q).then(function (r) { return r.count || 0; });
  }
  var c = await Promise.all([
    count('profiles', function (q) { return q.eq('role', 'student'); }),
    count('profiles', function (q) { return q.eq('role', 'faculty'); }),
    count('sections'), count('subjects'), count('faculty_assignments'), count('timetable_slots'),
    count('mentorships'), count('section_students'),
    count('profiles', function (q) { return q.eq('must_change_password', true); }),
    sb.from('quizzes').select('id, status').then(function (r) { return r.error ? null : (r.data || []); }, function () { return null; }),
    sb.from('quiz_retry_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending').then(function (r) { return r.error ? 0 : (r.count || 0); }, function () { return 0; })
  ]);
  var secs = (await must(N.inTerm(sb.from('sections').select('id, dept, semester, name'), 'term_id', term))).data || [];
  secs.sort(function (a, b) { return N.sectionLabel(a).localeCompare(N.sectionLabel(b)); });
  var students = c[0], faculty = c[1], sections = c[2], subjects = c[3], assignments = c[4], slots = c[5], mentored = c[6], enrolled = c[7], defaultPw = c[8];
  var quizRows = c[9], quizPending = c[10] || 0;
  var quizLive = (quizRows || []).filter(function (q) { return q.status === 'live'; }).length;
  var quizDraft = (quizRows || []).filter(function (q) { return q.status === 'draft'; }).length;

  function stat(href, label, value, note, risk) {
    return '<a class="stat' + (risk ? ' is-risk' : '') + '" href="' + href + '"><div class="eyebrow">' + label + '</div><div class="stat-value">' + value + '</div><div class="stat-note">' + note + '</div></a>';
  }
  // What still needs doing, in the order things depend on each other.
  var todo = [];
  if (!sections) todo.push(['Create a section', 'structure.html']);
  if (!subjects) todo.push(['Add the subjects', 'structure.html']);
  if (sections && subjects && !assignments) todo.push(['Assign a teacher to each subject in each section', 'structure.html']);
  if (assignments && !slots) todo.push(['Build the timetable', 'timetable.html']);
  if (students > enrolled) todo.push([(students - enrolled) + ' student account' + (students - enrolled === 1 ? ' is' : 's are') + ' not enrolled in a section (done by the import script for now)', 'people.html']);
  if (students > mentored) todo.push([(students - mentored) + ' student' + (students - mentored === 1 ? ' has' : 's have') + ' no mentor (assigned by the import script for now)', 'people.html']);

  var excel =
    // A section's attendance as one Excel file: every subject side by side, then one register sheet per subject.
    '<section class="card"><div class="card-head"><h2>Attendance in Excel</h2></div>' +
      (secs.length
        ? '<div class="tools" style="align-items:flex-end;margin:0"><label class="field" style="min-width:200px">Section<select id="xsec">' +
            secs.map(function (x) { return '<option value="' + esc(x.id) + '">' + esc(N.sectionLabel(x)) + '</option>'; }).join('') +
          '</select></label><div id="xbtns"></div></div>' +
          '<p class="foot-note">Every subject\'s percentage per student, who is below 75%, and the full date-by-date register for each subject.</p>'
        : '<p class="empty">No sections yet.</p>') +
    '</section>';

  var quizzesCard =
    '<section class="card"><div class="card-head"><h2>Quizzes</h2>' +
      '<div class="row">' +
        (quizPending ? '<a class="btn sm" href="quizzes.html?tab=retries"><span class="pill risk" style="margin-right:4px">' + quizPending + '</span> Retry requests</a>' : '') +
        '<a class="btn sm" href="quizzes.html">Open quizzes</a>' +
        (hod ? '' : '<a class="btn sm primary" href="quizzes.html?tab=builder">+ New quiz</a>') +
      '</div></div>' +
      (quizRows === null
        ? '<p class="dim" style="margin:0">Open <a class="link" href="quizzes.html">Quizzes</a> to create manual or AI quizzes, monitor leaderboards, and review retry permissions.</p>'
        : '<p style="margin:0"><b>' + quizLive + '</b> live · <b>' + quizDraft + '</b> draft · <b>' + quizRows.length + '</b> total across the department' +
            (quizPending ? ' · <b style="color:var(--risk)">' + quizPending + ' locked student retry request' + (quizPending === 1 ? '' : 's') + ' waiting</b>' : '') + '.</p>') +
    '</section>';

  if (hod) {
    await hodView();
    if (secs.length) N.exportXlsx.buttons(N.$('xbtns'), me, function () { return N.exportXlsx.sectionWorkbook(N.$('xsec').value); });
    return;
  }

  app.innerHTML =
    '<section class="stats">' +
      stat('people.html', 'Students', students, enrolled + ' enrolled in a section') +
      stat('people.html', 'Faculty', faculty, mentored + ' students have a mentor') +
      stat('structure.html', 'Sections & subjects', sections + '<small> / ' + subjects + '</small>', assignments + ' teaching assignments') +
      stat('timetable.html', 'Timetable', slots + '<small> periods</small>', 'set across all sections') +
    '</section>' +
    (defaultPw ? '<div class="banner">' + defaultPw + ' account' + (defaultPw === 1 ? ' is' : 's are') + ' still on the default password. They are asked to pick their own the next time they sign in.</div>' : '') +
    '<section class="card"><div class="card-head"><h2>Still to do</h2></div>' +
      (todo.length ? '<ul class="list">' + todo.map(function (t) { return '<li><div class="list-row"><span>' + esc(t[0]) + '</span><a class="link" href="' + t[1] + '">Open</a></div></li>'; }).join('') + '</ul>'
                   : '<p class="empty">Everything is set up.</p>') +
    '</section>' + quizzesCard + excel;

  if (secs.length) N.exportXlsx.buttons(N.$('xbtns'), me, function () { return N.exportXlsx.sectionWorkbook(N.$('xsec').value); });

  // ---------------------------------------------------------------- the HOD

  async function hodView() {
    var rows = (await N.mustAll(function () {
      return N.inTerm(sb.from('v_student_attendance').select('student_id, section_id, subject_code, subject_name, held, attended, percentage, short'), 'term_id', term)
        .order('student_id').order('subject_code');
    })).data || [];
    var label = {}; secs.forEach(function (x) { label[x.id] = N.sectionLabel(x); });

    // per student: overall %, and the subjects below 75%
    var st = {};
    rows.forEach(function (r) {
      var s = st[r.student_id] || (st[r.student_id] = { id: r.student_id, section: r.section_id, held: 0, attended: 0, short: [] });
      s.held += Number(r.held); s.attended += Number(r.attended);
      if (r.short) s.short.push(r.subject_name || r.subject_code);
    });
    var list = Object.keys(st).map(function (k) { var s = st[k]; s.pct = N.pct(s.attended, s.held); return s; });
    var atRisk = list.filter(function (s) { return s.short.length; }).sort(function (a, b) { return a.pct - b.pct; });

    // per section
    var bySec = {};
    list.forEach(function (s) {
      var x = bySec[s.section] || (bySec[s.section] = { held: 0, attended: 0, students: 0, risk: 0 });
      x.held += s.held; x.attended += s.attended; x.students++; if (s.short.length) x.risk++;
    });

    var names = {};
    var top = atRisk.slice(0, 25);
    if (top.length) {
      var pr = await must(sb.from('profiles').select('id, full_name, usn').in('id', top.map(function (s) { return s.id; })));
      (pr.data || []).forEach(function (p) { names[p.id] = p; });
    }

    var overall = N.pct(list.reduce(function (n, s) { return n + s.attended; }, 0), list.reduce(function (n, s) { return n + s.held; }, 0));
    app.innerHTML =
      '<section class="stats">' +
        stat('people.html', 'Students', students, enrolled + ' in a section') +
        stat('people.html', 'Faculty', faculty, assignments + ' classes taught') +
        '<div class="stat"><div class="eyebrow">Attendance</div><div class="stat-value">' + (overall === null ? '—' : overall + '<small>%</small>') + '</div><div class="stat-note">across every class marked this term</div></div>' +
        '<div class="stat' + (atRisk.length ? ' is-risk' : '') + '"><div class="eyebrow">Below 75%</div><div class="stat-value">' + atRisk.length + '</div><div class="stat-note">students short in at least one subject</div></div>' +
      '</section>' +
      '<section class="card"><div class="card-head"><h2>Attendance by section</h2><span class="aside">' + (term ? esc(term.name) : '') + '</span></div>' +
        (!rows.length ? '<p class="empty">No attendance has been marked yet this term.</p>' :
          '<div class="table-wrap"><table class="data"><thead><tr><th>Section</th><th>Students marked</th><th>Attendance</th><th>Below 75%</th></tr></thead><tbody>' +
          secs.filter(function (x) { return bySec[x.id]; }).map(function (x) {
            var b = bySec[x.id], p = N.pct(b.attended, b.held);
            return '<tr><td class="subj">' + esc(label[x.id]) + '</td><td class="n">' + b.students + '</td>' +
              '<td class="n">' + (p === null ? '—' : p + '%') + '</td>' +
              '<td>' + (b.risk ? '<span class="pill risk">' + b.risk + '</span>' : '<span class="pill ok">0</span>') + '</td></tr>';
          }).join('') + '</tbody></table></div>') +
      '</section>' +
      '<section class="card"><div class="card-head"><h2>Students below 75%</h2><span class="aside">' + (atRisk.length > top.length ? 'Lowest ' + top.length + ' of ' + atRisk.length : atRisk.length || '') + '</span></div>' +
        (!atRisk.length ? '<p class="empty">' + (rows.length ? 'No one is below 75% in any subject.' : 'Nothing to show until attendance is marked.') + '</p>' :
          '<div class="table-wrap"><table class="data"><thead><tr><th>Student</th><th>Section</th><th>Overall</th><th>Short in</th></tr></thead><tbody>' +
          top.map(function (s) {
            var p = names[s.id] || {};
            return '<tr><td class="subj"><a class="link" href="student.html?s=' + encodeURIComponent(s.id) + '">' + esc(p.full_name || '—') + '</a> <span class="code">' + esc(p.usn || '') + '</span></td>' +
              '<td>' + esc(label[s.section] || '') + '</td><td class="n">' + (s.pct === null ? '—' : s.pct + '%') + '</td><td class="dim">' + esc(s.short.join(', ')) + '</td></tr>';
          }).join('') + '</tbody></table></div>') +
      '</section>' + quizzesCard + excel;
  }
})();
