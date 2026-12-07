/* Faculty & Mentor Manual Mock Interview Panel:
   - Schedule bookable manual panel slots (open to all or specific section)
   - Approve or decline student strict-proctoring retry/unlock requests
   - Live Evaluation Console: 1-on-1 WebRTC video + ATS resume context + live task Push/Close synced with student drawer
   - Live student code draft streaming, proctor snapshot inspector, and 5-axis rubric grading */
(async function () {
  'use strict';
  var N = NEST, sb = N.sb, esc = N.esc, must = N.must;
  var me = await N.requireRole('faculty');
  var term = await N.currentTerm();
  var app = N.shell(me, { active: 'interviews', title: 'Mock Interview Panels' });

  var ICO = {
    video: '<rect x="2" y="6" width="14" height="12" rx="2"/><polygon points="22 8 16 12 22 16 22 8"/>',
    camOff: '<line x1="1" y1="1" x2="23" y2="23"/><path d="M21 21H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h3m3-3h6l2 3h4a2 2 0 0 1 2 2v9.34m-7.72-2.06a4 4 0 1 1-5.56-5.56"/>',
    mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><line x1="12" y1="17" x2="12" y2="21"/>',
    micOff: '<line x1="1" y1="1" x2="23" y2="23"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V5a3 3 0 0 0-5.94-.6"/><path d="M17 16.95A7 7 0 0 1 5 12m14 0a7 7 0 0 1-.11 1.23"/>',
    push: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
    lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    play: '<polygon points="5 3 19 12 5 21 5 3"/>',
    back: '<line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>',
    live: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3" fill="currentColor"/>'
  };
  function ico(name, sz) {
    var s = sz || 15;
    return '<span class="iv-ico" aria-hidden="true"><svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' + (ICO[name] || '') + '</svg></span>';
  }

  var PRESET_TASKS = [
    {
      id: 'rate_limiter',
      label: 'Sliding-Window Rate Limiter',
      title: 'Sliding-Window API Rate Limiter',
      language: 'javascript',
      prompt: 'Write allowRequest(timestamps, nowSec, limit, windowSec) returning true if fewer than limit requests occurred inside (nowSec - windowSec, nowSec].',
      starter_code: 'function allowRequest(timestamps, nowSec, limit, windowSec) {\n  // Return boolean\n  \n}'
    },
    {
      id: 'two_sum',
      label: 'O(n) Two-Sum Search',
      title: 'Two-Sum Index Pair Finder',
      language: 'javascript',
      prompt: 'Given integer array nums and target, return [i, j] (i < j) in O(n) time using a Map, or [] if no pair exists.',
      starter_code: 'function findPairIndices(nums, target) {\n  // Single-pass hash map\n  \n}'
    },
    {
      id: 'event_group',
      label: 'Event Status Aggregator',
      title: 'Unique User Count by Status',
      language: 'javascript',
      prompt: 'Given events [{ userId, status }], return { [status]: uniqueUserCount } ignoring duplicate userIds per status.',
      starter_code: 'function countByStatus(events) {\n  // Return counts object\n  \n}'
    },
    {
      id: 'sql_shortage',
      label: 'SQL Attendance Query',
      title: 'SQL Short-Attendance Query',
      language: 'sql',
      prompt: 'Write a SQL query to find students whose attended_classes / total_classes < 0.75 ordered by lowest percentage first.',
      starter_code: 'SELECT student_id, ROUND(100.0 * attended / NULLIF(held, 0), 1) AS pct\nFROM attendance_summary\n-- Add WHERE and ORDER BY\n'
    }
  ];

  var QUICK_TAGS = [
    'Strong DSA',
    'Clean Code',
    'Honest on Resume',
    'Clear STAR Structure',
    'Calm Under Pressure',
    'Revise SQL / DBMS',
    'Practice Edge Cases',
    'Speak Slower'
  ];

  function defaultSlotDateTime() {
    var d = new Date(Date.now() + 2 * 3600000);
    d.setMinutes(0, 0, 0);
    return N.localISO(d) + 'T' + String(d.getHours()).padStart(2, '0') + ':00';
  }

  var state = {
    schemaMissing: false,
    sections: [],
    slots: [],
    sessions: [],
    menteeIds: {},
    activeSession: null,
    snapshotUrls: {},
    taskDraft: {
      title: PRESET_TASKS[0].title,
      language: PRESET_TASKS[0].language,
      prompt: PRESET_TASKS[0].prompt,
      starter_code: PRESET_TASKS[0].starter_code
    },
    slotForm: {
      title: 'Technical + HR Placement Mock Panel',
      target_role: 'Full Stack Developer',
      round_type: 'full_panel',
      section_id: '',
      scheduled_at: defaultSlotDateTime(),
      duration_minutes: 30,
      max_students: 6,
      meeting_url: '',
      strict_mode: true
    },
    rubric: {
      technical: 78,
      coding: 75,
      resume_fit: 80,
      communication: 76,
      presence: 95,
      verdict: 'Placement Ready',
      tags: ['Honest on Resume'],
      weak_topics: '',
      notes: ''
    },
    rtc: {
      stream: null,
      pc: null,
      channel: null,
      poll: null,
      micMuted: false,
      camOff: false,
      callActive: false,
      peerConnected: false,
      statusText: 'Idle'
    }
  };

  function teardownFacultyRtc() {
    if (state.rtc.poll) { clearInterval(state.rtc.poll); state.rtc.poll = null; }
    if (state.rtc.pc) { try { state.rtc.pc.close(); } catch (_e) {} state.rtc.pc = null; }
    if (state.rtc.channel) { try { sb.removeChannel(state.rtc.channel); } catch (_e) {} state.rtc.channel = null; }
    if (state.rtc.stream) {
      state.rtc.stream.getTracks().forEach(function (t) { t.stop(); });
      state.rtc.stream = null;
    }
    state.rtc.callActive = false;
    state.rtc.peerConnected = false;
    state.rtc.statusText = 'Idle';
  }

  async function loadAll() {
    var res = await Promise.all([
      N.inTerm(sb.from('sections').select('id, dept, semester, name').order('semester').order('name'), 'term_id', term),
      sb.from('mentorships').select('student_id').eq('mentor_id', me.id),
      sb.from('mock_interview_slots').select('id, host_id, section_id, title, target_role, round_type, scheduled_at, duration_minutes, max_students, meeting_url, strict_mode, status, sections:section_id(dept, semester, name)').eq('host_id', me.id).order('scheduled_at', { ascending: false }).limit(24),
      sb.from('mock_interviews').select('*, profiles:student_id(id, full_name, usn, email)').order('created_at', { ascending: false }).limit(60)
    ]);

    if (res[2].error && N.isSchemaMissing(res[2].error)) {
      state.schemaMissing = true;
      return;
    }
    if (res[2].error) throw new Error(res[2].error.message);
    if (res[3].error) {
      if (N.isSchemaMissing(res[3].error)) { state.schemaMissing = true; return; }
      throw new Error(res[3].error.message);
    }

    state.schemaMissing = false;
    state.sections = (!res[0].error && res[0].data) || [];
    var mMap = {};
    ((!res[1].error && res[1].data) || []).forEach(function (m) { mMap[m.student_id] = true; });
    state.menteeIds = mMap;
    state.slots = res[2].data || [];
    state.sessions = res[3].data || [];

    if (state.activeSession) {
      var updated = state.sessions.find(function (x) { return x.id === state.activeSession.id; });
      if (updated) state.activeSession = updated;
    }
  }

  function hydrateConsoleFromSession(s) {
    state.activeSession = s;
    state.snapshotUrls = {};
    var sc = s.scorecard || {};
    var pl = sc.pillars || {};
    state.rubric = {
      technical: pl.technical != null ? Number(pl.technical) : 78,
      coding: pl.coding != null ? Number(pl.coding) : 75,
      resume_fit: pl.resume_fit != null ? Number(pl.resume_fit) : 80,
      communication: pl.communication != null ? Number(pl.communication) : 76,
      presence: pl.integrity != null ? Number(pl.integrity) : (s.integrity_score != null ? Number(s.integrity_score) : 95),
      verdict: s.verdict || 'Placement Ready',
      tags: Array.isArray(sc.tags) ? sc.tags.slice() : ['Honest on Resume'],
      weak_topics: Array.isArray(sc.weak_topics) ? sc.weak_topics.join(', ') : '',
      notes: sc.evaluator_notes || ''
    };
    if (s.coding_task && s.coding_task.title) {
      state.taskDraft = {
        title: s.coding_task.title,
        language: s.coding_task.language || 'javascript',
        prompt: s.coding_task.prompt || '',
        starter_code: s.coding_task.starter_code || ''
      };
    }
    setupSessionChannelAndPoll();
  }

  function setupSessionChannelAndPoll() {
    if (state.rtc.poll) { clearInterval(state.rtc.poll); state.rtc.poll = null; }
    if (state.rtc.channel) { try { sb.removeChannel(state.rtc.channel); } catch (_e) {} state.rtc.channel = null; }
    var s = state.activeSession;
    if (!s) return;

    var ch = sb.channel('nest-iv-' + s.id);
    ch.on('broadcast', { event: 'answer' }, async function (msg) {
      if (!state.rtc.pc || !msg.payload || !msg.payload.sdp) return;
      try {
        await state.rtc.pc.setRemoteDescription(new RTCSessionDescription(msg.payload.sdp));
        state.rtc.statusText = 'Connected to Student';
        var el = N.$('facRtcStatus');
        if (el) el.textContent = state.rtc.statusText;
      } catch (_e) {}
    });
    ch.on('broadcast', { event: 'ice' }, async function (msg) {
      if (!state.rtc.pc || !msg.payload || msg.payload.from !== 'student' || !msg.payload.candidate) return;
      try { await state.rtc.pc.addIceCandidate(new RTCIceCandidate(msg.payload.candidate)); } catch (_e) {}
    });
    ch.subscribe();
    state.rtc.channel = ch;

    state.rtc.poll = setInterval(async function () {
      if (!state.activeSession) return;
      var r = await sb.from('mock_interviews')
        .select('id, status, current_stage, coding_task, code_submission, integrity_score, integrity_events, retry_status, retry_note, scratchpad_notes, overall_score, verdict, scorecard')
        .eq('id', state.activeSession.id)
        .maybeSingle();
      if (r.error || !r.data) return;
      var prevCode = (state.activeSession.code_submission && state.activeSession.code_submission.code) || '';
      var nextCode = (r.data.code_submission && r.data.code_submission.code) || '';
      var prevEv = (state.activeSession.integrity_events || []).length;
      var nextEv = (r.data.integrity_events || []).length;
      var prevStatus = state.activeSession.status;
      Object.assign(state.activeSession, r.data);

      var codeEl = N.$('facLiveCode');
      if (codeEl && prevCode !== nextCode) {
        codeEl.textContent = nextCode || '// Student has not typed code yet…';
      }
      if (prevStatus !== r.data.status || prevEv !== nextEv) {
        render();
      }
    }, 2800);
  }

  async function connectFacultyVideo() {
    var s = state.activeSession;
    if (!s || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      N.toast('Camera/microphone unavailable in this browser.');
      return;
    }
    try {
      var stream = await navigator.mediaDevices.getUserMedia({ video: { width: 960, height: 540 }, audio: true });
      state.rtc.stream = stream;
      state.rtc.micMuted = false;
      state.rtc.camOff = false;
      if (state.rtc.pc) { try { state.rtc.pc.close(); } catch (_e) {} }

      var pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
      state.rtc.pc = pc;
      stream.getTracks().forEach(function (t) { pc.addTrack(t, stream); });
      pc.ontrack = function (ev) {
        state.rtc.peerConnected = true;
        var rv = N.$('facRemoteVid');
        if (rv) rv.srcObject = ev.streams[0];
      };
      pc.onicecandidate = function (ev) {
        if (ev.candidate && state.rtc.channel) {
          state.rtc.channel.send({ type: 'broadcast', event: 'ice', payload: { from: 'faculty', candidate: ev.candidate } });
        }
      };

      var offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      if (state.rtc.channel) {
        state.rtc.channel.send({ type: 'broadcast', event: 'offer', payload: { from: 'faculty', sdp: offer } });
      }
      state.rtc.callActive = true;
      state.rtc.statusText = 'Offer Sent — Waiting for student stream…';
      render();
      var lv = N.$('facLocalVid');
      if (lv) lv.srcObject = stream;
    } catch (err) {
      N.toast('Camera permission failed: ' + err.message);
    }
  }

  function calcWeightedScore(r) {
    return Math.round(
      Number(r.technical) * 0.30 +
      Number(r.coding) * 0.25 +
      Number(r.resume_fit) * 0.20 +
      Number(r.communication) * 0.15 +
      Number(r.presence) * 0.10
    );
  }

  function renderDashboard() {
    var pendingRetries = state.sessions.filter(function (s) {
      return s.status === 'locked_violation' && s.retry_status === 'pending';
    });
    var manualSessions = state.sessions.filter(function (s) { return s.mode === 'manual'; });
    var recentAll = state.sessions.slice(0, 20);
    var slotOpts = '<option value="">Open to any student</option>' + state.sections.map(function (sec) {
      return '<option value="' + esc(sec.id) + '"' + (state.slotForm.section_id === sec.id ? ' selected' : '') + '>' +
        esc(sec.dept + ' · Sem ' + sec.semester + ' ' + sec.name) + '</option>';
    }).join('');

    return '<div class="iv-wrap">' +
      '<div class="banner">' +
        '<b>Faculty &amp; Mentor Mock Panel Hub</b> — Schedule section or open mock interview slots, unlock strict-proctor retry requests, push live coding tasks directly to students\' screens, and submit 5-axis placement scorecards. <span class="dim">(HOD accounts retain department read-only visibility.)</span>' +
      '</div>' +
      (pendingRetries.length
        ? '<section class="card"><div class="card-head"><div><h2>Pending Strict-Lock Retry Requests</h2><span class="aside">' + pendingRetries.length + ' waiting</span></div></div>' +
            '<ul class="list">' + pendingRetries.map(function (s) {
              var st = s.profiles || {};
              return '<li><div class="list-row" style="align-items:flex-start">' +
                '<div><div class="title-line">' + esc(st.full_name || 'Student') + ' (' + esc(st.usn || '') + ') · <span class="pill risk">Integrity ' + Number(s.integrity_score) + '%</span></div>' +
                  '<div class="meta-line">' + esc(s.target_role) + ' · Reason: "' + esc(s.retry_note || 'No reason provided') + '"</div></div>' +
                '<div class="row">' +
                  '<button type="button" class="btn sm primary" data-retrydec="approved" data-sid="' + esc(s.id) + '">Approve Unlock</button>' +
                  '<button type="button" class="btn sm danger" data-retrydec="rejected" data-sid="' + esc(s.id) + '">Decline</button>' +
                  '<button type="button" class="btn sm" data-opencon="' + esc(s.id) + '">Inspect Log</button>' +
                '</div></div></li>';
            }).join('') + '</ul></section>'
        : '') +

      '<div class="iv-fac-grid">' +
        '<section class="card">' +
          '<div class="card-head"><div><h2>Schedule Manual Mock Slot</h2><span class="aside">Appears immediately in Student Mock Studio</span></div></div>' +
          '<div style="display:grid;gap:10px">' +
            '<label class="field">Slot Title<input type="text" id="slTitle" maxlength="140" value="' + esc(state.slotForm.title) + '"></label>' +
            '<div class="row" style="gap:10px">' +
              '<label class="field" style="flex:1;min-width:170px">Target Role<input type="text" id="slRole" maxlength="100" value="' + esc(state.slotForm.target_role) + '"></label>' +
              '<label class="field" style="flex:1;min-width:160px">Round Focus<select id="slRound">' +
                [['full_panel', 'Full Panel'], ['technical', 'Technical'], ['coding', 'Live Coding'], ['hr', 'HR Behavioral']].map(function (x) {
                  return '<option value="' + x[0] + '"' + (state.slotForm.round_type === x[0] ? ' selected' : '') + '>' + x[1] + '</option>';
                }).join('') + '</select></label>' +
            '</div>' +
            '<div class="row" style="gap:10px">' +
              '<label class="field" style="flex:1;min-width:170px">Target Section<select id="slSec">' + slotOpts + '</select></label>' +
              '<label class="field" style="flex:1;min-width:170px">Date &amp; Time<input type="datetime-local" id="slWhen" value="' + esc(state.slotForm.scheduled_at) + '"></label>' +
            '</div>' +
            '<div class="row" style="gap:10px">' +
              '<label class="field" style="flex:1;min-width:110px">Minutes<input type="number" id="slDur" min="15" max="120" value="' + Number(state.slotForm.duration_minutes) + '"></label>' +
              '<label class="field" style="flex:1;min-width:110px">Max Seats<input type="number" id="slMax" min="1" max="50" value="' + Number(state.slotForm.max_students) + '"></label>' +
              '<label class="field" style="flex:2;min-width:180px">Fallback Meet/Zoom URL (optional)<input type="url" id="slUrl" placeholder="https://meet.google.com/…" value="' + esc(state.slotForm.meeting_url) + '"></label>' +
            '</div>' +
            '<label style="display:flex;gap:8px;align-items:center;font-size:14px">' +
              '<input type="checkbox" id="slStrict"' + (state.slotForm.strict_mode ? ' checked' : '') + '> Enable Strict Proctoring Alerts on Student Studio' +
            '</label>' +
            '<div class="row"><button type="button" class="btn primary" id="createSlotBtn">Publish Mock Slot</button></div>' +
            '<p class="msg" id="slMsg" role="status"></p>' +
          '</div>' +
        '</section>' +

        '<section class="card">' +
          '<div class="card-head"><div><h2>My Scheduled Panel Slots</h2><span class="aside">' + state.slots.length + ' slots</span></div></div>' +
          (state.slots.length
            ? '<ul class="list">' + state.slots.map(function (sl) {
                var booked = state.sessions.filter(function (x) { return x.slot_id === sl.id; });
                return '<li><div class="list-row" style="align-items:flex-start">' +
                  '<div><div class="title-line">' + esc(sl.title) + ' <span class="pill ' + (sl.status === 'live' ? 'ok' : sl.status === 'open' ? 'watch' : 'muted') + '">' + esc(sl.status) + '</span></div>' +
                  '<div class="meta-line">' + esc(sl.target_role) + ' · ' + esc(N.fmtDateTime(sl.scheduled_at)) + ' · ' + booked.length + '/' + Number(sl.max_students) + ' booked' +
                    (sl.sections ? ' · ' + esc(sl.sections.dept + ' Sem ' + sl.sections.semester + sl.sections.name) : ' · All sections') + '</div></div>' +
                  '<div class="row">' +
                    (sl.status !== 'live' ? '<button type="button" class="btn sm ok" data-slotst="live" data-slotid="' + esc(sl.id) + '">Go Live</button>' : '') +
                    (sl.status !== 'closed' ? '<button type="button" class="btn sm" data-slotst="closed" data-slotid="' + esc(sl.id) + '">Close</button>' : '') +
                    (!booked.length ? '<button type="button" class="btn sm danger" data-delslot="' + esc(sl.id) + '">Delete</button>' : '') +
                  '</div></div></li>';
              }).join('') + '</ul>'
            : '<p class="empty">No mock slots scheduled yet. Create one to invite students.</p>') +
        '</section>' +
      '</div>' +

      '<section class="card">' +
        '<div class="card-head"><div><h2>Manual Panel Queue &amp; Mentee Interviews</h2><span class="aside">' + manualSessions.length + ' manual · ' + recentAll.length + ' visible</span></div></div>' +
        (recentAll.length
          ? '<table class="data compact"><thead><tr><th>Student</th><th>Mode &amp; Role</th><th>Stage / Status</th><th>Integrity</th><th>Score</th><th>Action</th></tr></thead><tbody>' +
            recentAll.map(function (s) {
              var st = s.profiles || {};
              var badge = s.status === 'completed' ? 'ok' : s.status === 'locked_violation' ? 'risk' : 'watch';
                var cm = (s.resume_context && s.resume_context.capture_mode) || (s.strict_mode ? 'proctored' : 'voice_only');
                return '<tr>' +
                '<td><b>' + esc(st.full_name || 'Student') + '</b><br><span class="meta-line">' + esc(st.usn || '') + '</span></td>' +
                '<td><span class="pill ' + (s.mode === 'manual' ? 'watch' : 'muted') + '">' + esc(s.mode.toUpperCase()) + '</span> <span class="pill muted">' + esc(cm === 'proctored' ? 'Cam Proctored' : cm === 'text_only' ? 'Text Only' : 'Voice Only') + '</span> ' + esc(s.target_role) + '</td>' +
                '<td><span class="pill ' + badge + '">' + esc(s.status) + '</span><br><span class="meta-line">' + esc(s.current_stage || '') + '</span></td>' +
                '<td>' + Number(s.integrity_score) + '% (' + (s.integrity_events || []).length + ' alerts)</td>' +
                '<td>' + (s.overall_score != null ? '<b>' + Number(s.overall_score) + '/100</b>' : '<span class="dim">Pending</span>') + '</td>' +
                '<td><button type="button" class="btn sm primary" data-opencon="' + esc(s.id) + '">' + (s.status === 'completed' ? 'Review / Edit' : 'Open Panel') + '</button></td>' +
              '</tr>';
            }).join('') + '</tbody></table>'
          : '<p class="empty">No student mock interviews visible yet. Slots you create and mentee sessions appear here automatically.</p>') +
      '</section>' +
    '</div>';
  }

  function renderConsole() {
    var s = state.activeSession;
    var st = s.profiles || {};
    var rc = s.resume_context || {};
    var taskActive = s.coding_task && !s.coding_task.closed;
    var codeText = (s.code_submission && s.code_submission.code) || '// Waiting for student code…';
    var codeLang = (s.code_submission && s.code_submission.language) || state.taskDraft.language || 'javascript';
    var evs = Array.isArray(s.integrity_events) ? s.integrity_events : [];
    var estScore = calcWeightedScore(state.rubric);
    var slotObj = state.slots.find(function (sl) { return sl.id === s.slot_id; });

    return '<div class="iv-wrap">' +
      '<div class="iv-room">' +
        '<div class="iv-topbar">' +
          '<div class="iv-hud-pills">' +
            '<span class="iv-badge">' + esc(st.full_name || 'Student') + ' (' + esc(st.usn || '') + ')</span>' +
            '<span class="iv-badge warn">' + esc(s.mode.toUpperCase()) + ' · ' + esc(s.strict_mode ? 'Proctored Cam' : 'Practice No-Cam') + ' · ' + esc(s.target_role) + '</span>' +
            '<span class="iv-badge ' + (Number(s.integrity_score) >= 75 ? 'ok' : 'risk') + '">Integrity ' + Number(s.integrity_score) + '%</span>' +
            '<span class="iv-badge">' + esc(s.status) + '</span>' +
          '</div>' +
          '<div class="row">' +
            (s.mode === 'manual' && s.status !== 'completed' ? '<button type="button" class="iv-dock-btn fac-accent" id="facStartLiveBtn">' + ico('live', 14) + ' Mark Panel Live</button>' : '') +
            (slotObj && slotObj.meeting_url ? '<a class="iv-dock-btn" href="' + esc(slotObj.meeting_url) + '" target="_blank" rel="noopener">Open Meet Backup ↗</a>' : '') +
            '<button type="button" class="iv-dock-btn" id="facBackBtn">' + ico('back', 14) + ' Back to Queue</button>' +
          '</div>' +
        '</div>' +

        '<div class="iv-stage' + (s.mode === 'manual' ? ' drawer-open' : '') + '">' +
          '<div class="iv-video-pane">' +
            '<div class="iv-tiles">' +
              '<div class="iv-tile"><video id="facRemoteVid" autoplay playsinline></video>' +
                '<span class="iv-tile-label">' + esc(st.full_name || 'Candidate') + ' · <span id="facRtcStatus">' + esc(state.rtc.statusText) + '</span></span></div>' +
              '<div class="iv-tile self"><video id="facLocalVid" autoplay muted playsinline></video>' +
                '<span class="iv-tile-label">You (Interviewer)' + (state.rtc.camOff ? ' · Cam Off' : '') + '</span></div>' +
            '</div>' +
            '<div class="row" style="justify-content:space-between">' +
              '<div class="row">' +
                '<button type="button" class="iv-dock-btn fac-accent" id="facCallBtn">' + ico('video', 14) + ' ' + (state.rtc.callActive ? 'Re-Send WebRTC Offer' : 'Connect 1-on-1 Video') + '</button>' +
                '<button type="button" class="iv-dock-btn" id="facMuteBtn"' + (!state.rtc.stream ? ' disabled' : '') + '>' + ico(state.rtc.micMuted ? 'micOff' : 'mic', 14) + ' ' + (state.rtc.micMuted ? 'Unmute' : 'Mute') + '</button>' +
                '<button type="button" class="iv-dock-btn" id="facCamBtn"' + (!state.rtc.stream ? ' disabled' : '') + '>' + ico(state.rtc.camOff ? 'camOff' : 'video', 14) + ' ' + (state.rtc.camOff ? 'Show Cam' : 'Hide Cam') + '</button>' +
              '</div>' +
              '<span class="dim" style="font-size:12.5px">Live code &amp; task state auto-sync every 2.8s via Supabase.</span>' +
            '</div>' +

            '<div style="background:#171e29;border:1px solid #2b3545;border-radius:10px;padding:12px;display:grid;gap:8px">' +
              '<div class="list-row"><b>Candidate ATS Resume Brief</b>' +
                ((rc.overall_score != null || rc.ats_score != null) ? '<span class="iv-badge">ATS ' + Number(rc.overall_score != null ? rc.overall_score : rc.ats_score) + '/100</span>' : '') + '</div>' +
              ((rc.summary_critique || rc.projects_summary) ? '<p style="margin:0;font-size:13.5px;color:#d6e0ec">' + esc(rc.summary_critique || rc.projects_summary) + '</p>' : '') +
              (rc.missing_keywords && rc.missing_keywords.length
                ? '<div style="font-size:12.5px;color:#f6c462"><b>Resume Gaps to Probe:</b> ' + esc(rc.missing_keywords.slice(0, 6).join(', ')) + '</div>' : '') +
              (rc.loopholes && rc.loopholes.length
                ? '<div style="font-size:12.5px;color:#a9b4c4"><b>Loopholes:</b> ' + esc(rc.loopholes.map(function (l) { return l.loophole || l; }).slice(0, 3).join(' · ')) + '</div>' : '') +
              (!(rc.summary_critique || rc.projects_summary) && !(rc.missing_keywords && rc.missing_keywords.length)
                ? '<p class="dim" style="margin:0;font-size:13px">No ATS resume attached by student — probe projects directly from resume PDF/oral intro.</p>' : '') +
            '</div>' +
          '</div>' +

          '<aside class="iv-drawer">' +
            '<div class="list-row"><b>Live Coding Task Control</b>' +
              '<span class="iv-badge ' + (taskActive ? 'warn' : '') + '">' + (taskActive ? 'Active on Student Screen' : 'Drawer Closed') + '</span></div>' +
            '<div class="iv-chips">' + PRESET_TASKS.map(function (t) {
              return '<button type="button" class="iv-chip" data-preset="' + esc(t.id) + '">' + esc(t.label) + '</button>';
            }).join('') + '</div>' +
            '<input type="text" id="facTaskTitle" placeholder="Task title" value="' + esc(state.taskDraft.title) + '">' +
            '<div class="row"><select id="facTaskLang">' + ['javascript', 'python', 'sql', 'java'].map(function (lg) {
              return '<option value="' + lg + '"' + (state.taskDraft.language === lg ? ' selected' : '') + '>' + lg + '</option>';
            }).join('') + '</select>' +
              '<button type="button" class="iv-dock-btn fac-accent" id="facPushTaskBtn">' + ico('push', 14) + ' Push Task to Student</button>' +
              '<button type="button" class="iv-dock-btn primary" id="facCloseTaskBtn"' + (!taskActive ? ' disabled' : '') + '>' + ico('lock', 14) + ' Close Task → Oral Defense</button>' +
            '</div>' +
            '<textarea id="facTaskPrompt" rows="2" placeholder="Problem statement…">' + esc(state.taskDraft.prompt) + '</textarea>' +
            '<textarea id="facTaskStarter" rows="2" placeholder="Starter code…">' + esc(state.taskDraft.starter_code) + '</textarea>' +
            '<div><span class="eyebrow" style="color:#9eb0c7">Student Live Code (' + esc(codeLang) + ')</span>' +
              '<pre class="iv-live-code" id="facLiveCode">' + esc(codeText) + '</pre></div>' +
          '</aside>' +
        '</div>' +
      '</div>' +

      '<div class="iv-fac-grid">' +
        '<section class="card">' +
          '<div class="card-head"><div><h2>15-Second 5-Axis Rubric Grader</h2><span class="aside">Weighted Total: ' + estScore + '/100</span></div></div>' +
          '<div style="display:grid;gap:10px">' +
            [['technical', 'Technical Depth (30%)'], ['coding', 'Code & Problem Solving (25%)'], ['resume_fit', 'Resume Consistency (20%)'], ['communication', 'Communication & STAR (15%)'], ['presence', 'Presence & Integrity (10%)']].map(function (ax) {
              return '<div class="iv-rubric-row"><span>' + esc(ax[1]) + '</span><b>' + Number(state.rubric[ax[0]]) + '%</b>' +
                '<input type="range" min="0" max="100" data-rub="' + ax[0] + '" value="' + Number(state.rubric[ax[0]]) + '"></div>';
            }).join('') +
            '<div class="row">' +
              '<label class="field" style="flex:1">Verdict<select id="facVerdict">' +
                ['Placement Ready', 'Strong Hire Signal', 'Promising — Polish Gaps', 'Needs Mock Retake'].map(function (v) {
                  return '<option value="' + esc(v) + '"' + (state.rubric.verdict === v ? ' selected' : '') + '>' + esc(v) + '</option>';
                }).join('') + '</select></label>' +
            '</div>' +
            '<div><span class="eyebrow">Quick Feedback Tags</span><div class="iv-chips" style="margin-top:6px">' + QUICK_TAGS.map(function (tag) {
              var on = state.rubric.tags.indexOf(tag) >= 0;
              return '<button type="button" class="iv-chip ' + (on ? 'active' : '') + '" data-tagchip="' + esc(tag) + '">' + esc(tag) + '</button>';
            }).join('') + '</div></div>' +
            '<label class="field">Weak Topics (powers 1-click AI Roadmap button for student)' +
              '<input type="text" id="facWeakInp" placeholder="e.g. Dynamic Programming, SQL Joins, STAR Behavioral" value="' + esc(state.rubric.weak_topics) + '"></label>' +
            '<label class="field">Evaluator Feedback Summary' +
              '<textarea id="facNotesInp" rows="3" placeholder="Key strengths and concrete next steps for this student…">' + esc(state.rubric.notes) + '</textarea></label>' +
            '<div class="row"><button type="button" class="btn primary" id="facGradeBtn">Submit Final Scorecard (' + estScore + '/100)</button></div>' +
            '<p class="msg" id="facGradeMsg" role="status"></p>' +
          '</div>' +
        '</section>' +

        '<section class="card">' +
          '<div class="card-head"><div><h2>Integrity Events &amp; Violation Snapshots</h2><span class="aside">' + evs.length + ' recorded</span></div></div>' +
          (s.retry_status === 'pending'
            ? '<div class="banner" style="margin-bottom:10px"><b>Student Requested Retry:</b> "' + esc(s.retry_note || '') + '"<br>' +
                '<div class="row" style="margin-top:8px"><button type="button" class="btn sm primary" data-retrydec="approved" data-sid="' + esc(s.id) + '">Approve Unlock</button>' +
                '<button type="button" class="btn sm danger" data-retrydec="rejected" data-sid="' + esc(s.id) + '">Decline</button></div></div>'
            : '') +
          (evs.length
            ? '<ul class="list">' + evs.map(function (ev, i) {
                var snap = ev.snapshot_path ? state.snapshotUrls[ev.snapshot_path] : null;
                return '<li><div><b>' + esc(ev.type) + '</b> <span class="pill ' + (Number(ev.tier) >= 3 ? 'risk' : 'watch') + '">Tier ' + Number(ev.tier) + '</span>' +
                  '<div class="meta-line">' + esc(ev.detail || '') + (ev.at ? ' · ' + esc(ev.at) : '') + '</div>' +
                  (ev.snapshot_path
                    ? (snap
                        ? '<img class="iv-snap-thumb" src="' + esc(snap) + '" alt="Violation snapshot ' + (i + 1) + '">'
                        : '<button type="button" class="btn sm" style="margin-top:6px" data-viewsnap="' + esc(ev.snapshot_path) + '">Load Camera Snapshot</button>')
                    : '') +
                '</div></li>';
              }).join('') + '</ul>'
            : '<p class="empty">Zero proctoring alerts raised in this session.</p>') +
          (s.scratchpad_notes
            ? '<div style="margin-top:14px"><span class="eyebrow">Student Scratchpad Notes</span><p class="dim" style="font-size:13.5px;white-space:pre-wrap">' + esc(s.scratchpad_notes) + '</p></div>' : '') +
        '</section>' +
      '</div>' +
    '</div>';
  }

  function render() {
    if (state.schemaMissing) {
      app.innerHTML = '<section class="card"><h2>Mock Interview Panels unavailable</h2>' +
        '<p>Database migration <code>20261206030000_mock_interviews.sql</code> needs to be applied.</p></section>';
      return;
    }
    app.innerHTML = state.activeSession ? renderConsole() : renderDashboard();
    if (state.activeSession && state.rtc.stream) {
      var lv = N.$('facLocalVid');
      if (lv && !lv.srcObject) lv.srcObject = state.rtc.stream;
    }
  }

  app.addEventListener('input', function (e) {
    var t = e.target;
    if (t.id === 'slTitle') state.slotForm.title = t.value;
    else if (t.id === 'slRole') state.slotForm.target_role = t.value;
    else if (t.id === 'slRound') state.slotForm.round_type = t.value;
    else if (t.id === 'slSec') state.slotForm.section_id = t.value;
    else if (t.id === 'slWhen') state.slotForm.scheduled_at = t.value;
    else if (t.id === 'slDur') state.slotForm.duration_minutes = Number(t.value) || 30;
    else if (t.id === 'slMax') state.slotForm.max_students = Number(t.value) || 5;
    else if (t.id === 'slUrl') state.slotForm.meeting_url = t.value;
    else if (t.id === 'facTaskTitle') state.taskDraft.title = t.value;
    else if (t.id === 'facTaskLang') state.taskDraft.language = t.value;
    else if (t.id === 'facTaskPrompt') state.taskDraft.prompt = t.value;
    else if (t.id === 'facTaskStarter') state.taskDraft.starter_code = t.value;
    else if (t.id === 'facVerdict') state.rubric.verdict = t.value;
    else if (t.id === 'facWeakInp') state.rubric.weak_topics = t.value;
    else if (t.id === 'facNotesInp') state.rubric.notes = t.value;
    else if (t.hasAttribute('data-rub')) {
      var k = t.getAttribute('data-rub');
      state.rubric[k] = Number(t.value);
      var lbl = t.previousElementSibling;
      if (lbl) lbl.textContent = state.rubric[k] + '%';
      var btn = N.$('facGradeBtn');
      if (btn) btn.textContent = 'Submit Final Scorecard (' + calcWeightedScore(state.rubric) + '/100)';
    }
  });

  app.addEventListener('change', function (e) {
    if (e.target.id === 'slStrict') state.slotForm.strict_mode = !!e.target.checked;
  });

  app.addEventListener('click', async function (e) {
    var b;

    if (e.target.closest('#createSlotBtn')) {
      var cBtn = e.target.closest('#createSlotBtn');
      var f = state.slotForm;
      if (!f.title.trim() || !f.target_role.trim() || !f.scheduled_at) {
        return N.say(N.$('slMsg'), 'err', 'Fill title, role, and scheduled time.');
      }
      await N.busy(cBtn, 'Publishing…', async function () {
        var r = await sb.from('mock_interview_slots').insert({
          host_id: me.id,
          section_id: f.section_id || null,
          title: f.title.trim(),
          target_role: f.target_role.trim(),
          round_type: f.round_type,
          scheduled_at: new Date(f.scheduled_at).toISOString(),
          duration_minutes: Math.max(15, Math.min(180, Number(f.duration_minutes) || 30)),
          max_students: Math.max(1, Math.min(100, Number(f.max_students) || 5)),
          meeting_url: f.meeting_url.trim() || null,
          strict_mode: !!f.strict_mode,
          status: 'open'
        });
        if (r.error) return N.say(N.$('slMsg'), 'err', r.error.message);
        N.toast('Mock panel slot published');
        await loadAll();
        render();
      });
      return;
    }

    if ((b = e.target.closest('[data-slotst]'))) {
      var r = await sb.from('mock_interview_slots').update({ status: b.getAttribute('data-slotst'), updated_at: new Date().toISOString() }).eq('id', b.getAttribute('data-slotid'));
      if (r.error) return N.toast(r.error.message);
      await loadAll();
      render();
      return;
    }

    if ((b = e.target.closest('[data-delslot]'))) {
      if (!confirm('Delete this unbooked slot?')) return;
      var dr = await sb.from('mock_interview_slots').delete().eq('id', b.getAttribute('data-delslot'));
      if (dr.error) return N.toast(dr.error.message);
      await loadAll();
      render();
      return;
    }

    if ((b = e.target.closest('[data-retrydec]'))) {
      var dec = b.getAttribute('data-retrydec');
      var sid = b.getAttribute('data-sid');
      var rr = await sb.rpc('faculty_manage_mock_session', {
        p_interview_id: sid,
        p_action: 'review_retry',
        p_payload: { decision: dec, note: dec === 'approved' ? 'Approved by panel faculty' : 'Please schedule a fresh slot' }
      });
      if (rr.error) return N.toast(rr.error.message);
      N.toast(dec === 'approved' ? 'Session unlocked' : 'Retry declined');
      await loadAll();
      if (state.activeSession && state.activeSession.id === sid && rr.data) Object.assign(state.activeSession, rr.data);
      render();
      return;
    }

    if ((b = e.target.closest('[data-opencon]'))) {
      var found = state.sessions.find(function (x) { return x.id === b.getAttribute('data-opencon'); });
      if (!found) return;
      hydrateConsoleFromSession(found);
      render();
      return;
    }

    if (e.target.closest('#facBackBtn')) {
      teardownFacultyRtc();
      state.activeSession = null;
      await loadAll();
      render();
      return;
    }

    if (e.target.closest('#facStartLiveBtn') && state.activeSession) {
      var lr = await sb.rpc('faculty_manage_mock_session', { p_interview_id: state.activeSession.id, p_action: 'start_live', p_payload: {} });
      if (lr.error) return N.toast(lr.error.message);
      if (lr.data) Object.assign(state.activeSession, lr.data);
      if (state.rtc.channel) state.rtc.channel.send({ type: 'broadcast', event: 'task_update', payload: {} });
      N.toast('Panel marked live');
      render();
      return;
    }

    if (e.target.closest('#facCallBtn')) {
      await connectFacultyVideo();
      return;
    }

    if (e.target.closest('#facMuteBtn') && state.rtc.stream) {
      state.rtc.micMuted = !state.rtc.micMuted;
      state.rtc.stream.getAudioTracks().forEach(function (t) { t.enabled = !state.rtc.micMuted; });
      render();
      return;
    }

    if (e.target.closest('#facCamBtn') && state.rtc.stream) {
      state.rtc.camOff = !state.rtc.camOff;
      state.rtc.stream.getVideoTracks().forEach(function (t) { t.enabled = !state.rtc.camOff; });
      render();
      return;
    }

    if ((b = e.target.closest('[data-preset]'))) {
      var pr = PRESET_TASKS.find(function (x) { return x.id === b.getAttribute('data-preset'); });
      if (pr) {
        state.taskDraft = { title: pr.title, language: pr.language, prompt: pr.prompt, starter_code: pr.starter_code };
        render();
      }
      return;
    }

    if (e.target.closest('#facPushTaskBtn') && state.activeSession) {
      var pBtn = e.target.closest('#facPushTaskBtn');
      await N.busy(pBtn, 'Pushing…', async function () {
        var r = await sb.rpc('faculty_manage_mock_session', {
          p_interview_id: state.activeSession.id,
          p_action: 'push_task',
          p_payload: state.taskDraft
        });
        if (r.error) return N.toast(r.error.message);
        if (r.data) Object.assign(state.activeSession, r.data);
        if (state.rtc.channel) state.rtc.channel.send({ type: 'broadcast', event: 'task_update', payload: {} });
        N.toast('Coding task pushed to student drawer');
        render();
      });
      return;
    }

    if (e.target.closest('#facCloseTaskBtn') && state.activeSession) {
      var cr = await sb.rpc('faculty_manage_mock_session', { p_interview_id: state.activeSession.id, p_action: 'close_task', p_payload: {} });
      if (cr.error) return N.toast(cr.error.message);
      if (cr.data) Object.assign(state.activeSession, cr.data);
      if (state.rtc.channel) state.rtc.channel.send({ type: 'broadcast', event: 'task_update', payload: {} });
      N.toast('Task drawer closed — back to discussion');
      render();
      return;
    }

    if ((b = e.target.closest('[data-tagchip]'))) {
      var tg = b.getAttribute('data-tagchip');
      var idx = state.rubric.tags.indexOf(tg);
      if (idx >= 0) state.rubric.tags.splice(idx, 1);
      else state.rubric.tags.push(tg);
      render();
      return;
    }

    if ((b = e.target.closest('[data-viewsnap]'))) {
      var sp = b.getAttribute('data-viewsnap');
      var sr = await sb.storage.from('interview-snapshots').createSignedUrl(sp, 120);
      if (sr.error || !sr.data || !sr.data.signedUrl) return N.toast((sr.error && sr.error.message) || 'Could not load snapshot');
      state.snapshotUrls[sp] = sr.data.signedUrl;
      render();
      return;
    }

    if (e.target.closest('#facGradeBtn') && state.activeSession) {
      var gBtn = e.target.closest('#facGradeBtn');
      await N.busy(gBtn, 'Saving scorecard…', async function () {
        var weakArr = state.rubric.weak_topics.split(',').map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 8);
        var gr = await sb.rpc('faculty_manage_mock_session', {
          p_interview_id: state.activeSession.id,
          p_action: 'grade',
          p_payload: {
            technical: Number(state.rubric.technical),
            coding: Number(state.rubric.coding),
            resume_fit: Number(state.rubric.resume_fit),
            communication: Number(state.rubric.communication),
            presence: Number(state.rubric.presence),
            verdict: state.rubric.verdict,
            tags: state.rubric.tags,
            weak_topics: weakArr,
            notes: state.rubric.notes
          }
        });
        if (gr.error) return N.say(N.$('facGradeMsg'), 'err', gr.error.message);
        if (gr.data) Object.assign(state.activeSession, gr.data);
        if (state.rtc.channel) state.rtc.channel.send({ type: 'broadcast', event: 'task_update', payload: {} });
        N.toast('Final scorecard submitted & published to student');
        await loadAll();
        render();
      });
    }
  });

  window.addEventListener('beforeunload', teardownFacultyRtc);

  await loadAll();
  render();
})();
