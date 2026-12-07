/* Student dashboard: attendance at a glance, today's classes, mentor alerts. */
(async function () {
  'use strict';
  var N = NEST, sb = N.sb, esc = N.esc, must = N.must;
  var me = await N.requireRole('student');
  var now = new Date(), dow = now.getDay(), hour = now.getHours();
  var greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  var app = N.shell(me, {
    active: 'home', docTitle: 'Dashboard',
    // the first word that isn't an initial: "K Rahul" -> Rahul, "Suman D S" -> Suman
    title: greeting + ', ' + (String(me.full_name || '').split(/\s+/).filter(function (w) { return /^[A-Za-z][A-Za-z'-]+$/.test(w); })[0] || me.full_name || 'there'),
    sub: N.DAYS[dow] + ' · ' + now.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })
  });

  var res = await Promise.all([
    must(sb.from('v_student_attendance').select('subject_code, subject_name, held, attended, percentage, short').eq('student_id', me.id).order('percentage', { ascending: true })),
    must(sb.from('timetable_slots').select('period, faculty_assignments!inner(subjects!inner(code, name))').eq('day_of_week', dow).order('period')),
    // v_my_mentor: the mentor's contact card only. Students can't read teachers' full profiles.
    must(sb.from('v_my_mentor').select('full_name, designation, cabin, office_hours').maybeSingle()),
    must(sb.from('mentor_alerts').select('id, kind, urgent, title, due_text').eq('student_id', me.id).is('acknowledged_at', null)
      .order('urgent', { ascending: false }).order('created_at', { ascending: false })),
    must(sb.from('v_student_scorecard').select('subject_code').eq('student_id', me.id)),
    sb.rpc('student_quiz_list').then(function (r) { return r.error ? [] : (r.data || []); }, function () { return []; }),
    sb.from('ai_resume_reviews').select('id, resume_title, target_role, overall_score, score_badge, created_at')
      .eq('student_id', me.id).order('created_at', { ascending: false }).limit(1)
      .then(function (r) { return r.error ? null : ((r.data && r.data[0]) || { empty: true }); }, function () { return null; }),
    sb.from('ai_roadmaps').select('id, career_goal, status, target_days, progress_state, verified_proofs, roadmap_data, updated_at')
      .eq('student_id', me.id).in('status', ['active', 'paused']).order('created_at', { ascending: false }).limit(1)
      .then(function (r) { return r.error ? null : ((r.data && r.data[0]) || { empty: true }); }, function () { return null; }),
    sb.from('mock_interviews').select('id, mode, target_role, status, overall_score, verdict, integrity_score, updated_at')
      .eq('student_id', me.id).order('updated_at', { ascending: false }).limit(1)
      .then(function (r) { return r.error ? null : ((r.data && r.data[0]) || { empty: true }); }, function () { return null; })
  ]);

  var rows = res[0].data || [], slots = res[1].data || [], alerts = res[3].data || [], marks = res[4].data || [], allQuizzes = res[5] || [];
  var latestResume = res[6];
  var activeRoadmap = res[7];
  var latestInterview = res[8];
  var liveQuizzes = allQuizzes.filter(function (q) {
    return q.status === 'live' && (!q.attempt_status || q.attempt_status === 'in_progress' || q.attempt_status === 'locked_violation');
  });
  var submittedQuizzes = allQuizzes.filter(function (q) { return q.attempt_status === 'submitted'; });
  var mentorRow = res[2].data || null;
  var mentor = mentorRow ? mentorRow.full_name : null;

  var held = 0, attended = 0;
  rows.forEach(function (r) { held += Number(r.held || 0); attended += Number(r.attended || 0); });
  var overall = N.pct(attended, held);
  var short = rows.filter(function (r) { return r.short; });
  var scoredSubjects = {}; marks.forEach(function (m) { scoredSubjects[m.subject_code] = 1; });
  var nScored = Object.keys(scoredSubjects).length;

  // Today's classes, and where we are in the day.
  var byPeriod = {}; slots.forEach(function (s) { byPeriod[s.period] = s.faculty_assignments.subjects; });
  var at = N.periodAt(now), onDay = dow >= 1 && dow <= 6;
  var cur = onDay && at.current ? byPeriod[at.current] : null;
  var upcoming = null;
  if (onDay) N.PERIODS.forEach(function (p) {
    if (!upcoming && byPeriod[p.n] && p.n !== at.current && (at.current ? p.n > at.current : (at.next !== null && p.n >= at.next))) upcoming = p.n;
  });
  var dayLine = !onDay ? "It's Sunday. Nothing scheduled."
    : !slots.length ? 'No classes scheduled today.'
    : cur ? 'Now: ' + cur.name + (upcoming ? ' · Next: ' + byPeriod[upcoming].name + ' at ' + N.PERIODS[upcoming - 1].from : '')
    : upcoming ? 'Next: ' + byPeriod[upcoming].name + ', period ' + upcoming + ' at ' + N.PERIODS[upcoming - 1].from
    : 'Nothing left today.';

  // Subject lines for the popovers. Below 75% says how many classes to attend to get back;
  // 75-80% says how many can still be missed.
  function subj(r) {
    var p = Number(r.percentage), h = Number(r.held), a = Number(r.attended);
    var cls = p < 75 ? 'risk' : p < 80 ? 'watch' : '';
    var canMiss = Math.floor(a / 0.75 - h);
    var hint = p < 75 ? 'Below 75%. Attend the next ' + Math.max(1, Math.ceil((0.75 * h - a) / 0.25)) + ' classes in a row to get back.'
      : p < 80 ? 'Close to the line. ' + (canMiss <= 0 ? 'One more miss drops it under 75%.' : 'You can miss ' + canMiss + ' more.') : '';
    return '<div class="gp-subj ' + cls + '"><span class="name">' + esc(r.subject_name || r.subject_code) + '</span><span class="pct">' + p + '%</span>' +
      '<span class="bar"><i style="width:' + Math.min(100, Math.max(0, p)) + '%"></i></span>' + (hint ? '<span class="hint">' + esc(hint) + '</span>' : '') + '</div>';
  }
  function pop(title, body, href, linkText) {
    return '<h3>' + title + '</h3>' + body + (href ? '<a class="gp-link" href="' + esc(N.url(href)) + '">' + linkText + ' →</a>' : '');
  }
  var popAtt = rows.length ? pop('Subjects to watch', (rows.filter(function (r) { return Number(r.percentage) < 80; }).map(subj).join('') || '<p class="gp-empty">Every subject is at 80% or above.</p>'), 'student/attendance.html', 'Full attendance') : '';
  var popShort = short.length ? pop('Below 75%', short.map(subj).join(''), 'student/attendance.html', 'Full attendance') : '';
  var popMarks = nScored ? pop('Marks published for', '<p class="gp-empty">' + Object.keys(scoredSubjects).map(esc).join(', ') + '</p>', 'student/scorecard.html', 'Open scorecard') : '';
  var popMentor = alerts.length ? pop('Waiting on you', alerts.slice(0, 3).map(function (a) {
    return '<div class="gp-alert"><div class="t">' + esc(a.title) + '</div><div class="d">' + (a.kind === 'meet' ? 'Meeting' : 'To do') + (a.due_text ? ' · ' + esc(a.due_text) : '') + '</div></div>';
  }).join(''), 'student/mentor.html', 'See all alerts') : '';

  var popN = 0;
  function stat(href, label, value, note, risk, extra, popHtml) {
    var id = 'gp' + (++popN);
    return '<div class="stat-hold"><a class="stat' + (risk ? ' is-risk' : '') + '" href="' + esc(N.url(href)) + '"' + (popHtml ? ' aria-describedby="' + id + '"' : '') + '>' +
      '<div class="eyebrow">' + label + '</div><div class="stat-value' + (extra || '') + '">' + value + '</div>' +
      '<div class="stat-note">' + note + '</div>' + '</a>' +
      (popHtml ? '<div class="gp-pop" id="' + id + '" role="tooltip">' + popHtml + '</div>' : '') + '</div>';
  }

  app.innerHTML =
    '<section class="stats" aria-label="Summary">' +
      stat('student/attendance.html', 'Attendance', overall === null ? '—' : overall + '<small>%</small>',
        held ? attended + ' of ' + held + ' classes · ' + (held - attended) + ' missed' : 'Nothing marked yet', overall !== null && overall < 75, '', popAtt) +
      stat('student/attendance.html', 'Subjects below 75%', rows.length ? String(short.length) : '—',
        short.length ? esc(short.map(function (s) { return s.subject_code + ' ' + s.percentage + '%'; }).join(', ')) : rows.length ? 'All above 75%' : 'Nothing marked yet', short.length > 0, '', popShort) +
      stat('student/scorecard.html', 'Scorecard', nScored ? nScored + '<small> subject' + (nScored === 1 ? '' : 's') + '</small>' : '—',
        nScored ? marks.length + ' published mark' + (marks.length === 1 ? '' : 's') : 'Nothing published yet', false, '', popMarks) +
      stat('student/mentor.html', 'Mentor', esc(mentor || 'Not assigned'),
        alerts.length ? '<b>' + alerts.length + ' thing' + (alerts.length === 1 ? '' : 's') + ' waiting on you</b>' : mentor ? 'Nothing outstanding' : 'The office assigns this', alerts.some(function (a) { return a.urgent; }), ' small', popMentor) +
    '</section>' +

    '<section class="card"><div class="card-head"><h2>Today</h2><span class="aside">' + esc(dayLine) + '</span></div>' +
      (!onDay || !slots.length ? '<p class="empty">No classes today.</p>' :
        '<div class="tiles">' + N.PERIODS.map(function (p) {
          var s = byPeriod[p.n], isNow = p.n === at.current && s;
          return '<div class="tile' + (isNow ? ' now' : '') + (s ? '' : ' free') + '">' +
            '<span class="per">P' + p.n + ' · ' + p.from + (isNow ? ' · NOW' : p.n === upcoming ? ' · NEXT' : '') + '</span>' +
            '<span class="nm">' + (s ? esc(s.name) : 'Free') + '</span>' +
            '<span class="code">' + (s ? esc(s.code) : '') + '</span></div>';
        }).join('') + '</div>') +
      '<p class="note"><a class="link" href="' + esc(N.url('student/timetable.html')) + '">Whole week</a></p>' +
    '</section>' +

    (alerts.length ?
      '<section class="card"><div class="card-head"><h2>From your mentor</h2><a class="btn sm" href="' + esc(N.url('student/mentor.html')) + '">Open</a></div>' +
        '<ul class="list">' + alerts.slice(0, 3).map(function (a) {
          return '<li><div class="list-row"><span class="row"><span class="dot' + (a.urgent ? ' risk' : '') + '"></span><span class="title-line">' + esc(a.title) + '</span></span>' +
            '<span class="dim">' + (a.kind === 'meet' ? 'Meeting' : 'To do') + (a.due_text ? ' · ' + esc(a.due_text) : '') + '</span></div></li>';
        }).join('') + '</ul>' +
        (alerts.length > 3 ? '<p class="note">and ' + (alerts.length - 3) + ' more.</p>' : '') +
      '</section>' : '') +

    (liveQuizzes.length ?
      '<section class="card"><div class="card-head"><h2>Live quizzes</h2><a class="btn sm" href="' + esc(N.url('student/quizzes.html')) + '">All quizzes</a></div>' +
        '<ul class="list">' + liveQuizzes.slice(0, 3).map(function (q) {
          var lbl = q.attempt_status === 'in_progress' ? 'Resume' : q.attempt_status === 'locked_violation' ? (q.retry_status === 'approved' ? 'Start retry' : 'Locked') : 'Attend';
          return '<li><div class="list-row"><span><span class="title-line">' + esc(q.title) + '</span> <span class="dim">' + esc(q.topic || 'General') + ' · ' + q.question_count + ' Qs</span></span>' +
            '<a class="btn sm primary" href="' + esc(N.url('student/quizzes.html?quiz=' + encodeURIComponent(q.quiz_id))) + '">' + lbl + '</a></div></li>';
        }).join('') + '</ul></section>'
      : submittedQuizzes.length ?
      '<section class="card"><div class="card-head"><h2>Recent quizzes</h2><a class="btn sm" href="' + esc(N.url('student/quizzes.html')) + '">All quizzes</a></div>' +
        '<ul class="list">' + submittedQuizzes.slice(0, 3).map(function (q) {
          return '<li><div class="list-row"><span><span class="title-line">' + esc(q.title) + '</span> <span class="dim">Score ' + Number(q.score) + '/' + Number(q.max_score) + ' · ' + esc(q.topic || 'General') + '</span></span>' +
            '<a class="btn sm" href="' + esc(N.url('student/quizzes.html?quiz=' + encodeURIComponent(q.quiz_id))) + '">Scorecard</a></div></li>';
        }).join('') + '</ul></section>' : '') +

    (!latestResume ? ''
      : latestResume.empty
        ? '<section class="card"><div class="card-head"><h2>ATS Resume Scorer</h2><a class="btn sm primary" href="' + esc(N.url('student/resume.html')) + '">Score resume</a></div>' +
            '<p class="dim" style="margin:0">Check ATS parsability, estimated LPA placement bracket, X-Y-Z bullet rewrites, and your 48-hour action checklist.</p></section>'
        : '<section class="card"><div class="card-head"><h2>Latest ATS Resume</h2><a class="btn sm" href="' + esc(N.url('student/resume.html')) + '">All reviews</a></div>' +
            '<div class="list-row"><span><span class="title-line">' + esc(latestResume.resume_title) + '</span> ' +
              '<span class="pill ' + (Number(latestResume.overall_score) >= 80 ? 'ok' : Number(latestResume.overall_score) >= 60 ? 'watch' : 'risk') + '">' + Number(latestResume.overall_score) + '/100 · ' + esc(latestResume.score_badge) + '</span> ' +
              '<span class="dim">' + esc(latestResume.target_role) + '</span></span>' +
              '<a class="btn sm primary" href="' + esc(N.url('student/resume.html?review=' + encodeURIComponent(latestResume.id))) + '">Open report</a></div></section>') +

    (!activeRoadmap ? ''
      : activeRoadmap.empty
        ? '<section class="card"><div class="card-head"><h2>AI Learning Roadmap</h2><a class="btn sm primary" href="' + esc(N.url('student/roadmap.html')) + '">Build roadmap</a></div>' +
            '<p class="dim" style="margin:0">Set your target role plus weekday &amp; weekend study hours to generate a day-by-day Learn/Build/Recall plan with verified resources.</p></section>'
        : (function () {
            var phases = (activeRoadmap.roadmap_data && activeRoadmap.roadmap_data.phases) || [];
            var doneMap = (activeRoadmap.progress_state && activeRoadmap.progress_state.done) || {};
            var proofsMap = activeRoadmap.verified_proofs || {};
            var tot = 0, dn = 0, ver = 0;
            phases.forEach(function (ph) {
              var cs = ph.concepts || [];
              tot += cs.length;
              cs.forEach(function (c) { if (doneMap[c.id]) dn++; });
              if (proofsMap[ph.id]) ver += cs.length;
            });
            var ready = tot ? Math.round((100 * dn / tot) * 0.4 + (100 * ver / tot) * 0.6) : 0;
            return '<section class="card"><div class="card-head"><h2>Active AI Roadmap</h2><a class="btn sm" href="' + esc(N.url('student/roadmap.html')) + '">Full plan</a></div>' +
              '<div class="list-row"><span><span class="title-line">' + esc(activeRoadmap.career_goal) + '</span> ' +
                '<span class="pill ' + (ready >= 70 ? 'ok' : 'watch') + '">' + ready + '% ready</span> ' +
                '<span class="dim">' + dn + '/' + tot + ' concepts · ' + Number(activeRoadmap.target_days || 30) + 'd</span></span>' +
                '<a class="btn sm primary" href="' + esc(N.url('student/roadmap.html')) + '">Start learning</a></div></section>';
          })()) +

    (!latestInterview ? ''
      : latestInterview.empty
        ? '<section class="card"><div class="card-head"><h2>Mock Interview Studio</h2><a class="btn sm primary" href="' + esc(N.url('student/interview.html')) + '">Start mock interview</a></div>' +
            '<p class="dim" style="margin:0">Practice full-width camera/mic AI mocks or book a live Faculty Panel with coding tasks, resume claim verification, and proctoring.</p></section>'
        : '<section class="card"><div class="card-head"><h2>Mock Interview Studio</h2><a class="btn sm" href="' + esc(N.url('student/interview.html')) + '">All sessions</a></div>' +
            '<div class="list-row"><span><span class="title-line">' + esc(latestInterview.target_role) + ' (' + esc(latestInterview.mode.toUpperCase()) + ')</span> ' +
              (latestInterview.overall_score != null
                ? '<span class="pill ' + (Number(latestInterview.overall_score) >= 80 ? 'ok' : Number(latestInterview.overall_score) >= 62 ? 'watch' : 'risk') + '">' + Number(latestInterview.overall_score) + '/100 · ' + esc(latestInterview.verdict || '') + '</span>'
                : '<span class="pill watch">' + esc(latestInterview.status) + '</span>') +
              '</span><a class="btn sm primary" href="' + esc(N.url('student/interview.html')) + '">' +
                (latestInterview.status === 'paused_saved' || latestInterview.status === 'in_progress' ? 'Resume interview' : 'Open studio') + '</a></div></section>');
  // Floating mentor pill: tap to open a small card, minimise it again. Remembered on this device.
  if (mentorRow) {
    var KEY = 'nest.mentorOpen', open = false;
    try { open = localStorage.getItem(KEY) === '1'; } catch (e) { open = false; }
    var ini = N.initials(mentorRow.full_name);
    var where = [mentorRow.cabin, mentorRow.office_hours].filter(Boolean).join(' · ');
    var wrap = document.createElement('aside');
    wrap.className = 'mp-wrap' + (open ? ' expanded' : '');
    wrap.setAttribute('aria-label', 'Your mentor');
    wrap.innerHTML =
      '<div class="mp-card" id="mpCard"><div class="mp-top"><span class="eyebrow">Your mentor</span>' +
        '<button class="mp-x" type="button" id="mpMin" aria-label="Minimise mentor card"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 9l6 6 6-6"/></svg></button></div>' +
        '<div class="mp-row"><div class="mp-avatar" aria-hidden="true">' + esc(ini) + '</div><div><p class="mp-name">' + esc(mentorRow.full_name) + '</p>' +
        (mentorRow.designation ? '<div class="mp-dept">' + esc(mentorRow.designation) + '</div>' : '') + '</div></div>' +
        '<div class="mp-where">' + esc(where) + '</div>' +
        '<a class="btn primary mp-go" href="' + esc(N.url('student/mentor.html')) + '">Contact mentor</a></div>' +
      '<button class="mp-pill" type="button" id="mpPill" aria-expanded="' + open + '" aria-controls="mpCard"><span class="mp-avatar sm" aria-hidden="true">' + esc(ini) + '</span>' +
        '<span class="mp-pill-txt"><b>' + esc(mentorRow.full_name) + '</b><small>Your mentor</small></span></button>';
    document.body.appendChild(wrap);
    var setOpen = function (o) {
      wrap.classList.toggle('expanded', o);
      document.getElementById('mpPill').setAttribute('aria-expanded', o ? 'true' : 'false');
      try { localStorage.setItem(KEY, o ? '1' : '0'); } catch (e) { /* not remembered */ }
    };
    document.getElementById('mpPill').addEventListener('click', function () { setOpen(true); wrap.querySelector('.mp-go').focus(); });
    document.getElementById('mpMin').addEventListener('click', function () { setOpen(false); document.getElementById('mpPill').focus(); });
  }
})();
