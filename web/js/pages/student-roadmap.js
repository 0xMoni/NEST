/* Student AI Learning Roadmap:
   - Role & Skill setup with optional ATS Resume gap sync + Weekday/Weekend budgets
   - Deterministic day-by-day packing + Adaptive Drift Rebalancer + Exam Survival Mode
   - Interactive Start Learning workspace (Learn / Build / Recall tabs, Study Timer, Notes)
   - Proof-of-Work Phase Gates (GitHub link, 3-Q Server-Graded Micro-Quiz, Verified Cert link)
   - Anonymous Cohort Benchmarking, ATS Boost Bullets, Broken-Link Flagging, .ics Export */
(async function () {
  'use strict';
  var N = NEST, sb = N.sb, esc = N.esc;
  var me = await N.requireRole('student');
  var app = N.shell(me, {
    active: 'roadmap',
    title: 'AI Learning Roadmap',
    sub: 'Pick a target role, set your weekday & weekend study hours, and track verified skill mastery.'
  });

  var ROLES = [
    'Full Stack Developer',
    'Frontend Engineer (React / Next.js)',
    'Backend Engineer (Node / Python / Java)',
    'Cloud & DevOps Engineer',
    'AI / ML & Data Science Engineer',
    'DSA & Placement Prep'
  ];

  var state = {
    schemaMissing: false,
    allRoadmaps: [],
    active: null,
    certs: [],
    atsGaps: [],
    cohort: null,
    selectedDay: 1,
    activeTab: {},      // conceptId -> 'learn' | 'build' | 'recall'
    revealedQa: {},     // conceptId-idx -> boolean
    showSetup: false,
    showRebalance: false,
    loading: false,
    error: '',
    setup: {
      career_goal: 'Full Stack Developer',
      skill_level: 'beginner',
      total_days: 30,
      weekday_minutes: 60,
      weekend_minutes: 180,
      use_ats_gaps: true
    },
    quiz: null,         // { phaseId, phaseTitle, token, questions, picks, submitting, result }
    timer: { sec: 25 * 60, running: false, handle: null }
  };

  function clamp(v, lo, hi, fb) {
    var n = Math.round(Number(v));
    if (!isFinite(n)) return fb;
    return Math.max(lo, Math.min(hi, n));
  }

  function addDaysISO(baseIso, off) {
    var d = new Date(baseIso + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + off);
    return {
      iso: d.toISOString().slice(0, 10),
      isWeekend: d.getUTCDay() === 0 || d.getUTCDay() === 6,
      label: d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
    };
  }

  // Mirrors server deterministic schedule packer so day sliders & rebalance render live cleanly.
  function buildSchedule(row) {
    var data = row.roadmap_data || {};
    var phases = Array.isArray(data.phases) ? data.phases : [];
    var sc = row.schedule_config || {};
    var mode = sc.mode === 'exam_survival' ? 'exam_survival' : 'normal';
    var wd = clamp(sc.weekday_minutes, 15, 480, 60);
    var we = clamp(sc.weekend_minutes, 15, 600, 180);
    var ov = sc.day_overrides && typeof sc.day_overrides === 'object' ? sc.day_overrides : {};
    var done = (row.progress_state && row.progress_state.done) || {};
    var base = /^\d{4}-\d{2}-\d{2}$/.test(String(sc.start_date || ''))
      ? sc.start_date : N.localISO(new Date());
    var totalDays = clamp(row.target_days, 7, 180, 30);

    var skipMap = {};
    (Array.isArray(sc.skipped_ids) ? sc.skipped_ids : []).forEach(function (id) { skipMap[id] = 1; });

    var flat = [];
    phases.forEach(function (ph) {
      (ph.concepts || []).forEach(function (c) {
        if (skipMap[c.id]) return;
        flat.push(Object.assign({ phase_id: ph.id, phase_title: ph.title }, c));
      });
    });

    var days = [];
    if (mode === 'exam_survival') {
      var pending = flat.filter(function (c) { return !done[c.id]; });
      var pool = pending.length ? pending : flat;
      var sprintDays = Math.min(totalDays, Math.max(7, Math.min(14, pool.length || 7)));
      for (var s = 0; s < sprintDays; s++) {
        var si = addDaysISO(base, s);
        var concept = pool[s % Math.max(1, pool.length)];
        days.push({
          day_number: s + 1, date_iso: si.iso, label: si.label, is_weekend: si.isWeekend,
          budget_minutes: 20, planned_minutes: concept ? 15 : 0, mode: 'exam_survival',
          items: concept ? [Object.assign({}, concept, { allocated_minutes: 15 })] : []
        });
      }
      return { days: days, unscheduled: 0 };
    }

    var idx = 0;
    for (var d = 0; d < totalDays && idx < flat.length; d++) {
      var info = addDaysISO(base, d);
      var key = String(d + 1);
      var defMin = info.isWeekend ? we : wd;
      var budget = clamp(ov[key], 15, 600, defMin);
      var items = [], used = 0;
      while (idx < flat.length) {
        var item = flat[idx];
        var dur = clamp(item.est_minutes, 15, 240, 45);
        if (items.length > 0 && used + dur > Math.round(budget * 1.15)) break;
        var alloc = items.length === 0 && dur > Math.round(budget * 1.15) ? budget : dur;
        items.push(Object.assign({}, item, { allocated_minutes: alloc }));
        used += alloc;
        idx++;
      }
      days.push({
        day_number: d + 1, date_iso: info.iso, label: info.label, is_weekend: info.isWeekend,
        budget_minutes: budget, planned_minutes: used, mode: 'normal', items: items
      });
    }
    return { days: days, unscheduled: Math.max(0, flat.length - idx) };
  }

  function computeMetrics(row) {
    var phases = (row.roadmap_data && row.roadmap_data.phases) || [];
    var done = (row.progress_state && row.progress_state.done) || {};
    var proofs = row.verified_proofs || {};
    var total = 0, doneCount = 0, verConcepts = 0, verPhases = 0;
    var kws = [], seenKw = {}, bullets = [];

    phases.forEach(function (ph) {
      var cs = ph.concepts || [];
      total += cs.length;
      cs.forEach(function (c) { if (done[c.id]) doneCount++; });
      if (proofs[ph.id]) {
        verPhases++;
        verConcepts += cs.length;
        (ph.ats_keywords || []).forEach(function (k) {
          if (!seenKw[k]) { seenKw[k] = 1; kws.push(k); }
        });
        if (ph.milestone_bullet) bullets.push({ phase: ph.title, bullet: ph.milestone_bullet });
      }
    });

    var selfPct = total ? Math.round((100 * doneCount) / total) : 0;
    var verPct = total ? Math.round((100 * verConcepts) / total) : 0;
    return {
      total: total, doneCount: doneCount,
      phasesTotal: phases.length, verPhases: verPhases,
      selfPct: selfPct, verPct: verPct,
      readinessPct: Math.round(selfPct * 0.4 + verPct * 0.6),
      kws: kws, bullets: bullets,
      streakDates: (row.progress_state && row.progress_state.completed_dates) || [],
      minutesLogged: Number((row.progress_state && row.progress_state.minutes_logged) || 0)
    };
  }

  async function extractEdgeError(res) {
    if (res && res.data && res.data.error) return { status: 200, message: res.data.error };
    var err = res && res.error;
    if (!err) return null;
    var status = err.context && typeof err.context.status === 'number' ? err.context.status : 0;
    if (err.context && typeof err.context.clone === 'function') {
      try {
        var txt = await err.context.clone().text();
        try {
          var j = JSON.parse(txt);
          if (j && (j.error || j.message)) return { status: status, message: j.error || j.message };
        } catch (_e) {}
        if (txt && txt.trim()) return { status: status, message: txt.trim().slice(0, 300) };
      } catch (_e2) {}
    }
    return { status: status, message: err.message || 'Request failed.' };
  }

  async function invokeEdge(fnName, body) {
    var res = await sb.functions.invoke(fnName, { body: body });
    var err = await extractEdgeError(res);
    if (err && err.status === 401) {
      await sb.auth.refreshSession();
      res = await sb.functions.invoke(fnName, { body: body });
      err = await extractEdgeError(res);
    }
    if (err) throw new Error(err.message);
    return res.data;
  }

  async function loadAll() {
    var res = await Promise.all([
      sb.from('ai_roadmaps')
        .select('id, student_id, career_goal, status, target_days, daily_minutes, schedule_config, progress_state, verified_proofs, roadmap_data, created_at, updated_at')
        .eq('student_id', me.id)
        .order('created_at', { ascending: false })
        .limit(12),
      sb.from('certificates')
        .select('id, title, provider, issued_on')
        .eq('student_id', me.id)
        .eq('status', 'verified')
        .order('created_at', { ascending: false }),
      sb.from('ai_resume_reviews')
        .select('review_data')
        .eq('student_id', me.id)
        .order('created_at', { ascending: false })
        .limit(1)
    ]);

    if (res[0].error) {
      if (N.isSchemaMissing(res[0].error) || /schedule_config|verified_proofs/i.test(res[0].error.message)) {
        state.schemaMissing = true;
        return;
      }
      throw new Error(res[0].error.message);
    }
    state.schemaMissing = false;
    state.allRoadmaps = res[0].data || [];
    state.certs = (res[1] && !res[1].error && res[1].data) || [];
    var revData = res[2] && !res[2].error && res[2].data && res[2].data[0] && res[2].data[0].review_data;
    state.atsGaps = (revData && revData.audit && Array.isArray(revData.audit.missing_keywords)) ? revData.audit.missing_keywords : [];

    var curActive = state.allRoadmaps.find(function (x) { return x.status === 'active' || x.status === 'paused'; });
    state.active = curActive || state.allRoadmaps[0] || null;
    if (!state.active) state.showSetup = true;

    if (state.active) {
      var cRes = await sb.rpc('get_roadmap_cohort_stats', { p_career_goal: state.active.career_goal });
      if (!cRes.error) state.cohort = cRes.data;
      var sched = buildSchedule(state.active);
      var firstPending = sched.days.find(function (d) {
        return d.items.some(function (c) { return !((state.active.progress_state && state.active.progress_state.done) || {})[c.id]; });
      });
      state.selectedDay = firstPending ? firstPending.day_number : 1;
    }
  }

  function applyRowUpdate(updated) {
    if (!updated || !state.active) return;
    Object.assign(state.active, updated);
    state.allRoadmaps = state.allRoadmaps.map(function (r) { return r.id === updated.id ? state.active : r; });
  }

  async function rpcUpdate(action, payload) {
    var r = await sb.rpc('update_roadmap_progress', {
      p_roadmap_id: state.active.id,
      p_action: action,
      p_payload: payload || {}
    });
    if (r.error) throw new Error(r.error.message);
    applyRowUpdate(r.data);
  }

  function formatTimer(sec) {
    var m = Math.floor(sec / 60), s = sec % 60;
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  function downloadIcs(row, days) {
    var lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//NEST//AI Learning Roadmap//EN', 'CALSCALE:GREGORIAN'];
    days.slice(0, 7).forEach(function (d) {
      if (!d.items.length) return;
      var ymd = d.date_iso.replace(/-/g, '');
      var startMin = d.is_weekend ? 10 * 60 : 18 * 60 + 30;
      var endMin = Math.min(23 * 60 + 55, startMin + Math.max(15, d.planned_minutes));
      var pad = function (n) { return String(n).padStart(2, '0'); };
      var st = pad(Math.floor(startMin / 60)) + pad(startMin % 60) + '00';
      var en = pad(Math.floor(endMin / 60)) + pad(endMin % 60) + '00';
      lines.push('BEGIN:VEVENT');
      lines.push('UID:nest-rm-' + d.day_number + '-' + ymd + '@nest.local');
      lines.push('DTSTART:' + ymd + 'T' + st);
      lines.push('DTEND:' + ymd + 'T' + en);
      lines.push('SUMMARY:' + ('NEST Study Day ' + d.day_number + ': ' + d.items.map(function (x) { return x.title; }).join(', ')).replace(/[\r\n]/g, ' ').slice(0, 120));
      lines.push('DESCRIPTION:' + (row.career_goal + ' (' + d.planned_minutes + 'm)').replace(/[\r\n]/g, ' '));
      lines.push('END:VEVENT');
    });
    lines.push('END:VCALENDAR');
    var blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'NEST-Roadmap-7Days.ics';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    N.toast('Downloaded 7-day calendar (.ics)');
  }

  function renderSetupView() {
    var s = state.setup;
    return '<div class="rm-wrap">' +
      '<section class="card">' +
        '<div class="card-head"><div><h2>Build Your Custom Role Roadmap</h2>' +
          '<span class="aside">Tailored to your weekday vs. weekend time budget · Free-first resources</span></div>' +
          (state.active ? '<button type="button" class="btn sm" id="cancelSetup">Back to active plan</button>' : '') + '</div>' +
        '<div style="display:grid;gap:14px">' +
          '<label class="field">Target Role / Placement Track' +
            '<input type="text" id="rmGoal" maxlength="120" value="' + esc(s.career_goal) + '" placeholder="e.g. Full Stack Developer, Cloud & DevOps…">' +
          '</label>' +
          '<div class="rm-chips">' + ROLES.map(function (r) {
            return '<button type="button" class="rm-chip ' + (s.career_goal === r ? 'active' : '') + '" data-rolechip="' + esc(r) + '">' + esc(r) + '</button>';
          }).join('') + '</div>' +
          '<div class="rm-split">' +
            '<div class="rm-panel-box">' +
              '<span class="eyebrow">Current Skill Level</span>' +
              '<div class="rm-chips">' + [['beginner', 'Beginner'], ['intermediate', 'Knows Basics'], ['advanced', 'Project-Ready']].map(function (lv) {
                return '<button type="button" class="rm-chip ' + (s.skill_level === lv[0] ? 'active' : '') + '" data-lvl="' + lv[0] + '">' + lv[1] + '</button>';
              }).join('') + '</div>' +
            '</div>' +
            '<div class="rm-panel-box">' +
              '<span class="eyebrow">Total Roadmap Duration</span>' +
              '<div class="rm-chips">' + [14, 30, 45, 60, 90].map(function (d) {
                return '<button type="button" class="rm-chip ' + (Number(s.total_days) === d ? 'active' : '') + '" data-days="' + d + '">' + d + ' days</button>';
              }).join('') + '</div>' +
              '<label class="field" style="margin-top:4px">Custom days (7–180)<input type="number" id="rmDays" min="7" max="180" value="' + Number(s.total_days) + '"></label>' +
            '</div>' +
          '</div>' +
          '<div class="rm-split">' +
            '<div class="rm-panel-box">' +
              '<span class="eyebrow">Weekday Budget (Mon–Fri)</span>' +
              '<div class="rm-chips">' + [45, 60, 90, 120].map(function (m) {
                return '<button type="button" class="rm-chip ' + (Number(s.weekday_minutes) === m ? 'active' : '') + '" data-wd="' + m + '">' + m + ' min/day</button>';
              }).join('') + '</div>' +
              '<label class="field">Custom weekday minutes<input type="number" id="rmWd" min="15" max="480" value="' + Number(s.weekday_minutes) + '"></label>' +
            '</div>' +
            '<div class="rm-panel-box">' +
              '<span class="eyebrow">Weekend Budget (Sat–Sun)</span>' +
              '<div class="rm-chips">' + [120, 180, 240, 300].map(function (m) {
                return '<button type="button" class="rm-chip ' + (Number(s.weekend_minutes) === m ? 'active' : '') + '" data-we="' + m + '">' + Math.round(m / 60 * 10) / 10 + ' hrs/day</button>';
              }).join('') + '</div>' +
              '<label class="field">Custom weekend minutes<input type="number" id="rmWe" min="15" max="600" value="' + Number(s.weekend_minutes) + '"></label>' +
            '</div>' +
          '</div>' +
          (state.atsGaps.length
            ? '<label style="display:flex;gap:10px;align-items:flex-start;padding:12px;border-radius:10px;background:var(--surface-2);border:1px solid var(--border);cursor:pointer">' +
                '<input type="checkbox" id="rmUseAts"' + (s.use_ats_gaps ? ' checked' : '') + '>' +
                '<span><b>Prioritize gaps from my latest ATS Resume</b><br>' +
                  '<span class="dim" style="font-size:13px">Detected missing skills: ' + esc(state.atsGaps.slice(0, 8).join(', ')) + '</span></span>' +
              '</label>'
            : '') +
          (s.focus_gaps && s.focus_gaps.length
            ? '<div class="banner"><b>Imported from Mock Interview Scorecard:</b> Focus tracks pre-loaded — ' + esc(s.focus_gaps.join(', ')) + '</div>'
            : '') +
          '<div class="row">' +
            '<button type="button" class="btn primary" id="genBtn"' + (state.loading ? ' disabled' : '') + '>' +
              (state.loading ? 'Generating roadmap…' : 'Generate AI Roadmap') +
            '</button>' +
          '</div>' +
          '<p class="msg' + (state.error ? ' err' : '') + '" id="rmMsg" role="status">' + esc(state.error) + '</p>' +
        '</div>' +
      '</section>' +
      renderSavedList() +
    '</div>';
  }

  function renderSavedList() {
    if (!state.allRoadmaps.length) return '';
    return '<section class="card no-print">' +
      '<div class="card-head"><div><h2>Your Roadmaps</h2><span class="aside">Switch tracks anytime without losing progress</span></div></div>' +
      '<ul class="list">' + state.allRoadmaps.map(function (r) {
        var m = computeMetrics(r);
        var isCur = state.active && state.active.id === r.id;
        return '<li><div class="list-row"><div>' +
          '<div class="title-line">' + esc(r.career_goal) + ' ' +
            '<span class="pill ' + (r.status === 'active' ? 'ok' : r.status === 'paused' ? 'watch' : 'muted') + '">' + esc(r.status) + '</span> ' +
            '<span class="pill muted">' + m.readinessPct + '% ready</span>' +
            (isCur ? ' <span class="pill ok">Viewing</span>' : '') +
          '</div>' +
          '<span class="meta-line">' + Number(r.target_days) + ' days · ' + m.doneCount + '/' + m.total + ' concepts · ' + m.verPhases + '/' + m.phasesTotal + ' phases verified</span>' +
          '</div><div class="row">' +
            (!isCur ? '<button type="button" class="btn sm primary" data-openrm="' + esc(r.id) + '">Open</button>' : '') +
            (r.status === 'archived' ? '<button type="button" class="btn sm" data-activaterm="' + esc(r.id) + '">Make active</button>' : '') +
            '<button type="button" class="btn sm danger" data-delrm="' + esc(r.id) + '">Delete</button>' +
          '</div></div></li>';
      }).join('') + '</ul></section>';
  }

  function renderWorkspaceView() {
    var row = state.active;
    var data = row.roadmap_data || {};
    var sc = row.schedule_config || {};
    var mode = sc.mode === 'exam_survival' ? 'exam_survival' : 'normal';
    var m = computeMetrics(row);
    var sched = buildSchedule(row);
    var days = sched.days;
    var curDay = days.find(function (d) { return d.day_number === state.selectedDay; }) || days[0];
    var done = (row.progress_state && row.progress_state.done) || {};
    var notes = (row.progress_state && row.progress_state.notes) || {};
    var proofs = row.verified_proofs || {};
    var phases = data.phases || [];

    var cohortText = state.cohort
      ? Number(state.cohort.total_active_learners || 0) + ' active NEST learners · ' + Number(state.cohort.same_track_learners || 0) + ' on ' + row.career_goal
      : '';

    var hero = '<section class="card rm-hero">' +
      '<div class="rm-hero-top">' +
        '<div>' +
          '<span class="eyebrow">' + esc(row.career_goal) + ' · ' + esc(data.skill_level || 'beginner') +
            (cohortText ? ' · ' + esc(cohortText) : '') + '</span>' +
          '<h2 style="margin:4px 0 6px;font-family:var(--head)">Placement Readiness: ' + m.readinessPct + '%</h2>' +
          '<p class="dim" style="margin:0;max-width:740px">' + esc(data.summary || '') + '</p>' +
        '</div>' +
        '<div class="rm-toolbar no-print">' +
          '<button type="button" class="btn sm ' + (mode === 'exam_survival' ? 'primary' : '') + '" id="examBtn">' +
            (mode === 'exam_survival' ? 'Exit Exam Survival' : 'Exam Survival Mode (15m/day)') + '</button>' +
          '<button type="button" class="btn sm" id="rebalToggle">Rebalance Plan</button>' +
          '<button type="button" class="btn sm" id="icsBtn">Export .ics</button>' +
          '<button type="button" class="btn sm" id="newPlanBtn">Switch / New Track</button>' +
          '<button type="button" class="btn sm" id="printRmBtn">Print</button>' +
        '</div>' +
      '</div>' +
      '<div class="rm-readiness-grid">' +
        '<div class="rm-stat-box"><span class="eyebrow">Self-Reported Progress</span><b>' + m.doneCount + ' / ' + m.total + ' concepts (' + m.selfPct + '%)</b>' +
          '<div class="rm-bar"><i style="width:' + m.selfPct + '%;background:var(--gold)"></i></div></div>' +
        '<div class="rm-stat-box"><span class="eyebrow">Verified Proof Progress</span><b>' + m.verPhases + ' / ' + m.phasesTotal + ' phases (' + m.verPct + '%)</b>' +
          '<div class="rm-bar"><i style="width:' + m.verPct + '%;background:var(--ok)"></i></div></div>' +
        '<div class="rm-stat-box"><span class="eyebrow">Study Pace &amp; Schedule</span><b>' + Number(sc.weekday_minutes || 60) + 'm weekday · ' + Number(sc.weekend_minutes || 180) + 'm weekend</b>' +
          '<span class="meta-line" style="margin:0">' + m.minutesLogged + ' mins logged · ' + m.streakDates.length + ' active days</span></div>' +
      '</div>' +
      (state.showRebalance ? '<div class="rm-panel-box no-print">' +
        '<b>Adaptive Drift Rebalancer</b>' +
        '<span class="dim" style="font-size:13.5px">Missed a few days due to internals or labs? Recalculate remaining concepts cleanly from today without losing progress.</span>' +
        '<div class="rm-toolbar">' +
          '<button type="button" class="btn sm primary" data-rebal="extend_deadline">Shift Remaining from Today</button>' +
          '<button type="button" class="btn sm" data-rebal="weekend_boost">Keep Deadline (+60m Weekends)</button>' +
          '<button type="button" class="btn sm" data-rebal="exam_survival">Exam Survival (15m Recall Only)</button>' +
        '</div></div>' : '') +
    '</section>';

    var atsCard = m.kws.length
      ? '<section class="rm-ats-boost no-print">' +
          '<div><b>ATS Boost Unlocked:</b> ' + m.kws.map(function (k) { return '<span class="pill ok" style="margin-left:4px">' + esc(k) + '</span>'; }).join('') + '</div>' +
          m.bullets.map(function (b) {
            return '<div class="rm-bullet-row"><span><b>' + esc(b.phase) + ':</b> ' + esc(b.bullet) + '</span>' +
              '<button type="button" class="btn sm" data-copy="' + esc(b.bullet) + '">Copy bullet</button></div>';
          }).join('') +
        '</section>'
      : '';

    var daySidebar = '<section class="card">' +
      '<div class="card-head"><div><h2>Daily Plan</h2><span class="aside">' + days.length + ' days</span></div></div>' +
      '<div class="rm-days-list">' + days.map(function (d) {
        var allDone = d.items.length > 0 && d.items.every(function (c) { return !!done[c.id]; });
        var isCur = curDay && curDay.day_number === d.day_number;
        return '<button type="button" class="rm-day-btn ' + (isCur ? 'active ' : '') + (allDone ? 'done' : '') + '" data-selday="' + d.day_number + '">' +
          '<div class="list-row"><b>Day ' + d.day_number + (allDone ? ' ✓' : '') + '</b>' +
            '<span class="pill ' + (d.is_weekend ? 'ok' : 'muted') + '">' + d.planned_minutes + 'm</span></div>' +
          '<span class="meta-line" style="margin:0">' + esc(d.label) + ' · ' + esc(d.items.map(function (x) { return x.title; }).join(', ')) + '</span>' +
        '</button>';
      }).join('') + '</div>' +
      (sched.unscheduled > 0 ? '<p class="note" style="margin-top:10px">' + sched.unscheduled + ' later concept(s) exceed your current end date — click <b>Rebalance Plan</b> to extend.</p>' : '') +
    '</section>';

    var dayMain = !curDay
      ? '<section class="card"><div class="card-head"><h2>All Scheduled Concepts Completed!</h2></div>' +
          '<p class="dim" style="margin:0">Every concept in your active schedule is done. Complete any remaining Phase Proof-of-Work gates below, export your progress, or switch to a new target role.</p></section>'
      : (function () {
      var noteKey = 'day-' + curDay.day_number;
      var dayConceptsHtml = curDay.items.map(function (c) {
        var tab = state.activeTab[c.id] || 'learn';
        var isDone = !!done[c.id];
        return '<article class="rm-concept">' +
          '<div class="list-row">' +
            '<div><span class="eyebrow">' + esc(c.phase_title || '') + ' · ' + Number(c.allocated_minutes || c.est_minutes) + ' min</span>' +
              '<h3 style="margin:2px 0 0;font-family:var(--head);font-size:17px">' + esc(c.title) + '</h3></div>' +
            '<label class="row" style="cursor:pointer;font-size:13.5px;font-weight:600">' +
              '<input type="checkbox" data-toggle="' + esc(c.id) + '" data-mins="' + Number(c.allocated_minutes || 45) + '"' + (isDone ? ' checked' : '') + '> Complete' +
            '</label>' +
          '</div>' +
          '<div class="rm-tabs no-print">' +
            ['learn', 'build', 'recall'].map(function (t) {
              var lbl = t === 'learn' ? '1. Learn' : t === 'build' ? '2. Build' : '3. Recall';
              return '<button type="button" class="rm-tab ' + (tab === t ? 'active' : '') + '" data-ctab="' + esc(c.id) + ':' + t + '">' + lbl + '</button>';
            }).join('') +
          '</div>' +
          (tab === 'learn'
            ? '<div style="display:grid;gap:8px">' +
                '<div><span class="eyebrow">Why Interviewers Ask This</span><ul style="margin:4px 0 0;padding-left:18px;font-size:14px">' +
                  (c.why_asked || []).map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') +
                '</ul></div>' +
                '<span class="eyebrow">Verified Learning Resources</span>' +
                (c.resources || []).map(function (rs) {
                  return '<div class="rm-res-item">' +
                    '<div><b>' + esc(rs.title) + '</b> <span class="pill ok">' + esc(rs.cost || 'Free') + '</span> <span class="pill muted">' + esc(rs.type || 'Docs') + '</span></div>' +
                    '<div class="row">' +
                      '<a class="btn sm primary" href="' + esc(rs.url) + '" target="_blank" rel="noopener noreferrer">Open resource</a>' +
                      '<button type="button" class="btn sm" title="Report broken link" data-flag="' + esc(c.id) + '" data-furl="' + esc(rs.url) + '">Flag</button>' +
                    '</div></div>';
                }).join('') +
              '</div>'
            : tab === 'build'
            ? '<div style="display:grid;gap:8px">' +
                '<span class="eyebrow">25-Minute Hands-On Micro-Task</span>' +
                '<p style="margin:0;font-size:14.5px;line-height:1.5">' + esc(c.build_task || '') + '</p>' +
              '</div>'
            : '<div style="display:grid;gap:8px">' +
                '<span class="eyebrow">Rapid-Fire Interview Check</span>' +
                (c.recall_qa || []).map(function (qa, qi) {
                  var qk = c.id + '-' + qi;
                  var open = !!state.revealedQa[qk];
                  return '<div class="rm-recall-qa">' +
                    '<b>' + esc(qa.q) + '</b>' +
                    (open
                      ? '<p style="margin:0;font-size:14px;color:var(--ok)">' + esc(qa.a) + '</p>'
                      : '<div><button type="button" class="btn sm" data-revqa="' + esc(qk) + '">Show answer</button></div>') +
                  '</div>';
                }).join('') +
              '</div>') +
        '</article>';
      }).join('');

      return '<section class="card" style="display:grid;gap:14px">' +
        '<div class="card-head"><div><h2>Day ' + curDay.day_number + ' · ' + esc(curDay.label) + '</h2>' +
          '<span class="aside">' + (curDay.mode === 'exam_survival' ? 'Exam Survival Recall Sprint' : (curDay.is_weekend ? 'Weekend Block' : 'Weekday Block')) +
          ' · Planned ' + curDay.planned_minutes + ' min</span></div></div>' +
        '<div class="rm-timer no-print">' +
          '<span class="rm-timer-clock" id="tmClock">' + formatTimer(state.timer.sec) + '</span>' +
          '<button type="button" class="btn sm primary" id="tmToggle">' + (state.timer.running ? 'Pause' : 'Start Learning Timer') + '</button>' +
          '<button type="button" class="btn sm" id="tmReset">Reset 25m</button>' +
          '<div style="margin-left:auto;display:flex;align-items:center;gap:8px">' +
            '<label style="font-size:13px">Today\'s limit (min): <input type="number" id="dayLimitInp" min="15" max="600" style="width:74px" value="' + Number(curDay.budget_minutes) + '"></label>' +
            '<button type="button" class="btn sm" id="saveDayLimit">Apply</button>' +
          '</div>' +
        '</div>' +
        dayConceptsHtml +
        '<div style="display:grid;gap:6px"><label class="field">Personal Day Notes <span class="dim" id="noteStatus">(auto-saves)</span>' +
          '<textarea id="dayNote" rows="2" maxlength="1500" placeholder="Capture commands, bugs solved, or interview takeaways for Day ' + curDay.day_number + '…">' + esc(notes[noteKey] || '') + '</textarea>' +
        '</label></div>' +
      '</section>';
    })();

    var quizModal = !state.quiz ? '' : '<section class="rm-quiz-box no-print" id="quizBox">' +
      '<div class="card-head"><div><h2>Phase Mastery Micro-Quiz: ' + esc(state.quiz.phaseTitle) + '</h2>' +
        '<span class="aside">Score 2 / 3 or higher to unlock your Proof-of-Work badge</span></div>' +
        '<button type="button" class="btn sm" id="closeQuiz">Close</button></div>' +
      state.quiz.questions.map(function (q, qi) {
        return '<div style="display:grid;gap:6px"><b>' + (qi + 1) + '. ' + esc(q.prompt) + '</b>' +
          q.options.map(function (opt, oi) {
            var chk = state.quiz.picks[qi] === oi;
            var fb = state.quiz.result && state.quiz.result.feedback[qi];
            return '<label class="rm-quiz-opt">' +
              '<input type="radio" name="pq-' + qi + '" data-qpick="' + qi + ':' + oi + '"' + (chk ? ' checked' : '') + (state.quiz.result ? ' disabled' : '') + '>' +
              '<span>' + esc(opt) +
                (fb && fb.correct_index === oi ? ' <b style="color:var(--ok)">✓ Correct</b>' : '') +
              '</span></label>';
          }).join('') +
          (state.quiz.result && state.quiz.result.feedback[qi]
            ? '<span class="dim" style="font-size:13px">' + esc(state.quiz.result.feedback[qi].explanation) + '</span>' : '') +
        '</div>';
      }).join('') +
      (!state.quiz.result
        ? '<div class="row"><button type="button" class="btn primary" id="submitQuizBtn"' + (state.quiz.submitting ? ' disabled' : '') + '>' +
            (state.quiz.submitting ? 'Grading…' : 'Submit Answers') + '</button></div>'
        : '<p class="msg ' + (state.quiz.result.passed ? 'good' : 'err') + '">' +
            (state.quiz.result.passed
              ? 'Passed ' + state.quiz.result.score + '/3 — Phase Proof-of-Work unlocked!'
              : 'Scored ' + state.quiz.result.score + '/3 (need 2/3). Review the explanations above and retry!') + '</p>') +
    '</section>';

    var phasesCard = '<section class="card">' +
      '<div class="card-head"><div><h2>Phase Proof-of-Work Gates</h2>' +
        '<span class="aside">Verify each phase with a 3-Q Micro-Quiz, GitHub link, or Verified Certificate</span></div></div>' +
      quizModal +
      '<div style="display:grid;gap:12px">' + phases.map(function (ph) {
        var pr = proofs[ph.id];
        return '<div class="rm-phase-card">' +
          '<div class="list-row"><div><b>' + esc(ph.title) + '</b>' +
            '<div class="meta-line" style="margin:2px 0 0">Milestone: ' + esc(ph.milestone_project || '') + '</div></div>' +
            (pr ? '<span class="pill ok">Verified (' + esc(pr.type) + ') ✓</span>' : '<span class="pill watch">Proof Pending</span>') +
          '</div>' +
          (!pr ? '<div class="rm-toolbar no-print">' +
            '<button type="button" class="btn sm primary" data-startquiz="' + esc(ph.id) + '">Take 3-Q Verify Quiz</button>' +
            '<input type="url" placeholder="https://github.com/user/repo" style="min-width:220px" data-ghinp="' + esc(ph.id) + '">' +
            '<button type="button" class="btn sm" data-ghbtn="' + esc(ph.id) + '">Submit GitHub</button>' +
            (state.certs.length
              ? '<select data-certsel="' + esc(ph.id) + '">' +
                  '<option value="">Link verified cert…</option>' +
                  state.certs.map(function (ct) { return '<option value="' + esc(ct.id) + '">' + esc(ct.title) + '</option>'; }).join('') +
                '</select><button type="button" class="btn sm" data-certbtn="' + esc(ph.id) + '">Link Cert</button>'
              : '<a class="btn sm" href="' + esc(N.url('student/certifications.html')) + '">Upload Cert</a>') +
          '</div>' : '<span class="dim" style="font-size:13px">' + (pr.url ? 'Repo: ' + esc(pr.url) : pr.title ? 'Cert: ' + esc(pr.title) : 'Micro-quiz passed ' + pr.score + '/' + pr.total) + '</span>') +
        '</div>';
      }).join('') + '</div>' +
    '</section>';

    var certsCard = '<section class="card">' +
      '<div class="card-head"><div><h2>Certification Options &amp; Resume Boosters</h2>' +
        '<span class="aside">Free-first providers compatible with NEST verification</span></div>' +
        '<a class="btn sm" href="' + esc(N.url('student/certifications.html')) + '">My Certifications</a></div>' +
      '<div style="display:grid;gap:10px">' + (data.certifications || []).map(function (ct) {
        var badge = /paid/i.test(ct.cost) ? 'watch' : 'ok';
        return '<div class="rm-res-item">' +
          '<div><b>' + esc(ct.name) + '</b> <span class="pill ' + badge + '">' + esc(ct.cost) + '</span> <span class="pill muted">' + esc(ct.provider) + '</span></div>' +
          '<a class="btn sm" href="' + esc(ct.url) + '" target="_blank" rel="noopener noreferrer">Explore</a>' +
        '</div>';
      }).join('') + '</div>' +
    '</section>';

    return '<div class="rm-wrap">' + hero + atsCard +
      '<div class="rm-workspace">' + daySidebar + dayMain + '</div>' +
      phasesCard + certsCard + renderSavedList() + '</div>';
  }

  function render() {
    if (state.schemaMissing) {
      app.innerHTML = '<section class="card"><div class="card-head"><h2>AI Learning Roadmap not activated yet</h2></div>' +
        '<p class="dim">Run migration <code>20261206020000_ai_roadmaps_upgrade.sql</code> and deploy <code>generate-roadmap</code> / <code>verify-roadmap-phase</code> Edge Functions first.</p></section>';
      return;
    }
    app.innerHTML = state.showSetup || !state.active ? renderSetupView() : renderWorkspaceView();
  }

  // ---------------------------------------------------------------- events
  var noteTimer = null;
  app.addEventListener('input', function (e) {
    var el = e.target;
    if (el.id === 'rmGoal') state.setup.career_goal = el.value;
    else if (el.id === 'rmDays') state.setup.total_days = clamp(el.value, 7, 180, 30);
    else if (el.id === 'rmWd') state.setup.weekday_minutes = clamp(el.value, 15, 480, 60);
    else if (el.id === 'rmWe') state.setup.weekend_minutes = clamp(el.value, 15, 600, 180);
    else if (el.id === 'dayNote' && state.active) {
      var val = el.value;
      var key = 'day-' + state.selectedDay;
      if (N.$('noteStatus')) N.$('noteStatus').textContent = '(saving…)';
      clearTimeout(noteTimer);
      noteTimer = setTimeout(async function () {
        try {
          await rpcUpdate('save_note', { key: key, note: val });
          if (N.$('noteStatus')) N.$('noteStatus').textContent = '(saved)';
        } catch (err) {
          if (N.$('noteStatus')) N.$('noteStatus').textContent = '(save failed)';
        }
      }, 1500);
    }
  });

  app.addEventListener('change', async function (e) {
    var el = e.target;
    if (el.id === 'rmUseAts') { state.setup.use_ats_gaps = !!el.checked; return; }
    var tg = el.getAttribute('data-toggle');
    if (tg && state.active) {
      try {
        await rpcUpdate('toggle_item', {
          key: tg,
          done: !!el.checked,
          minutes: Number(el.getAttribute('data-mins') || 0),
          date: N.localISO(new Date())
        });
        render();
      } catch (err) { N.toast(err.message); }
      return;
    }
    var qp = el.getAttribute('data-qpick');
    if (qp && state.quiz) {
      var parts = qp.split(':');
      state.quiz.picks[Number(parts[0])] = Number(parts[1]);
    }
  });

  app.addEventListener('click', async function (e) {
    var b;
    if ((b = e.target.closest('[data-rolechip]'))) { state.setup.career_goal = b.getAttribute('data-rolechip'); render(); return; }
    if ((b = e.target.closest('[data-lvl]'))) { state.setup.skill_level = b.getAttribute('data-lvl'); render(); return; }
    if ((b = e.target.closest('[data-days]'))) { state.setup.total_days = Number(b.getAttribute('data-days')); render(); return; }
    if ((b = e.target.closest('[data-wd]'))) { state.setup.weekday_minutes = Number(b.getAttribute('data-wd')); render(); return; }
    if ((b = e.target.closest('[data-we]'))) { state.setup.weekend_minutes = Number(b.getAttribute('data-we')); render(); return; }
    if (e.target.closest('#cancelSetup')) { state.showSetup = false; render(); return; }
    if (e.target.closest('#newPlanBtn')) { state.showSetup = true; state.error = ''; render(); return; }
    if (e.target.closest('#rebalToggle')) { state.showRebalance = !state.showRebalance; render(); return; }
    if (e.target.closest('#printRmBtn')) { window.print(); return; }
    if (e.target.closest('#icsBtn') && state.active) { downloadIcs(state.active, buildSchedule(state.active).days); return; }

    if ((b = e.target.closest('[data-selday]'))) { state.selectedDay = Number(b.getAttribute('data-selday')); render(); return; }
    if ((b = e.target.closest('[data-ctab]'))) {
      var p = b.getAttribute('data-ctab').split(':');
      state.activeTab[p[0]] = p[1];
      render();
      return;
    }
    if ((b = e.target.closest('[data-revqa]'))) { state.revealedQa[b.getAttribute('data-revqa')] = true; render(); return; }
    if ((b = e.target.closest('[data-copy]'))) {
      try { await navigator.clipboard.writeText(b.getAttribute('data-copy')); N.toast('Bullet copied'); } catch (_e) {}
      return;
    }

    if (e.target.closest('#tmToggle')) {
      if (state.timer.running) {
        clearInterval(state.timer.handle);
        state.timer.running = false;
        render();
      } else {
        state.timer.running = true;
        state.timer.handle = setInterval(function () {
          if (state.timer.sec > 0) state.timer.sec--;
          else { clearInterval(state.timer.handle); state.timer.running = false; N.toast('Focus block finished!'); }
          if (N.$('tmClock')) N.$('tmClock').textContent = formatTimer(state.timer.sec);
        }, 1000);
        render();
      }
      return;
    }
    if (e.target.closest('#tmReset')) {
      clearInterval(state.timer.handle);
      state.timer = { sec: 25 * 60, running: false, handle: null };
      render();
      return;
    }

    if (e.target.closest('#saveDayLimit') && state.active) {
      var inp = N.$('dayLimitInp');
      var mins = clamp(inp && inp.value, 15, 600, 60);
      var sc = Object.assign({}, state.active.schedule_config || {});
      var ov = Object.assign({}, sc.day_overrides || {});
      ov[String(state.selectedDay)] = mins;
      try {
        await rpcUpdate('set_schedule', {
          weekday_minutes: sc.weekday_minutes || 60,
          weekend_minutes: sc.weekend_minutes || 180,
          total_days: state.active.target_days,
          mode: sc.mode || 'normal',
          day_overrides: ov
        });
        N.toast('Day ' + state.selectedDay + ' updated to ' + mins + ' min');
        render();
      } catch (err) { N.toast(err.message); }
      return;
    }

    if (e.target.closest('#examBtn') && state.active) {
      var scNow = state.active.schedule_config || {};
      var nextMode = scNow.mode === 'exam_survival' ? 'normal' : 'exam_survival';
      try {
        await rpcUpdate('set_schedule', { mode: nextMode, start_date: N.localISO(new Date()) });
        state.selectedDay = 1;
        N.toast(nextMode === 'exam_survival' ? 'Exam Survival Mode active (15m Recall/day)' : 'Returned to normal schedule');
        render();
      } catch (err) { N.toast(err.message); }
      return;
    }

    if ((b = e.target.closest('[data-rebal]')) && state.active) {
      var strat = b.getAttribute('data-rebal');
      var scOld = state.active.schedule_config || {};
      var doneMap = (state.active.progress_state && state.active.progress_state.done) || {};
      var phases = (state.active.roadmap_data && state.active.roadmap_data.phases) || [];
      var remMin = 0;
      phases.forEach(function (ph) {
        (ph.concepts || []).forEach(function (c) {
          if (!doneMap[c.id]) remMin += clamp(c.est_minutes, 15, 180, 45);
        });
      });
      var wd = clamp(scOld.weekday_minutes, 15, 480, 60);
      var we = clamp(scOld.weekend_minutes, 15, 600, 180);
      var nextWe = strat === 'weekend_boost' ? Math.min(480, Math.max(we + 60, 180)) : we;
      var avgD = (wd * 5 + nextWe * 2) / 7;
      var newDays = strat === 'exam_survival'
        ? Math.max(7, Math.min(30, phases.length * 3))
        : clamp(Math.ceil(remMin / Math.max(20, avgD)) + 1, 7, 180, 30);

      try {
        await rpcUpdate('set_schedule', {
          weekday_minutes: wd,
          weekend_minutes: nextWe,
          total_days: newDays,
          mode: strat === 'exam_survival' ? 'exam_survival' : 'normal',
          start_date: N.localISO(new Date()),
          day_overrides: {},
          skipped_ids: Object.keys(doneMap).filter(function (k) { return !!doneMap[k]; })
        });
        state.selectedDay = 1;
        state.showRebalance = false;
        N.toast('Roadmap rebalanced from today');
        render();
      } catch (err) { N.toast(err.message); }
      return;
    }

    if ((b = e.target.closest('[data-flag]')) && state.active) {
      var rUrl = b.getAttribute('data-furl'), cId = b.getAttribute('data-flag');
      var fRes = await sb.from('roadmap_resource_flags').insert({
        roadmap_id: state.active.id,
        concept_id: cId,
        resource_url: rUrl,
        reason: 'Reported broken from Student Roadmap'
      });
      if (!fRes.error) { b.disabled = true; b.textContent = 'Flagged'; }
      N.toast(fRes.error ? fRes.error.message : 'Thanks — broken link flagged for review');
      return;
    }

    if ((b = e.target.closest('[data-ghbtn]')) && state.active) {
      var pid = b.getAttribute('data-ghbtn');
      var inpEl = app.querySelector('[data-ghinp="' + pid + '"]');
      var ghUrl = inpEl ? inpEl.value.trim() : '';
      await N.busy(b, 'Verifying…', async function () {
        try {
          await rpcUpdate('submit_github_proof', { phase_id: pid, url: ghUrl });
          N.toast('GitHub proof saved!');
          render();
        } catch (err) { N.toast(err.message); }
      });
      return;
    }

    if ((b = e.target.closest('[data-certbtn]')) && state.active) {
      var cpid = b.getAttribute('data-certbtn');
      var selEl = app.querySelector('[data-certsel="' + cpid + '"]');
      var certId = selEl ? selEl.value : '';
      if (!certId) return N.toast('Choose a verified certificate first');
      await N.busy(b, 'Linking…', async function () {
        try {
          await rpcUpdate('link_certificate_proof', { phase_id: cpid, certificate_id: certId });
          N.toast('Certificate linked to phase!');
          render();
        } catch (err) { N.toast(err.message); }
      });
      return;
    }

    if ((b = e.target.closest('[data-startquiz]')) && state.active) {
      var qpid = b.getAttribute('data-startquiz');
      await N.busy(b, 'Loading quiz…', async function () {
        try {
          var qData = await invokeEdge('verify-roadmap-phase', {
            mode: 'start',
            roadmap_id: state.active.id,
            phase_id: qpid
          });
          state.quiz = {
            phaseId: qpid,
            phaseTitle: qData.phase_title,
            token: qData.quiz_token,
            questions: qData.questions || [],
            picks: {},
            submitting: false,
            result: null
          };
          render();
        } catch (err) { N.toast(err.message); }
      });
      return;
    }

    if (e.target.closest('#closeQuiz')) { state.quiz = null; render(); return; }

    if (e.target.closest('#submitQuizBtn') && state.quiz) {
      var ans = [state.quiz.picks[0], state.quiz.picks[1], state.quiz.picks[2]];
      if (ans.some(function (x) { return typeof x !== 'number'; })) {
        return N.toast('Answer all 3 questions first');
      }
      state.quiz.submitting = true;
      render();
      try {
        var sub = await invokeEdge('verify-roadmap-phase', {
          mode: 'submit',
          roadmap_id: state.active.id,
          phase_id: state.quiz.phaseId,
          quiz_token: state.quiz.token,
          answers: ans
        });
        state.quiz.result = sub;
        if (sub.verified_proofs) applyRowUpdate({ verified_proofs: sub.verified_proofs });
      } catch (err) {
        N.toast(err.message);
      } finally {
        state.quiz.submitting = false;
        render();
      }
      return;
    }

    if ((b = e.target.closest('[data-openrm]'))) {
      var openId = b.getAttribute('data-openrm');
      var found = state.allRoadmaps.find(function (x) { return x.id === openId; });
      if (found) { state.active = found; state.showSetup = false; state.selectedDay = 1; render(); }
      return;
    }

    if ((b = e.target.closest('[data-activaterm]'))) {
      var actId = b.getAttribute('data-activaterm');
      state.active = state.allRoadmaps.find(function (x) { return x.id === actId; }) || state.active;
      try {
        await rpcUpdate('set_status', { status: 'active' });
        await loadAll();
        state.showSetup = false;
        render();
        N.toast('Roadmap activated');
      } catch (err) { N.toast(err.message); }
      return;
    }

    if ((b = e.target.closest('[data-delrm]'))) {
      var delId = b.getAttribute('data-delrm');
      if (!confirm('Delete this saved roadmap and its progress?')) return;
      var del = await sb.from('ai_roadmaps').delete().eq('id', delId);
      if (del.error) return N.toast(del.error.message);
      await loadAll();
      render();
      N.toast('Roadmap deleted');
      return;
    }

    if (e.target.closest('#genBtn')) {
      var gBtn = e.target.closest('#genBtn');
      state.error = '';
      if (!state.setup.career_goal.trim()) {
        state.error = 'Enter a target role or track.';
        render();
        return;
      }
      await N.busy(gBtn, 'Generating roadmap…', async function () {
        state.loading = true;
        try {
          await invokeEdge('generate-roadmap', {
            career_goal: state.setup.career_goal.trim(),
            skill_level: state.setup.skill_level,
            total_days: Number(state.setup.total_days),
            weekday_minutes: Number(state.setup.weekday_minutes),
            weekend_minutes: Number(state.setup.weekend_minutes),
            start_date: N.localISO(new Date()),
            use_ats_gaps: !!state.setup.use_ats_gaps,
            focus_gaps: state.setup.focus_gaps || [],
            replace_active: true
          });
          await loadAll();
          state.showSetup = false;
          N.toast('AI Learning Roadmap created!');
          render();
        } catch (err) {
          state.error = (err && err.message) || 'Could not generate roadmap.';
          N.say(N.$('rmMsg'), 'err', state.error);
        } finally {
          state.loading = false;
        }
      });
    }
  });

  await loadAll();
  var paramGoal = N.param('goal'), paramGaps = N.param('gaps');
  if (paramGoal || paramGaps) {
    if (paramGoal) state.setup.career_goal = paramGoal;
    if (paramGaps) {
      state.setup.focus_gaps = paramGaps.split(',').map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 12);
    }
    state.showSetup = true;
  }
  render();
})();
