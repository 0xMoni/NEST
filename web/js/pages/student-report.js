/* One student's report: details, attendance and published marks by subject,
   and verified certificates. For their mentor (from Mentees) and the HOD
   (from People). "Save as PDF" is the browser's print dialog: the page has
   print styles, so the PDF is the report without the sidebar or buttons.

   What shows is what the database lets this person read: a mentor sees their
   own mentees, the HOD anyone. Anyone else gets "not found". */
(async function () {
  'use strict';
  var N = NEST, sb = N.sb, esc = N.esc, must = N.must;
  var me = await N.requireRole(['faculty', 'admin', 'hod']);
  var term = await N.currentTerm();
  var dept = me.role === 'admin' || me.role === 'hod';
  var back = dept ? 'people.html' : 'mentees.html';
  var app = N.shell(me, { active: dept ? 'people' : 'mentees', title: 'Student report' });

  var sid = N.param('s');
  var p = sid && /^[0-9a-f-]{36}$/i.test(sid)
    ? (await must(sb.from('profiles').select('id, full_name, usn, dept, semester, email, phone, father_name, father_phone, mother_name, mother_phone').eq('id', sid).eq('role', 'student').maybeSingle())).data
    : null;
  if (!p) {
    app.innerHTML = '<div class="card"><p class="msg err">Student not found, or not one of your mentees.</p><a class="btn" href="' + back + '">Back</a></div>';
    return;
  }

  var allTerms = N.param('all') === '1';
  var scope = function (q) { return allTerms ? q : N.inTerm(q, 'term_id', term); };
  var res = await Promise.all([
    must(scope(sb.from('v_student_attendance').select('subject_code, subject_name, held, attended, percentage, short').eq('student_id', p.id)).order('subject_code')),
    must(scope(sb.from('v_student_scorecard').select('subject_code, subject_name, title, scored, max_marks, percentage').eq('student_id', p.id)).order('subject_code')),
    sb.from('mentorships').select('profiles!mentorships_mentor_id_fkey(full_name)').eq('student_id', p.id).maybeSingle(),
    sb.from('certificates').select('id, title, provider, issued_on, file_path').eq('student_id', p.id).eq('status', 'verified').order('issued_on', { ascending: false }),
    // not must(): a database from before 20261206000000_ai_resumes.sql has no ai_resume_reviews table
    sb.from('ai_resume_reviews').select('id, resume_title, target_role, overall_score, score_badge, review_data, created_at').eq('student_id', p.id).order('created_at', { ascending: false }).limit(5),
    sb.from('ai_roadmaps').select('id, career_goal, status, target_days, progress_state, verified_proofs, roadmap_data, updated_at').eq('student_id', p.id).order('created_at', { ascending: false }).limit(3),
    sb.from('mock_interviews').select('id, mode, round_type, target_role, status, overall_score, verdict, integrity_score, integrity_events, created_at, completed_at').eq('student_id', p.id).order('created_at', { ascending: false }).limit(5)
  ]);
  var att = res[0].data || [], marks = res[1].data || [];
  var mentor = res[2].data && res[2].data.profiles ? res[2].data.profiles.full_name : (me.role === 'faculty' ? me.full_name : null);
  var certs = res[3].error ? null : (res[3].data || []);
  var resumes = res[4].error ? null : (res[4].data || []);
  var roadmaps = res[5].error ? null : (res[5].data || []);
  var interviews = res[6].error ? null : (res[6].data || []);

  N.setHead(p.full_name, [p.usn, p.dept && p.semester ? p.dept + ' · Semester ' + p.semester : null].filter(Boolean).join(' · '));

  var held = 0, attended = 0;
  att.forEach(function (r) { held += Number(r.held); attended += Number(r.attended); });
  var overall = N.pct(attended, held);
  var short = att.filter(function (r) { return r.short; });

  // marks: one row per subject, each assessment as "IAT 1 18/25"
  var bySub = {};
  marks.forEach(function (m) {
    var s = bySub[m.subject_code] || (bySub[m.subject_code] = { name: m.subject_name, items: [], scored: 0, out: 0 });
    s.items.push(m);
    if (m.scored != null) { s.scored += Number(m.scored); s.out += Number(m.max_marks); }
  });
  var subs = Object.keys(bySub).sort();

  function dl(rows) {
    return '<dl class="kv">' + rows.filter(function (r) { return r[1]; }).map(function (r) { return '<dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd>'; }).join('') + '</dl>';
  }
  var num = function (v) { return Number(v) % 1 ? Number(v).toFixed(1) : String(Number(v)); };

  app.innerHTML =
    '<div class="row no-print" style="margin-bottom:16px;gap:8px;flex-wrap:wrap">' +
      '<button class="btn primary" id="print">Save as PDF</button>' +
      '<a class="btn" href="?s=' + encodeURIComponent(p.id) + (allTerms ? '' : '&all=1') + '">' + (allTerms ? 'This term only' : 'Include earlier terms') + '</a>' +
      '<a class="btn" href="' + back + '">Back</a></div>' +
    '<p class="dim" style="margin:0 0 16px">' + esc((allTerms ? 'All terms' : term ? term.name : 'All terms') + ' · prepared ' + N.fmtDate(N.localISO()) + ' by ' + me.full_name) + '</p>' +

    '<div class="grid2">' +
      '<section class="card"><div class="card-head"><h2>Student</h2></div>' +
        dl([['Name', p.full_name], ['USN', p.usn], ['Department', p.dept], ['Semester', p.semester ? String(p.semester) : ''], ['Email', p.email], ['Phone', p.phone], ['Mentor', mentor]]) + '</section>' +
      '<section class="card"><div class="card-head"><h2>Parents</h2></div>' +
        (p.father_name || p.mother_name
          ? dl([['Father', p.father_name], ['Father\'s phone', p.father_phone], ['Mother', p.mother_name], ['Mother\'s phone', p.mother_phone]])
          : '<p class="empty">Not filled in.</p>') + '</section>' +
    '</div>' +

    '<section class="card"><div class="card-head"><h2>Attendance</h2><span class="aside">' +
      (overall == null ? 'No classes marked' : 'Overall ' + overall + '% · ' + attended + ' of ' + held + ' classes') + '</span></div>' +
      (att.length ? '<div class="table-wrap"><table class="data"><thead><tr><th>Subject</th><th>Held</th><th>Attended</th><th>%</th><th></th></tr></thead><tbody>' +
        att.map(function (r) {
          return '<tr class="' + (r.short ? 'risk' : '') + '"><td class="subj">' + esc(r.subject_name) + ' <span class="code">' + esc(r.subject_code) + '</span></td>' +
            '<td class="n">' + r.held + '</td><td class="n">' + r.attended + '</td><td class="n">' + num(r.percentage) + '%</td>' +
            '<td>' + (r.short ? '<span class="pill risk">Below 75%</span>' : '<span class="pill ok">Fine</span>') + '</td></tr>';
        }).join('') + '</tbody></table></div>' +
        (short.length ? '<p class="foot-note">Below 75% in ' + short.length + ' subject' + (short.length === 1 ? '' : 's') + '.</p>' : '')
      : '<p class="empty">No attendance marked yet.</p>') + '</section>' +

    '<section class="card"><div class="card-head"><h2>Marks</h2><span class="aside">Published only</span></div>' +
      (subs.length ? '<div class="table-wrap"><table class="data"><thead><tr><th>Subject</th><th>Assessments</th><th>Total</th></tr></thead><tbody>' +
        subs.map(function (k) {
          var s = bySub[k];
          return '<tr><td class="subj">' + esc(s.name) + ' <span class="code">' + esc(k) + '</span></td>' +
            '<td>' + s.items.map(function (m) { return esc(m.title) + ' ' + (m.scored == null ? '—' : num(m.scored)) + '/' + num(m.max_marks); }).join(' · ') + '</td>' +
            '<td class="n">' + (s.out ? num(s.scored) + '/' + num(s.out) + ' (' + N.pct(s.scored, s.out) + '%)' : '—') + '</td></tr>';
        }).join('') + '</tbody></table></div>' : '<p class="empty">No marks published yet.</p>') + '</section>' +

    (certs === null ? '' :
    '<section class="card"><div class="card-head"><h2>Certificates</h2><span class="aside">Verified by the mentor</span></div>' +
      (certs.length ? '<ul class="list">' + certs.map(function (c) {
        return '<li><div class="list-row"><div><div class="title-line">' + esc(c.title) + '</div><div class="meta-line">' + esc([c.provider, c.issued_on ? N.fmtDate(c.issued_on) : null].filter(Boolean).join(' · ')) + '</div></div>' +
          // the HOD can take out one uploaded or verified by mistake; nobody else can remove a verified one
          (dept ? '<div class="row no-print"><button class="btn sm danger" data-rmcert="' + esc(c.id) + '">Remove</button></div>' : '') + '</div></li>';
      }).join('') + '</ul>' : '<p class="empty">None verified yet.</p>') + '<p class="msg no-print" id="certMsg" role="status"></p></section>') +

    (resumes === null ? '' :
    '<section class="card"><div class="card-head"><h2>ATS Resume Reviews</h2><span class="aside">Placement readiness · read-only</span></div>' +
      (resumes.length ? '<ul class="list">' + resumes.map(function (rv, idx) {
        var sc = Number(rv.overall_score || 0);
        var pCls = sc >= 80 ? 'ok' : sc >= 60 ? 'watch' : 'risk';
        var rd = rv.review_data || {};
        var pkg = rd.package_prediction || {};
        var gaps = (rd.loopholes || []).slice(0, 2).map(function (l) { return l.loophole; }).filter(Boolean);
        return '<li><div class="list-row" style="align-items:flex-start">' +
          '<div style="flex:1;min-width:240px">' +
            '<div class="title-line">' + esc(rv.resume_title) + ' <span class="pill ' + pCls + '">' + sc + '/100 · ' + esc(rv.score_badge) + '</span></div>' +
            '<div class="meta-line">' + esc(rv.target_role) + ' · ' + esc(N.fmtDateTime(rv.created_at)) +
              (pkg.current_bracket ? ' · Current est.: ' + esc(pkg.current_bracket) : '') +
              (pkg.potential_bracket ? ' → Unlocked: ' + esc(pkg.potential_bracket) : '') + '</div>' +
            (idx === 0 && rd.summary_critique ? '<p class="dim" style="margin:6px 0 0;font-size:14px">' + esc(rd.summary_critique) + '</p>' : '') +
            (idx === 0 && gaps.length ? '<div class="meta-line" style="margin-top:4px"><b>Top gaps to coach:</b> ' + esc(gaps.join(' · ')) + '</div>' : '') +
          '</div></div></li>';
      }).join('') + '</ul>' : '<p class="empty">No ATS resume reviews run yet.</p>') + '</section>') +

    (roadmaps === null ? '' :
    '<section class="card"><div class="card-head"><h2>AI Learning Roadmaps</h2><span class="aside">Self vs. verified proof · read-only</span></div>' +
      (roadmaps.length ? '<ul class="list">' + roadmaps.map(function (rm) {
        var ph = (rm.roadmap_data && rm.roadmap_data.phases) || [];
        var dn = (rm.progress_state && rm.progress_state.done) || {};
        var pr = rm.verified_proofs || {};
        var dates = (rm.progress_state && rm.progress_state.completed_dates) || [];
        var tot = 0, selfDone = 0, verDone = 0, verPh = 0;
        ph.forEach(function (x) {
          var cs = x.concepts || [];
          tot += cs.length;
          cs.forEach(function (c) { if (dn[c.id]) selfDone++; });
          if (pr[x.id]) { verPh++; verDone += cs.length; }
        });
        var sPct = tot ? Math.round((100 * selfDone) / tot) : 0;
        var vPct = tot ? Math.round((100 * verDone) / tot) : 0;
        return '<li><div class="list-row"><div>' +
          '<div class="title-line">' + esc(rm.career_goal) + ' <span class="pill ' + (rm.status === 'active' ? 'ok' : 'muted') + '">' + esc(rm.status || 'active') + '</span></div>' +
          '<div class="meta-line">Self-reported: <b>' + sPct + '%</b> (' + selfDone + '/' + tot + ') · Verified proofs: <b>' + vPct + '%</b> (' + verPh + '/' + ph.length + ' phases) · Active days: ' + dates.length +
            (rm.updated_at ? ' · Last active ' + esc(N.fmtDateTime(rm.updated_at)) : '') + '</div>' +
        '</div></div></li>';
      }).join('') + '</ul>' : '<p class="empty">No AI learning roadmaps started yet.</p>') + '</section>') +

    (interviews === null ? '' :
    '<section class="card"><div class="card-head"><h2>Mock Interviews &amp; Proctoring</h2><span class="aside">AI &amp; Faculty Panels · read-only</span></div>' +
      (interviews.length ? '<ul class="list">' + interviews.map(function (iv) {
        var stCls = iv.status === 'completed' ? 'ok' : iv.status === 'locked_violation' ? 'risk' : 'watch';
        var evCnt = Array.isArray(iv.integrity_events) ? iv.integrity_events.length : 0;
        return '<li><div class="list-row"><div>' +
          '<div class="title-line">' + esc(iv.target_role) + ' (' + esc(iv.mode.toUpperCase()) + ') <span class="pill ' + stCls + '">' + esc(iv.status) + '</span>' +
            (iv.overall_score != null ? ' <span class="pill muted">' + Number(iv.overall_score) + '/100 · ' + esc(iv.verdict || '') + '</span>' : '') + '</div>' +
          '<div class="meta-line">Round: ' + esc(iv.round_type || 'full_panel') + ' · Integrity: <b>' + Number(iv.integrity_score != null ? iv.integrity_score : 100) + '%</b> (' + evCnt + ' alerts)' +
            (iv.completed_at ? ' · Evaluated ' + esc(N.fmtDateTime(iv.completed_at)) : ' · Started ' + esc(N.fmtDateTime(iv.created_at))) + '</div>' +
        '</div></div></li>';
      }).join('') + '</ul>' : '<p class="empty">No mock interviews recorded yet.</p>') + '</section>');

  app.addEventListener('click', async function (e) {
    var b = e.target.closest('[data-rmcert]'); if (!b) return;
    var c = certs.find(function (x) { return x.id === b.getAttribute('data-rmcert'); });
    if (!c || !confirm('Remove "' + c.title + '" from ' + p.full_name + '\'s record? The file is deleted too, and this can\'t be undone.')) return;
    await N.busy(b, 'Removing…', async function () {
      var r = await sb.from('certificates').delete().eq('id', c.id).select('id');
      if (r.error) return N.say(N.$('certMsg'), 'err', r.error.message);
      if (!r.data || !r.data.length) return N.say(N.$('certMsg'), 'err', 'It could not be removed. Has 20261121000000_hod_removes_certificates.sql been run?');
      var f = await sb.storage.from('certificates').remove([c.file_path]);
      N.toast(f.error ? 'Removed from the record; the file could not be deleted: ' + f.error.message : 'Removed');
      b.closest('li').remove();
      certs = certs.filter(function (x) { return x.id !== c.id; });
    });
  });

  N.$('print').addEventListener('click', function () {
    var was = document.title;
    // the PDF's suggested file name
    document.title = 'NEST report ' + (p.usn || p.full_name) + ' ' + N.localISO();
    window.print();
    document.title = was;
  });
})();
