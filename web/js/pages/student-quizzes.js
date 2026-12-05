/* Student Quizzes:
   - Live & past quiz list
   - Pre-quiz Flight Check + Fullscreen anti-cheat lockdown runner
   - Campus Wi-Fi offline answer queue + auto-retry
   - Confidence toggle, option strike-through, keyboard shortcuts, anxiety-free timer
   - Locked violation retry request workflow
   - Post-quiz Misconception Matrix, distractor explanations, leaderboard,
     and 1-click "Fix My Weak Spots" micro-drill. */
(async function () {
  'use strict';
  var N = NEST, sb = N.sb, esc = N.esc, must = N.must;
  var me = await N.requireRole('student');
  var app = N.shell(me, {
    active: 'quizzes',
    title: 'Quizzes',
    sub: 'Attend live quizzes, view leaderboards, and fix weak spots.'
  });

  var LETTERS = ['A', 'B', 'C', 'D'];
  var VIOLATION_LABEL = {
    tab_switch: 'Switched browser tab',
    window_blur: 'Switched window or lost focus',
    copy_attempt: 'Blocked copy / inspect shortcut',
    fullscreen_exit: 'Exited fullscreen mode'
  };
  var QUAD_LABEL = {
    dangerous_blind_spot: ['risk', 'Dangerous Blind Spot'],
    lucky_guess: ['watch', 'Lucky Guess'],
    mastered: ['ok', 'Mastered'],
    needs_review: ['muted', 'Needs Review']
  };

  var state = {
    view: 'list',      // 'list' | 'flight' | 'locked' | 'runner' | 'results'
    quizzes: [],
    selectedQuiz: null,
    runner: null,
    results: null,
    drill: null,       // { weak_topics, questions, picks: {} }
    drillLoading: false
  };

  // ---------------------------------------------------------------- cleanup & queue

  function queueKey(attemptId) { return 'nest.qzQueue.' + attemptId; }
  function loadQueue(attemptId) {
    try { return JSON.parse(localStorage.getItem(queueKey(attemptId)) || '[]'); } catch (e) { return []; }
  }
  function saveQueue(attemptId, list) {
    try {
      if (!list.length) localStorage.removeItem(queueKey(attemptId));
      else localStorage.setItem(queueKey(attemptId), JSON.stringify(list));
    } catch (e) { /* storage unavailable */ }
  }

  function isNetworkErr(err) {
    var m = (err && err.message) || String(err || '');
    return !navigator.onLine || /failed to fetch|network|load failed|timeout|err_internet|aborted/i.test(m);
  }

  function cleanupRunner() {
    var r = state.runner;
    if (!r) return;
    r.tearingDown = true;
    if (r.tickId) clearInterval(r.tickId);
    if (r.livePollId) clearInterval(r.livePollId);
    if (r.liveChannel && sb.removeChannel) sb.removeChannel(r.liveChannel);
    if (r.retryTimer) clearTimeout(r.retryTimer);
    if (r.blurTimer) clearTimeout(r.blurTimer);
    if (r.boundCleanup) r.boundCleanup();
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(function () {});
    }
    state.runner = null;
  }

  function updateStudentBadge() {
    var el = N.$('studentQuizBadge');
    if (!el) return;
    var n = state.quizzes.filter(function (q) {
      return q.status === 'live' && (!q.attempt_status || q.attempt_status === 'in_progress' || (q.attempt_status === 'locked_violation' && q.retry_status === 'approved'));
    }).length;
    el.textContent = n || '';
    el.hidden = !n;
  }

  // ---------------------------------------------------------------- data loading

  async function loadList() {
    var r = await sb.rpc('student_quiz_list');
    if (r.error) {
      if (N.isSchemaMissing(r.error)) { state.schemaMissing = true; state.quizzes = []; return; }
      throw new Error(r.error.message);
    }
    state.schemaMissing = false;
    state.quizzes = r.data || [];
    updateStudentBadge();
  }

  async function openResults(quizRow) {
    cleanupRunner();
    state.selectedQuiz = quizRow;
    state.drill = null;
    state.view = 'results';
    app.innerHTML = '<p class="loading">Loading scorecard &amp; weak spots…</p>';

    var jobs = [
      must(sb.rpc('student_quiz_weak_areas', { p_quiz_id: quizRow.quiz_id, p_student_id: me.id })),
      must(sb.rpc('get_quiz_attempt_review', { p_attempt_id: quizRow.attempt_id }))
    ];
    if (quizRow.show_leaderboard) {
      jobs.push(must(sb.rpc('quiz_leaderboard', { p_quiz_id: quizRow.quiz_id })));
    }
    var res = await Promise.all(jobs);
    state.results = {
      quiz: quizRow,
      weakAreas: res[0].data || [],
      review: res[1].data,
      leaderboard: res[2] ? (res[2].data || []) : null
    };
    render();
  }

  async function beginQuizFromFlight(quizRow, btn) {
    await N.busy(btn, 'Starting…', async function () {
      if (quizRow.strict_mode && document.documentElement.requestFullscreen) {
        try { await document.documentElement.requestFullscreen(); } catch (e) { /* proceed if OS/browser blocks fullscreen */ }
      }
      var res = await sb.rpc('start_quiz_attempt', { p_quiz_id: quizRow.quiz_id });
      if (res.error) {
        if (document.fullscreenElement && document.exitFullscreen) {
          document.exitFullscreen().catch(function () {});
        }
        N.say(N.$('flightMsg'), 'err', res.error.message);
        return;
      }

      var data = res.data;
      if (data.expired) {
        if (document.fullscreenElement && document.exitFullscreen) {
          document.exitFullscreen().catch(function () {});
        }
        N.toast('Quiz timer expired and your attempt was submitted.');
        await loadList();
        var updated = state.quizzes.find(function (x) { return x.quiz_id === quizRow.quiz_id; });
        if (updated && updated.attempt_id) return openResults(updated);
        state.view = 'list';
        render();
        return;
      }

      var answeredMap = {};
      (data.attempt.answered_question_ids || []).forEach(function (id) { answeredMap[id] = true; });
      // Also mark locally queued answers from an earlier connection drop as pending-done.
      var queued = loadQueue(data.attempt.id);
      queued.forEach(function (item) { answeredMap[item.p_question_id] = true; });

      var qs = data.questions || [];
      var isLive = data.quiz.delivery_mode === 'live';
      var firstIdx = isLive ? Math.min(Math.max(0, Number(data.quiz.live_question_index || 0)), Math.max(0, qs.length - 1)) : 0;
      if (!isLive) {
        while (firstIdx < qs.length && answeredMap[qs[firstIdx].id]) firstIdx++;
        if (firstIdx >= qs.length) {
          await must(sb.rpc('finish_quiz_attempt', { p_attempt_id: data.attempt.id }));
          await loadList();
          var doneRow = state.quizzes.find(function (x) { return x.quiz_id === quizRow.quiz_id; });
          if (doneRow) return openResults(doneRow);
          state.view = 'list';
          render();
          return;
        }
      }

      var serverNow = data.attempt.server_now ? new Date(data.attempt.server_now).getTime() : Date.now();
      state.runner = {
        quiz: data.quiz,
        attempt: data.attempt,
        questions: qs,
        idx: firstIdx,
        selected: null,
        confidence: 'unsure',
        struck: {},
        qStartedAt: Date.now(),
        qTimeLeft: data.quiz.time_per_question_sec || null,
        clockOffsetMs: Date.now() - serverNow,
        hideTimer: false,
        reconnecting: false,
        submitting: false,
        locked: false,
        tearingDown: false,
        wasFullscreen: !!document.fullscreenElement,
        queue: queued,
        liveAnswered: answeredMap,
        liveFeedback: null,
        liveFeedbackLoading: false,
        liveTimedOut: false,
        liveChannel: null,
        livePollId: null,
        tickId: null,
        retryTimer: null,
        blurTimer: null,
        boundCleanup: null
      };

      state.view = 'runner';
      render();
      attachRunnerGuards();
      if (isLive) attachLiveStudentChannel();
      flushQueue();
    });
  }

  // ---------------------------------------------------------------- anti-cheat & runner loop

  async function syncLiveStudentState(patch) {
    var r = state.runner;
    if (!r || r.tearingDown) return;
    if (!patch) {
      var res = await sb.from('quizzes').select('status, live_stage, live_question_index, live_question_started_at').eq('id', r.quiz.id).maybeSingle();
      if (res.error || !res.data || !state.runner) return;
      patch = res.data;
    }

    var prevStage = r.quiz.live_stage, prevIdx = Number(r.quiz.live_question_index || 0);
    if (patch.status) r.quiz.status = patch.status;
    if (patch.live_stage) r.quiz.live_stage = patch.live_stage;
    if (patch.live_question_index != null) r.quiz.live_question_index = Number(patch.live_question_index);
    if (patch.live_question_started_at !== undefined) r.quiz.live_question_started_at = patch.live_question_started_at;

    var curStage = r.quiz.live_stage, curIdx = Number(r.quiz.live_question_index || 0);
    if (curStage === 'ended' || r.quiz.status === 'closed') {
      await finishAttemptNow();
      return;
    }

    if (curIdx !== prevIdx || (curStage === 'question' && prevStage !== 'question')) {
      r.idx = Math.min(Math.max(0, curIdx), Math.max(0, r.questions.length - 1));
      r.selected = null;
      r.confidence = 'unsure';
      r.struck = {};
      r.liveFeedback = null;
      r.liveTimedOut = false;
      var qStartMs = r.quiz.live_question_started_at ? (new Date(r.quiz.live_question_started_at).getTime() + r.clockOffsetMs) : Date.now();
      r.qStartedAt = isNaN(qStartMs) ? Date.now() : Math.min(Date.now(), qStartMs);
      r.qTimeLeft = r.quiz.time_per_question_sec || null;
      render();
      return;
    }

    if (curStage === 'reveal' && (!r.liveFeedback && !r.liveFeedbackLoading)) {
      var q = r.questions[r.idx];
      r.liveFeedbackLoading = true;
      render();
      var fb = await sb.rpc('get_live_question_feedback', { p_attempt_id: r.attempt.id, p_question_id: q.id });
      if (state.runner && state.runner.attempt.id === r.attempt.id) {
        state.runner.liveFeedbackLoading = false;
        if (!fb.error && fb.data) state.runner.liveFeedback = fb.data;
        render();
      }
    }
  }

  function attachLiveStudentChannel() {
    var r = state.runner;
    if (!r) return;
    if (sb.channel) {
      r.liveChannel = sb.channel('quiz-live:' + r.quiz.id)
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'quizzes', filter: 'id=eq.' + r.quiz.id }, function (payload) {
          syncLiveStudentState(payload.new || null);
        })
        .on('broadcast', { event: 'sync' }, function (msg) {
          syncLiveStudentState((msg && msg.payload) || null);
        })
        .subscribe();
    }
    r.livePollId = setInterval(function () { syncLiveStudentState(null); }, 3000);
    if (r.quiz.live_stage === 'reveal') syncLiveStudentState(r.quiz);
  }

  async function reportViolation(reason) {
    var r = state.runner;
    if (!r || r.locked || r.tearingDown) return;
    r.locked = true;
    r.tearingDown = true;
    if (r.tickId) clearInterval(r.tickId);
    if (r.livePollId) clearInterval(r.livePollId);
    if (r.liveChannel && sb.removeChannel) sb.removeChannel(r.liveChannel);
    if (r.retryTimer) clearTimeout(r.retryTimer);
    if (r.blurTimer) clearTimeout(r.blurTimer);
    if (r.boundCleanup) r.boundCleanup();
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(function () {});
    }

    var attId = r.attempt.id, qid = r.quiz.id;
    state.runner = null;
    app.innerHTML = '<div class="qz-runner"><div class="qz-lock-box"><h2>Quiz stopped — rule violation detected</h2><p>Locking attempt…</p></div></div>';

    // supabase-js returns network failures as { error } rather than throwing,
    // so check both, and keep trying until the lock is recorded.
    for (var tries = 0; tries < 5; tries++) {
      var vr = null;
      try { vr = await sb.rpc('report_quiz_violation', { p_attempt_id: attId, p_violation_type: reason }); } catch (e) { vr = { error: e }; }
      if (!vr.error) break;
      await new Promise(function (r) { setTimeout(r, 1500 * (tries + 1)); });
    }

    await loadList();
    state.selectedQuiz = state.quizzes.find(function (x) { return x.quiz_id === qid; }) || {
      quiz_id: qid, attempt_id: attId, attempt_status: 'locked_violation', violation_type: reason, title: r.quiz.title
    };
    state.view = 'locked';
    render();
  }

  function attachRunnerGuards() {
    var r = state.runner;
    if (!r) return;

    function onKeyDown(e) {
      if (!state.runner || state.runner.tearingDown) return;
      var k = e.key;
      var mod = e.ctrlKey || e.metaKey;
      // Block copy/inspect shortcuts when strict mode is enabled.
      if (r.quiz.strict_mode && (
        k === 'F12' || k === 'PrintScreen' ||
        (mod && /^[cvxuspa]$/i.test(k)) ||
        (mod && e.shiftKey && /^[ijc]$/i.test(k))
      )) {
        e.preventDefault();
        reportViolation('copy_attempt');
        return;
      }

      // Keyboard-first answering controls (when not typing in a text field)
      if (['INPUT', 'TEXTAREA', 'SELECT'].indexOf((e.target && e.target.tagName) || '') >= 0) return;
      if (e.shiftKey && /^[1-4]$/.test(k)) {
        e.preventDefault();
        toggleStrike(Number(k) - 1);
        return;
      }
      if (!mod && !e.altKey && !e.shiftKey && /^[1-4]$/.test(k)) {
        e.preventDefault();
        selectOption(Number(k) - 1);
        return;
      }
      if (k === ' ' && e.target && e.target.closest && e.target.closest('.qz-choice')) {
        e.preventDefault();
        selectOption(Number(e.target.closest('.qz-choice').getAttribute('data-opt')));
        return;
      }
      if (!mod && k === 'Enter' && state.runner.selected !== null && !state.runner.submitting) {
        e.preventDefault();
        submitCurrentAnswer(false);
      }
    }

    function blockAndFlag(e) {
      if (!state.runner || !state.runner.quiz.strict_mode || state.runner.tearingDown) return;
      e.preventDefault();
      reportViolation('copy_attempt');
    }

    function onVisibility() {
      if (!state.runner || !state.runner.quiz.strict_mode || state.runner.tearingDown) return;
      if (document.hidden) reportViolation('tab_switch');
    }

    function onBlur() {
      var cur = state.runner;
      if (!cur || !cur.quiz.strict_mode || cur.tearingDown) return;
      clearTimeout(cur.blurTimer);
      cur.blurTimer = setTimeout(function () {
        if (!state.runner || state.runner.tearingDown) return;
        if (document.hidden) return reportViolation('tab_switch');
        if (!document.hasFocus()) reportViolation('window_blur');
      }, 150);
    }

    function onFullscreen() {
      var cur = state.runner;
      if (!cur || !cur.quiz.strict_mode || cur.tearingDown) return;
      if (cur.wasFullscreen && !document.fullscreenElement) {
        reportViolation('fullscreen_exit');
      }
    }

    function onOnline() {
      if (state.runner) flushQueue();
    }

    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('copy', blockAndFlag, true);
    document.addEventListener('cut', blockAndFlag, true);
    document.addEventListener('paste', blockAndFlag, true);
    document.addEventListener('contextmenu', blockAndFlag, true);
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('fullscreenchange', onFullscreen);
    window.addEventListener('blur', onBlur);
    window.addEventListener('online', onOnline);

    r.boundCleanup = function () {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('copy', blockAndFlag, true);
      document.removeEventListener('cut', blockAndFlag, true);
      document.removeEventListener('paste', blockAndFlag, true);
      document.removeEventListener('contextmenu', blockAndFlag, true);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('fullscreenchange', onFullscreen);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('online', onOnline);
    };

    r.tickId = setInterval(tickRunnerTimers, 500);
  }

  function totalRemainingSec(r) {
    if (!r || !r.quiz.total_time_sec) return null;
    var serverNow = Date.now() - r.clockOffsetMs;
    var endMs = new Date(r.attempt.started_at).getTime() + r.quiz.total_time_sec * 1000;
    return Math.max(0, Math.ceil((endMs - serverNow) / 1000));
  }

  function tickRunnerTimers() {
    var r = state.runner;
    if (!r || r.tearingDown || r.reconnecting) return;

    if (r.quiz.delivery_mode === 'live') {
      if (r.quiz.live_stage !== 'question' || r.liveAnswered[r.questions[r.idx].id] || r.liveTimedOut) return;
      if (r.quiz.time_per_question_sec) {
        var liveElapsed = Math.floor((Date.now() - r.qStartedAt) / 1000);
        r.qTimeLeft = Math.max(0, r.quiz.time_per_question_sec - liveElapsed);
        if (r.qTimeLeft <= 0 && !r.submitting) {
          if (r.selected !== null) submitCurrentAnswer(true);
          else { r.liveTimedOut = true; render(); }
          return;
        }
        updateTimerDOM();
      }
      return;
    }

    var totLeft = totalRemainingSec(r);
    if (totLeft !== null && totLeft <= 0) {
      finishAttemptNow();
      return;
    }

    if (r.quiz.time_per_question_sec) {
      var elapsed = Math.floor((Date.now() - r.qStartedAt) / 1000);
      r.qTimeLeft = Math.max(0, r.quiz.time_per_question_sec - elapsed);
      if (r.qTimeLeft <= 0 && !r.submitting) {
        if (r.selected !== null) submitCurrentAnswer(true);
        else advanceOrFinish();
        return;
      }
    }

    updateTimerDOM();
  }

  function updateTimerDOM() {
    var r = state.runner;
    if (!r) return;
    var bar = N.$('qzTimerWrap'), fill = N.$('qzTimerFill'), txt = N.$('qzTimerText');
    if (!txt) return;

    var sec = r.qTimeLeft !== null ? r.qTimeLeft : totalRemainingSec(r);
    var maxSec = r.qTimeLeft !== null ? r.quiz.time_per_question_sec : r.quiz.total_time_sec;
    if (sec === null || !maxSec) return;

    var forceShow = sec <= 10;
    if (r.hideTimer && !forceShow) {
      txt.textContent = 'Timer hidden (shows at 10s)';
      if (bar) bar.hidden = true;
      return;
    }
    if (bar) bar.hidden = false;
    txt.textContent = sec + 's remaining';
    if (fill) {
      fill.style.width = Math.max(0, Math.min(100, (100 * sec) / maxSec)) + '%';
      fill.classList.toggle('urgent', sec <= 10);
    }
  }

  // ---------------------------------------------------------------- resilient submission

  async function flushQueue() {
    var r = state.runner;
    if (!r || !r.queue.length) return;
    r.reconnecting = true;
    updateReconnectBanner();

    var delay = 1000;
    while (state.runner && state.runner.queue.length) {
      var item = state.runner.queue[0];
      try {
        var res = await sb.rpc('submit_quiz_answer', item);
        if (res.error) {
          if (isNetworkErr(res.error)) throw new Error(res.error.message);
          // Non-network server rejection (e.g. attempt locked/closed) -> drop & surface
          state.runner.queue.shift();
          saveQueue(state.runner.attempt.id, state.runner.queue);
          N.toast(res.error.message);
          if (/locked/i.test(res.error.message)) {
            await loadList();
            cleanupRunner();
            state.view = 'list';
            render();
            return;
          }
          continue;
        }
        state.runner.queue.shift();
        saveQueue(state.runner.attempt.id, state.runner.queue);
      } catch (err) {
        if (!state.runner) return;
        await new Promise(function (ok) { state.runner.retryTimer = setTimeout(ok, delay); });
        delay = Math.min(10000, delay * 2);
      }
    }

    if (state.runner) {
      state.runner.reconnecting = false;
      updateReconnectBanner();
      if (state.runner.pendingFinish) finishAttemptNow();
    }
  }

  function updateReconnectBanner() {
    var b = N.$('qzNetBanner');
    if (!b || !state.runner) return;
    b.hidden = !(state.runner.reconnecting || state.runner.queue.length);
  }

  async function submitCurrentAnswer(fromTimeout) {
    var r = state.runner;
    if (!r || r.submitting || r.selected === null) return;
    r.submitting = true;

    var q = r.questions[r.idx];
    var payload = {
      p_attempt_id: r.attempt.id,
      p_question_id: q.id,
      p_displayed_index: r.selected,
      p_confidence_level: r.confidence || 'unsure',
      p_time_ms: Math.max(0, Date.now() - r.qStartedAt)
    };

    var btn = N.$('qzNextBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }

    try {
      var res = await sb.rpc('submit_quiz_answer', payload);
      if (res.error) {
        if (isNetworkErr(res.error)) {
          r.queue.push(payload);
          saveQueue(r.attempt.id, r.queue);
          r.reconnecting = true;
          flushQueue();
          advanceOrFinish();
          return;
        }
        if (btn) { btn.disabled = false; btn.textContent = r.idx >= r.questions.length - 1 ? 'Submit quiz' : 'Next question'; }
        r.submitting = false;
        N.toast(res.error.message);
        if (/locked/i.test(res.error.message)) {
          await loadList();
          cleanupRunner();
          state.view = 'list';
          render();
        }
        return;
      }
      advanceOrFinish();
    } catch (err) {
      if (isNetworkErr(err)) {
        r.queue.push(payload);
        saveQueue(r.attempt.id, r.queue);
        r.reconnecting = true;
        flushQueue();
        advanceOrFinish();
        return;
      }
      r.submitting = false;
      if (!fromTimeout) N.toast((err && err.message) || 'Could not save answer');
    }
  }

  function advanceOrFinish() {
    var r = state.runner;
    if (!r) return;
    r.submitting = false;
    if (r.quiz.delivery_mode === 'live') {
      r.liveAnswered[r.questions[r.idx].id] = true;
      render();
      return;
    }
    if (r.idx + 1 < r.questions.length) {
      r.idx += 1;
      r.selected = null;
      r.confidence = 'unsure';
      r.struck = {};
      r.qStartedAt = Date.now();
      r.qTimeLeft = r.quiz.time_per_question_sec || null;
      render();
    } else {
      finishAttemptNow();
    }
  }

  async function finishAttemptNow() {
    var r = state.runner;
    if (!r) return;
    if (r.queue.length) {
      r.pendingFinish = true;
      r.reconnecting = true;
      render();
      flushQueue();
      return;
    }

    r.tearingDown = true;
    var attId = r.attempt.id, qid = r.quiz.id;
    app.innerHTML = '<p class="loading">Submitting and grading your quiz…</p>';

    try {
      await must(sb.rpc('finish_quiz_attempt', { p_attempt_id: attId }));
      cleanupRunner();
      await loadList();
      var row = state.quizzes.find(function (x) { return x.quiz_id === qid; });
      if (row) return openResults(row);
      state.view = 'list';
      render();
    } catch (err) {
      r.tearingDown = false;
      if (isNetworkErr(err)) {
        r.reconnecting = true;
        r.pendingFinish = true;
        render();
        setTimeout(finishAttemptNow, 2500);
        return;
      }
      N.toast(err.message);
      cleanupRunner();
      await loadList();
      state.view = 'list';
      render();
    }
  }

  function selectOption(idx) {
    var r = state.runner;
    if (!r || r.submitting) return;
    r.selected = idx;
    Array.prototype.forEach.call(app.querySelectorAll('.qz-choice'), function (el, i) {
      el.classList.toggle('selected', i === idx);
    });
    var btn = N.$('qzNextBtn');
    if (btn) btn.disabled = false;
  }

  function toggleStrike(idx) {
    var r = state.runner;
    if (!r) return;
    r.struck[idx] = !r.struck[idx];
    var el = app.querySelector('.qz-choice[data-opt="' + idx + '"]');
    if (el) el.classList.toggle('struck', !!r.struck[idx]);
  }

  // ---------------------------------------------------------------- renderers

  function renderList() {
    var live = state.quizzes.filter(function (q) { return q.status === 'live'; });
    var past = state.quizzes.filter(function (q) { return q.status !== 'live'; });

    function cardRow(q) {
      var action = '';
      var pill = '';
      if (q.attempt_status === 'submitted') {
        pill = '<span class="pill ok">Submitted · ' + Number(q.score) + '/' + Number(q.max_score) + '</span>';
        action = '<button type="button" class="btn sm primary" data-res="' + esc(q.quiz_id) + '">Scorecard &amp; Weak Spots</button>';
      } else if (q.attempt_status === 'locked_violation') {
        if (q.retry_status === 'approved') {
          pill = '<span class="pill ok">Retry approved</span>';
          action = q.status === 'live'
            ? '<button type="button" class="btn sm primary" data-flight="' + esc(q.quiz_id) + '">Start retry (Attempt ' + (Number(q.attempt_no) + 1) + ')</button>'
            : '<span class="dim">Quiz closed</span>';
        } else if (q.retry_status === 'pending') {
          pill = '<span class="pill watch">Retry pending</span>';
          action = '<button type="button" class="btn sm" data-locked="' + esc(q.quiz_id) + '">View request</button>';
        } else if (q.retry_status === 'rejected') {
          pill = '<span class="pill risk">Retry declined</span>';
          action = '<button type="button" class="btn sm" data-locked="' + esc(q.quiz_id) + '">Details</button>';
        } else {
          pill = '<span class="pill risk">Locked (' + esc(q.violation_type || 'violation') + ')</span>';
          action = '<button type="button" class="btn sm danger" data-locked="' + esc(q.quiz_id) + '">Apply for retry</button>';
        }
      } else if (q.attempt_status === 'in_progress') {
        pill = '<span class="pill watch">In progress (' + q.answered_count + ' answered)</span>';
        action = q.status === 'live'
          ? '<button type="button" class="btn sm primary" data-flight="' + esc(q.quiz_id) + '">Resume quiz</button>'
          : '<span class="dim">Quiz closed</span>';
      } else {
        pill = q.status === 'live' ? '<span class="pill qz-pill-live">Live</span>' : '<span class="pill qz-pill-closed">Closed</span>';
        action = q.status === 'live'
          ? '<button type="button" class="btn sm primary" data-flight="' + esc(q.quiz_id) + '">Attend quiz</button>'
          : '<span class="dim">Not attended</span>';
      }

      var meta = [
        q.topic || 'General',
        q.question_count + ' Qs',
        q.time_per_question_sec ? q.time_per_question_sec + 's/Q' : (q.total_time_sec ? Math.round(q.total_time_sec / 60) + ' min total' : 'Untimed'),
        q.strict_mode ? 'Strict lockdown' : 'Standard',
        q.created_by_name ? 'by ' + q.created_by_name : null
      ].filter(Boolean).join(' · ');

      return '<li><div class="list-row">' +
        '<div><div class="title-line">' + esc(q.title) + ' ' + pill + '</div>' +
          '<div class="meta-line">' + esc(meta) + '</div></div>' +
        '<div class="row">' + action + '</div>' +
      '</div></li>';
    }

    return '<section class="card"><div class="card-head"><h2>Live quizzes</h2><span class="aside">Available to attend now</span></div>' +
      (live.length ? '<ul class="list">' + live.map(cardRow).join('') + '</ul>' : '<p class="empty">No live quizzes right now.</p>') +
    '</section>' +
    '<section class="card"><div class="card-head"><h2>Past &amp; closed quizzes</h2></div>' +
      (past.length ? '<ul class="list">' + past.map(cardRow).join('') + '</ul>' : '<p class="empty">No past quizzes yet.</p>') +
    '</section>';
  }

  function renderFlight() {
    var q = state.selectedQuiz;
    return '<div class="qz-runner"><section class="card">' +
      '<div class="card-head"><div><h2>Pre-Quiz Flight Check</h2><span class="aside">' + esc(q.title) + '</span></div>' +
        '<button type="button" class="btn sm" id="backListBtn">Cancel</button></div>' +
      '<p>Before starting, confirm your device is ready. Once you begin:</p>' +
      '<ul class="list">' +
        '<li><b>Close other tabs &amp; apps:</b> Switching tabs or clicking outside this window immediately fails and locks the quiz.</li>' +
        '<li><b>Silence notifications:</b> Mute pop-up desktop alerts or calls that could steal window focus.</li>' +
        '<li><b>No copying or inspecting:</b> Copy, paste, right-click, and developer shortcuts are blocked and trigger an instant lock.</li>' +
        '<li><b>Network safe:</b> Brief campus Wi-Fi drops will pause and auto-retry without failing you.</li>' +
      '</ul>' +
      '<div class="meta-line" style="margin-top:12px">' + q.question_count + ' questions · ' +
        (q.time_per_question_sec ? q.time_per_question_sec + 's per question' : q.total_time_sec ? Math.round(q.total_time_sec / 60) + ' min total' : 'No time limit') +
        (q.strict_mode ? ' · Fullscreen required' : '') + '</div>' +
      '<div class="row" style="margin-top:18px">' +
        '<button type="button" class="btn primary" id="startFlightBtn">' + (q.strict_mode ? 'Enter Fullscreen &amp; Start Quiz' : 'Start Quiz') + '</button>' +
      '</div><p class="msg" id="flightMsg" role="status"></p>' +
    '</section></div>';
  }

  function renderLocked() {
    var q = state.selectedQuiz;
    var reasonTxt = VIOLATION_LABEL[q.violation_type] || q.violation_type || 'Anti-cheat rule violation';

    var body = '';
    if (q.retry_status === 'pending') {
      body = '<div class="banner">Your retry request has been sent to your teacher and is waiting for approval.</div>' +
        '<button type="button" class="btn sm" id="refreshLockedBtn">Check approval status</button>';
    } else if (q.retry_status === 'rejected') {
      body = '<p class="msg err">Your retry request was declined.' + (q.retry_note ? ' Teacher note: ' + esc(q.retry_note) : '') + '</p>';
    } else if (q.retry_status === 'approved') {
      body = '<div class="banner" style="background:var(--ok-soft)">Retry approved! You can start Attempt #' + (Number(q.attempt_no) + 1) + ' now.</div>' +
        '<button type="button" class="btn primary" data-flight="' + esc(q.quiz_id) + '">Go to Flight Check</button>';
    } else {
      body = '<form id="retryForm" novalidate>' +
        '<label class="field">Ask your teacher for permission to retry' +
          '<textarea id="retryReason" rows="3" maxlength="1000" placeholder="Explain briefly why the quiz stopped (e.g. accidental notification popup)…" required></textarea>' +
        '</label>' +
        '<div class="row" style="margin-top:12px"><button type="submit" class="btn primary" id="retrySubBtn">Submit retry request</button></div>' +
        '<p class="msg" id="retryReqMsg" role="status"></p></form>';
    }

    return '<div class="qz-runner"><div class="qz-lock-box">' +
      '<div class="card-head" style="margin:0"><h2>Quiz stopped &amp; locked</h2>' +
        '<button type="button" class="btn sm" id="backListBtn">Back to quizzes</button></div>' +
      '<p><b>' + esc(q.title) + '</b> was terminated because: <b>' + esc(reasonTxt) + '</b>.</p>' +
      '<p class="dim">You cannot restart or continue until your teacher approves a retry request.</p>' +
      body +
    '</div></div>';
  }

  function renderRunner() {
    var r = state.runner, q = r.questions[r.idx];
    var isLive = r.quiz.delivery_mode === 'live';
    var netBanner = '<div class="banner" id="qzNetBanner"' + (r.reconnecting || r.queue.length ? '' : ' hidden') + '>' +
      '<b>Reconnecting…</b> Your answer is saved locally and will send automatically once Wi-Fi returns.' +
    '</div>';

    if (isLive && r.quiz.live_stage === 'lobby') {
      return '<div class="qz-runner' + (r.quiz.strict_mode ? ' qz-nocopy' : '') + '">' + netBanner +
        '<div class="qz-wait"><h2>Connected to Live Quiz</h2>' +
        '<p class="dim">' + esc(r.quiz.title) + ' — waiting for your teacher to start Question 1…</p>' +
        (r.quiz.strict_mode ? '<p class="dim" style="font-size:13px">Stay on this tab while the live session starts.</p>' : '') +
        '</div></div>';
    }

    if (isLive && r.quiz.live_stage === 'reveal') {
      var fb = r.liveFeedback;
      var fbHtml = !fb
        ? '<p class="loading">Revealing answer…</p>'
        : '<div class="banner ' + (fb.is_correct ? '' : 'risk') + '" style="' + (fb.is_correct ? 'background:var(--ok-soft)' : '') + '">' +
            '<b>' + (fb.selected_index == null ? 'No answer recorded. ' : fb.is_correct ? 'Correct! ' : 'Incorrect. ') + '</b>' +
            'Correct option: <b>' + LETTERS[fb.correct_index] + '. ' + esc((fb.options || [])[fb.correct_index] || '') + '</b>' +
          '</div>' +
          (fb.selected_index != null && !fb.is_correct && fb.distractor_explanations && fb.distractor_explanations[fb.selected_index]
            ? '<p><b>Why ' + LETTERS[fb.selected_index] + ' is a trap:</b> ' + esc(fb.distractor_explanations[fb.selected_index]) + '</p>' : '') +
          (fb.explanation ? '<p class="dim">' + esc(fb.explanation) + '</p>' : '') +
          '<div class="row" style="margin-top:16px">' +
            '<button type="button" class="btn sm qz-pulse-btn" id="livePulseBtn" aria-pressed="' + (!!fb.pulsed) + '"' + (fb.pulsed ? ' disabled' : '') + '>' +
              (fb.pulsed ? 'Explanation requested anonymously ✓' : 'Need explanation (Silent "I\'m Lost" Pulse)') +
            '</button>' +
          '</div>';
      return '<div class="qz-runner' + (r.quiz.strict_mode ? ' qz-nocopy' : '') + '">' + netBanner +
        '<section class="card"><div class="card-head"><div><span class="eyebrow">Question ' + (r.idx + 1) + ' of ' + r.questions.length + ' · Answer Revealed</span>' +
          '<h2>' + esc(q.prompt) + '</h2></div></div>' + fbHtml +
          '<p class="meta-line" style="margin-top:14px">Waiting for your teacher to move to the next question…</p>' +
        '</section></div>';
    }

    if (isLive && (r.liveAnswered[q.id] || r.liveTimedOut)) {
      return '<div class="qz-runner' + (r.quiz.strict_mode ? ' qz-nocopy' : '') + '">' + netBanner +
        '<div class="qz-wait"><h2>' + (r.liveAnswered[q.id] ? 'Answer locked in!' : 'Time is up for this question') + '</h2>' +
        '<p class="dim">Waiting for your teacher to reveal the answer for Question ' + (r.idx + 1) + '…</p></div></div>';
    }

    var hasTimer = !!(r.quiz.time_per_question_sec || (!isLive && r.quiz.total_time_sec));
    var isLast = !isLive && r.idx >= r.questions.length - 1;

    return '<div class="qz-runner' + (r.quiz.strict_mode ? ' qz-nocopy' : '') + '">' + netBanner +
      '<section class="card">' +
        '<div class="card-head" style="margin-bottom:10px">' +
          '<div><span class="eyebrow">Question ' + (r.idx + 1) + ' of ' + r.questions.length + ' · ' + esc(q.topic_tag) + '</span>' +
            '<div class="meta-line" id="qzTimerText">' + (hasTimer ? 'Calculating…' : 'Untimed') + '</div></div>' +
          (hasTimer ? '<button type="button" class="btn sm" id="toggleTimerBtn">' + (r.hideTimer ? 'Show timer' : 'Hide timer') + '</button>' : '') +
        '</div>' +
        (hasTimer ? '<div class="qz-timer-bar" id="qzTimerWrap"' + (r.hideTimer ? ' hidden' : '') + '><div class="qz-timer-fill" id="qzTimerFill" style="width:100%"></div></div>' : '') +
        '<h2 style="margin:18px 0 16px;font-family:var(--head);font-size:20px;line-height:1.35">' + esc(q.prompt) + '</h2>' +
        '<div class="qz-choice-list" role="radiogroup" aria-label="Answer options">' +
          q.options.map(function (opt, i) {
            var sel = r.selected === i, strk = !!r.struck[i];
            return '<div class="qz-choice' + (sel ? ' selected' : '') + (strk ? ' struck' : '') + '" data-opt="' + i + '" tabindex="0" role="radio" aria-checked="' + sel + '">' +
              '<span class="qz-opt-letter">' + LETTERS[i] + '</span>' +
              '<span class="qz-choice-text">' + esc(opt) + '</span>' +
              '<button type="button" class="qz-strike-btn" data-strike="' + i + '" title="Strike out option (Shift+' + (i + 1) + ')" aria-label="Strike out option ' + LETTERS[i] + '">S̶</button>' +
            '</div>';
          }).join('') +
        '</div>' +
        '<div style="margin-top:18px">' +
          '<span class="eyebrow" style="display:block;margin-bottom:8px">How sure are you?</span>' +
          '<div class="qz-conf" role="group" aria-label="Confidence level">' +
            [['guessing', 'Guessing'], ['unsure', 'Unsure'], ['sure', '100% Sure']].map(function (c) {
              return '<button type="button" data-conf="' + c[0] + '" aria-pressed="' + (r.confidence === c[0]) + '">' + c[1] + '</button>';
            }).join('') +
          '</div>' +
        '</div>' +
        '<div class="row" style="margin-top:20px;justify-content:space-between">' +
          '<span class="dim" style="font-size:12.5px">Keys: 1–4 select · Shift+1–4 strike · Enter submit</span>' +
          '<button type="button" class="btn primary" id="qzNextBtn"' + (r.selected === null ? ' disabled' : '') + '>' + (isLast ? 'Submit quiz' : 'Next question') + '</button>' +
        '</div>' +
      '</section>' +
    '</div>';
  }

  function renderResults() {
    var d = state.results, q = d.quiz, rev = d.review, att = rev.attempt;
    var totalQ = rev.items.length || d.weakAreas.reduce(function (s, w) { return s + Number(w.total_questions || 0); }, 0);
    var accPct = totalQ > 0
      ? Math.round((1000 * att.correct_count) / totalQ) / 10
      : (Number(att.max_score) > 0 ? Math.round((1000 * Number(att.score)) / Number(att.max_score)) / 10 : 0);

    var sum = d.weakAreas.reduce(function (acc, w) {
      acc.blind += Number(w.dangerous_blind_spots || 0);
      acc.lucky += Number(w.lucky_guesses || 0);
      acc.master += Number(w.mastered || 0);
      acc.review += Number(w.needs_review || 0);
      return acc;
    }, { blind: 0, lucky: 0, master: 0, review: 0 });

    var myRank = d.leaderboard ? d.leaderboard.find(function (x) { return x.is_me; }) : null;

    var stats = '<section class="stats">' +
      '<div class="stat"><div class="eyebrow">Score</div><div class="stat-value">' + Number(att.score) + '<small> / ' + Number(att.max_score) + '</small></div><div class="stat-note">' + att.correct_count + ' correct</div></div>' +
      '<div class="stat' + (accPct < 40 ? ' is-risk' : '') + '"><div class="eyebrow">Accuracy</div><div class="stat-value">' + accPct + '<small>%</small></div><div class="stat-note">' + esc(q.title) + '</div></div>' +
      '<div class="stat' + (sum.blind > 0 ? ' is-risk' : '') + '"><div class="eyebrow">Dangerous Blind Spots</div><div class="stat-value">' + sum.blind + '</div><div class="stat-note">100% sure, wrong answer</div></div>' +
      '<div class="stat"><div class="eyebrow">Leaderboard rank</div><div class="stat-value">' + (myRank ? '#' + myRank.rank : '—') + '</div><div class="stat-note">' + (d.leaderboard ? 'of ' + d.leaderboard.length + ' students' : 'Hidden by teacher') + '</div></div>' +
    '</section>';

    var matrixCard = '<section class="card"><div class="card-head"><div><h2>Confidence Misconception Matrix</h2><span class="aside">Fix dangerous blind spots first</span></div>' +
      '<div class="row"><button type="button" class="btn sm" id="backListBtn">All quizzes</button>' +
      '<button type="button" class="btn sm primary" id="weakDrillBtn"' + (state.drillLoading ? ' disabled' : '') + '>' +
        (state.drillLoading ? 'Generating drill…' : 'Fix My Weak Spots (3–5 Practice Qs)') + '</button></div></div>' +
      '<div class="qz-matrix">' +
        '<div class="qz-quad blind"><span class="eyebrow">Dangerous Blind Spots</span><div class="n">' + sum.blind + '</div><div class="meta-line">100% Sure + Wrong</div></div>' +
        '<div class="qz-quad lucky"><span class="eyebrow">Lucky Guesses</span><div class="n">' + sum.lucky + '</div><div class="meta-line">Guessing + Right</div></div>' +
        '<div class="qz-quad master"><span class="eyebrow">Mastered</span><div class="n">' + sum.master + '</div><div class="meta-line">100% Sure + Right</div></div>' +
        '<div class="qz-quad"><span class="eyebrow">Needs Review</span><div class="n">' + sum.review + '</div><div class="meta-line">Unsure / Wrong guess</div></div>' +
      '</div>' +
      (d.weakAreas.length
        ? '<div class="table-wrap" style="margin-top:16px"><table class="data compact"><thead><tr><th>Topic</th><th>Correct</th><th>Accuracy</th><th>Blind spots</th><th>Needs review</th></tr></thead><tbody>' +
          d.weakAreas.map(function (w) {
            return '<tr class="' + (Number(w.accuracy_pct) < 60 || w.dangerous_blind_spots > 0 ? 'risk' : '') + '">' +
              '<td class="subj">' + esc(w.topic_tag) + '</td><td class="n">' + w.correct_count + '/' + w.total_questions + '</td>' +
              '<td class="n">' + w.accuracy_pct + '%</td><td class="n">' + w.dangerous_blind_spots + '</td><td class="n">' + w.needs_review + '</td></tr>';
          }).join('') + '</tbody></table></div>'
        : '') +
      '<p class="msg" id="drillMsg" role="status"></p></section>';

    var drillCard = '';
    if (state.drill) {
      drillCard = '<section class="card qz-debrief" id="drillBox"><div class="card-head"><div><h2>Fix My Weak Spots — Practice Micro-Drill</h2>' +
        '<span class="aside">Targeted at: ' + esc(state.drill.weak_topics.map(function (t) { return t.topic_tag; }).join(', ')) + ' (ungraded practice)</span></div></div>' +
        state.drill.questions.map(function (dq, i) {
          var pick = state.drill.picks[i];
          var answered = pick !== undefined;
          return '<div class="qz-qcard"><div class="qz-qhead"><span class="qz-qnum">Practice ' + (i + 1) + ' · ' + esc(dq.topic_tag) + '</span></div>' +
            '<div class="title-line">' + esc(dq.prompt) + '</div>' +
            '<div class="qz-choice-list">' +
              dq.options.map(function (opt, oi) {
                var cls = 'qz-choice';
                if (answered && oi === dq.correct_index) cls += ' selected';
                return '<button type="button" class="' + cls + '" data-dpick="' + i + ':' + oi + '">' +
                  '<span class="qz-opt-letter">' + LETTERS[oi] + '</span>' +
                  '<span class="qz-choice-text">' + esc(opt) + (answered && oi === dq.correct_index ? ' ✓' : '') + (answered && pick === oi && oi !== dq.correct_index ? ' ✗' : '') + '</span>' +
                '</button>';
              }).join('') +
            '</div>' +
            (answered
              ? '<div class="banner ' + (pick === dq.correct_index ? '' : 'risk') + '" style="margin:4px 0 0' + (pick === dq.correct_index ? ';background:var(--ok-soft)' : '') + '">' +
                  '<b>' + (pick === dq.correct_index ? 'Correct! ' : 'Why ' + LETTERS[pick] + ' is a trap: ') + '</b>' +
                  esc((dq.distractor_explanations && dq.distractor_explanations[pick]) || dq.explanation) +
                  (pick !== dq.correct_index && dq.explanation ? '<div class="meta-line" style="margin-top:4px"><b>Concept:</b> ' + esc(dq.explanation) + '</div>' : '') +
                '</div>'
              : '') +
          '</div>';
        }).join('') +
      '</section>';
    }

    var reviewCard = !rev.released
      ? '<section class="card"><div class="card-head"><h2>Question review</h2></div><p class="empty">' + (rev.reason === 'quiz_open' ? 'The answers are shown once the quiz closes, so nobody can pass them on while others are still taking it.' : 'Your teacher has not released individual answer keys yet.') + '</p></section>'
      : '<section class="card"><div class="card-head"><h2>Question-by-question review</h2><span class="aside">Distractor-specific explanations</span></div>' +
          rev.items.map(function (it) {
            var qd = QUAD_LABEL[it.quadrant] || QUAD_LABEL.needs_review;
            var pickedTxt = it.selected_index != null ? LETTERS[it.selected_index] + ': ' + (it.options[it.selected_index] || '') : 'Not answered';
            var rightTxt = LETTERS[it.correct_index] + ': ' + (it.options[it.correct_index] || '');
            var whyMine = it.selected_index != null && it.distractor_explanations ? it.distractor_explanations[it.selected_index] : '';
            return '<div class="qz-qcard"><div class="qz-qhead"><span class="qz-qnum">Q' + it.position + ' · ' + esc(it.topic_tag) + '</span>' +
              '<div class="row"><span class="pill ' + qd[0] + '">' + qd[1] + '</span><span class="pill muted">' + esc(it.confidence_level || 'unanswered') + '</span></div></div>' +
              '<div class="title-line">' + esc(it.prompt) + '</div>' +
              '<div class="meta-line">Your choice: <b>' + esc(pickedTxt) + '</b> · Correct answer: <b style="color:var(--ok)">' + esc(rightTxt) + '</b></div>' +
              (!it.is_correct && whyMine ? '<div class="banner risk" style="margin:0"><b>Why ' + LETTERS[it.selected_index] + ' is a trap:</b> ' + esc(whyMine) + '</div>' : '') +
              (it.explanation ? '<p class="dim" style="margin:0">' + esc(it.explanation) + '</p>' : '') +
            '</div>';
          }).join('') +
        '</section>';

    var lbCard = !d.leaderboard ? ''
      : '<section class="card"><div class="card-head"><h2>Leaderboard</h2><span class="aside">' + d.leaderboard.length + ' students</span></div>' +
          (!d.leaderboard.length ? '<p class="empty">No entries yet.</p>'
            : '<div class="table-wrap"><table class="data compact"><thead><tr><th>Rank</th><th>USN</th><th>Name</th><th>Score</th><th>Accuracy</th><th>Time</th></tr></thead><tbody>' +
              d.leaderboard.map(function (r) {
                return '<tr class="' + (r.is_me ? 'now' : '') + '">' +
                  '<td class="n">#' + r.rank + '</td><td class="code">' + esc(r.usn || '—') + '</td>' +
                  '<td class="subj">' + esc(r.full_name) + (r.is_me ? ' <span class="pill ok">You</span>' : '') + '</td>' +
                  '<td class="n">' + Number(r.score) + '/' + Number(r.max_score) + '</td>' +
                  '<td class="n">' + Number(r.accuracy_pct) + '%</td><td class="n">' + r.duration_sec + 's</td></tr>';
              }).join('') + '</tbody></table></div>') +
        '</section>';

    return stats + matrixCard + drillCard + reviewCard + lbCard;
  }

  function render() {
    if (state.schemaMissing) {
      app.innerHTML = '<section class="card"><div class="card-head"><h2>Quizzes not activated yet</h2></div>' +
        '<p class="dim">Your department has not enabled live quiz tables on this database yet. Check back once your teacher or admin finishes setup.</p></section>';
      return;
    }
    if (state.view === 'flight') app.innerHTML = renderFlight();
    else if (state.view === 'locked') app.innerHTML = renderLocked();
    else if (state.view === 'runner' && state.runner) { app.innerHTML = renderRunner(); updateTimerDOM(); }
    else if (state.view === 'results' && state.results) app.innerHTML = renderResults();
    else app.innerHTML = renderList();
  }

  // ---------------------------------------------------------------- events

  app.addEventListener('click', async function (e) {
    var b;
    if ((b = e.target.closest('[data-flight]'))) {
      var qid = b.getAttribute('data-flight');
      state.selectedQuiz = state.quizzes.find(function (x) { return x.quiz_id === qid; });
      if (state.selectedQuiz) { state.view = 'flight'; render(); }
      return;
    }
    if ((b = e.target.closest('[data-locked]'))) {
      var lqid = b.getAttribute('data-locked');
      state.selectedQuiz = state.quizzes.find(function (x) { return x.quiz_id === lqid; });
      if (state.selectedQuiz) { state.view = 'locked'; render(); }
      return;
    }
    if ((b = e.target.closest('[data-res]'))) {
      var rqid = b.getAttribute('data-res');
      var row = state.quizzes.find(function (x) { return x.quiz_id === rqid; });
      if (row) await openResults(row);
      return;
    }
    if (e.target.closest('#backListBtn')) {
      cleanupRunner();
      state.view = 'list';
      await loadList();
      render();
      return;
    }
    if (e.target.closest('#startFlightBtn') && state.selectedQuiz) {
      await beginQuizFromFlight(state.selectedQuiz, e.target.closest('#startFlightBtn'));
      return;
    }
    if (e.target.closest('#refreshLockedBtn') && state.selectedQuiz) {
      var qidKeep = state.selectedQuiz.quiz_id;
      await loadList();
      state.selectedQuiz = state.quizzes.find(function (x) { return x.quiz_id === qidKeep; }) || state.selectedQuiz;
      render();
      return;
    }
    if ((b = e.target.closest('[data-strike]'))) {
      e.stopPropagation();
      toggleStrike(Number(b.getAttribute('data-strike')));
      return;
    }
    if ((b = e.target.closest('[data-opt]'))) {
      selectOption(Number(b.getAttribute('data-opt')));
      return;
    }
    if ((b = e.target.closest('[data-conf]'))) {
      if (!state.runner) return;
      state.runner.confidence = b.getAttribute('data-conf');
      Array.prototype.forEach.call(app.querySelectorAll('[data-conf]'), function (btn) {
        btn.setAttribute('aria-pressed', btn === b ? 'true' : 'false');
      });
      return;
    }
    if (e.target.closest('#toggleTimerBtn') && state.runner) {
      state.runner.hideTimer = !state.runner.hideTimer;
      e.target.closest('#toggleTimerBtn').textContent = state.runner.hideTimer ? 'Show timer' : 'Hide timer';
      updateTimerDOM();
      return;
    }
    if (e.target.closest('#qzNextBtn') && state.runner) {
      await submitCurrentAnswer(false);
      return;
    }
    if (e.target.closest('#livePulseBtn') && state.runner) {
      var pBtn = e.target.closest('#livePulseBtn');
      var curQ = state.runner.questions[state.runner.idx];
      await N.busy(pBtn, 'Sending…', async function () {
        var res = await sb.rpc('send_quiz_live_pulse', { p_quiz_id: state.runner.quiz.id, p_question_id: curQ.id });
        if (res.error) return N.toast(res.error.message);
        if (state.runner && state.runner.liveFeedback) state.runner.liveFeedback.pulsed = true;
        render();
      });
      return;
    }
    if (e.target.closest('#weakDrillBtn') && state.results) {
      state.drillLoading = true;
      render();
      var res = await sb.functions.invoke('generate-weak-spot-drill', {
        body: { quiz_id: state.results.quiz.quiz_id, count: 4 }
      });
      state.drillLoading = false;
      if (res.error || (res.data && res.data.error)) {
        render();
        return N.say(N.$('drillMsg'), 'err', (res.data && res.data.error) || res.error.message);
      }
      state.drill = { weak_topics: res.data.weak_topics || [], questions: res.data.questions || [], picks: {} };
      render();
      var box = N.$('drillBox');
      if (box) box.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    if ((b = e.target.closest('[data-dpick]')) && state.drill) {
      var dp = b.getAttribute('data-dpick').split(':');
      state.drill.picks[Number(dp[0])] = Number(dp[1]);
      render();
    }
  });

  app.addEventListener('submit', async function (e) {
    if (e.target.id !== 'retryForm' || !state.selectedQuiz) return;
    e.preventDefault();
    var reason = N.$('retryReason').value.trim(), msg = N.$('retryReqMsg');
    if (reason.length < 3) return N.say(msg, 'err', 'Write a short explanation for your teacher.');

    await N.busy(N.$('retrySubBtn'), 'Sending…', async function () {
      var r = await sb.from('quiz_retry_requests').insert({
        quiz_id: state.selectedQuiz.quiz_id,
        attempt_id: state.selectedQuiz.attempt_id,
        reason: reason
      });
      if (r.error) return N.say(msg, 'err', r.error.message);
      N.toast('Retry request sent to your teacher');
      var qidKeep = state.selectedQuiz.quiz_id;
      await loadList();
      state.selectedQuiz = state.quizzes.find(function (x) { return x.quiz_id === qidKeep; }) || state.selectedQuiz;
      render();
    });
  });

  await loadList();
  var preQuiz = !state.schemaMissing && N.param('quiz');
  if (preQuiz) {
    var found = state.quizzes.find(function (x) { return x.quiz_id === preQuiz; });
    if (found && found.attempt_status === 'submitted') return openResults(found);
    if (found && found.attempt_status === 'locked_violation') { state.selectedQuiz = found; state.view = 'locked'; }
    else if (found && found.status === 'live') { state.selectedQuiz = found; state.view = 'flight'; }
  }
  render();
})();
