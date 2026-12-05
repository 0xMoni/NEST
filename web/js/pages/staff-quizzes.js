/* Staff Quizzes (faculty, office admin, HOD):
   - Manual, AI Topic, Notes/PDF/PPTX quiz builder + Reuse & Remix
   - Retry permission queue for anti-cheat locked attempts
   - 60-Second Next-Class Debrief Card, Leaderboard, Question Analytics,
     Per-Student Weak-Area Drill-Down, and Excel export. */
(async function () {
  'use strict';
  var N = NEST, sb = N.sb, esc = N.esc, must = N.must;
  var me = await N.requireRole(['faculty', 'admin', 'hod']);
  // The HOD sees every quiz and its results, and changes nothing.
  var hod = me.role === 'hod';
  var term = await N.currentTerm();
  var app = N.shell(me, {
    active: 'quizzes',
    title: 'Quizzes',
    sub: 'Create manual or AI quizzes, manage retry requests, and inspect class weak areas.'
  });

  var LETTERS = ['A', 'B', 'C', 'D'];
  var VIOLATION_LABEL = {
    tab_switch: 'Switched tab',
    window_blur: 'Left window',
    copy_attempt: 'Copy / DevTools attempt',
    fullscreen_exit: 'Exited fullscreen'
  };

  var state = {
    tab: (hod && N.param('tab') === 'builder') ? 'list' : (N.param('tab') || 'list'),        // 'list' | 'builder' | 'retries' | 'detail' | 'live_host'
    retryFilter: 'pending',
    sections: [],
    assignments: [],
    quizzes: [],
    retries: [],
    builder: null,
    detail: null,
    drill: null,
    liveHost: null
  };

  // ---------------------------------------------------------------- helpers

  function emptyQuestion() {
    return {
      prompt: '',
      options: ['', '', '', ''],
      correct_index: 0,
      topic_tag: '',
      explanation: '',
      distractor_explanations: ['', '', '', ''],
      points: 100
    };
  }

  function newBuilderState() {
    return {
      id: null,
      source_mode: 'ai',
      title: '',
      topic: '',
      audience: state.assignments.length ? 'assign:' + state.assignments[0].id : 'secs',
      section_ids: [],
      delivery_mode: 'self_paced',
      scoring_mode: 'accuracy_plus_speed',
      time_per_question_sec: 30,
      total_time_sec: '',
      question_pool_serve_count: '',
      shuffle_questions: true,
      shuffle_options: true,
      strict_mode: true,
      show_leaderboard: true,
      release_answers: true,
      starts_at: '',
      ends_at: '',
      ai_difficulty: 'Medium',
      ai_count: 5,
      ai_notes: '',
      has_attempts: false,
      questions: []
    };
  }

  function mapQuizToBuilder(q, qs, asRemix) {
    // Older quizzes made for a section, a semester or the department open as ticked sections.
    var aud = q.assignment_id ? 'assign:' + q.assignment_id : 'secs';
    var secIds = q.target_scope === 'sections' ? (q.quiz_sections || []).map(function (x) { return x.section_id; })
      : q.section_id ? [q.section_id]
      : q.semester ? state.sections.filter(function (s) { return s.semester === q.semester; }).map(function (s) { return s.id; })
      : [];
    return {
      id: asRemix ? null : q.id,
      source_mode: asRemix ? 'ai' : (q.source_mode || 'manual'),
      title: asRemix ? (q.title + ' (Remix)') : q.title,
      topic: q.topic || '',
      audience: aud,
      section_ids: secIds,
      delivery_mode: q.delivery_mode || 'self_paced',
      scoring_mode: q.scoring_mode || 'accuracy_plus_speed',
      time_per_question_sec: q.time_per_question_sec || '',
      total_time_sec: q.total_time_sec || '',
      question_pool_serve_count: q.question_pool_serve_count || '',
      shuffle_questions: !!q.shuffle_questions,
      shuffle_options: !!q.shuffle_options,
      strict_mode: !!q.strict_mode,
      show_leaderboard: !!q.show_leaderboard,
      release_answers: !!q.release_answers,
      starts_at: toLocalInput(q.starts_at),
      ends_at: toLocalInput(q.ends_at),
      ai_difficulty: 'Medium',
      ai_count: (qs && qs.length) || 5,
      ai_notes: '',
      has_attempts: !asRemix && attemptCount(q) > 0,
      questions: (qs || []).map(function (x) {
        var opts = Array.isArray(x.options) ? x.options.slice(0, 4) : ['', '', '', ''];
        while (opts.length < 4) opts.push('');
        var dist = Array.isArray(x.distractor_explanations) ? x.distractor_explanations.slice(0, 4) : ['', '', '', ''];
        while (dist.length < 4) dist.push('');
        return {
          prompt: x.prompt || '',
          options: opts,
          correct_index: Number(x.correct_index) || 0,
          topic_tag: x.topic_tag || q.topic || 'General',
          explanation: x.explanation || '',
          distractor_explanations: dist,
          points: Number(x.points) || 100
        };
      })
    };
  }

  function toLocalInput(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d)) return '';
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function questionCount(q) {
    return q.quiz_questions && q.quiz_questions[0] ? Number(q.quiz_questions[0].count || 0) : 0;
  }
  function attemptCount(q) {
    return q.quiz_attempts && q.quiz_attempts[0] ? Number(q.quiz_attempts[0].count || 0) : 0;
  }

  function canManage(q) {
    if (!q || hod) return false;
    if (q.created_by === me.id || me.role === 'admin') return true;
    return q.assignment_id && state.assignments.some(function (a) { return a.id === q.assignment_id; });
  }

  function secCountText(n) {
    return n ? n + ' section' + (n === 1 ? '' : 's') + ' ticked' : 'Nothing ticked yet: the quiz reaches nobody until you tick a section.';
  }

  function scopeLabel(q) {
    if (q.assignment_id) {
      var a = state.assignments.find(function (x) { return x.id === q.assignment_id; });
      if (a) return a.subjects.name + ' · ' + N.classLabel(a.sections, a.group_name);
      return 'Specific class';
    }
    if (q.section_id) {
      var s = state.sections.find(function (x) { return x.id === q.section_id; });
      return s ? N.sectionLabel(s) : 'Section';
    }
    if (q.semester) return 'Semester ' + q.semester;
    if (q.target_scope === 'sections') {
      var names = (q.quiz_sections || []).map(function (x) {
        return N.sectionLabel(state.sections.find(function (s) { return s.id === x.section_id; }));
      }).filter(Boolean).sort();
      if (!names.length) return 'No sections chosen';
      return names.length > 3 ? names.slice(0, 3).join(', ') + ' +' + (names.length - 3) + ' more' : names.join(', ');
    }
    return 'Whole department';
  }

  function updateSidebarBadge() {
    var b = N.$('quizRetryBadge');
    if (!b) return;
    var pending = state.retries.filter(function (r) { return r.status === 'pending'; }).length;
    b.textContent = pending || '';
    b.hidden = !pending;
  }

  // Lazy-load external CDN parsers only if a teacher uploads a PDF or PPTX.
  var loadedLibs = {};
  function loadScript(src) {
    if (loadedLibs[src]) return loadedLibs[src];
    return (loadedLibs[src] = new Promise(function (ok, fail) {
      var s = document.createElement('script');
      s.src = src; s.async = true;
      s.onload = ok;
      s.onerror = function () { delete loadedLibs[src]; fail(new Error('Could not load ' + src.split('/')[2])); };
      document.head.appendChild(s);
    }));
  }

  async function extractNotesFromFile(file) {
    if (!file) throw new Error('Select a file first.');
    if (file.size > 12 * 1024 * 1024) throw new Error('File must be under 12 MB.');
    var name = file.name.toLowerCase();
    if (/\.(txt|md|csv)$/.test(name)) {
      return await file.text();
    }
    if (/\.pdf$/.test(name)) {
      await loadScript('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js');
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
      var pdf = await window.pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
      var pages = [];
      for (var p = 1; p <= Math.min(pdf.numPages, 40); p++) {
        var page = await pdf.getPage(p);
        var tc = await page.getTextContent();
        pages.push(tc.items.map(function (it) { return it.str; }).join(' '));
      }
      return pages.join('\n\n');
    }
    if (/\.pptx$/.test(name)) {
      await loadScript('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js');
      var zip = await window.JSZip.loadAsync(await file.arrayBuffer());
      var slideFiles = Object.keys(zip.files)
        .filter(function (k) { return /^ppt\/slides\/slide\d+\.xml$/i.test(k); })
        .sort(function (a, b) {
          return Number(a.match(/slide(\d+)\.xml/i)[1]) - Number(b.match(/slide(\d+)\.xml/i)[1]);
        });
      var parser = new DOMParser(), out = [];
      for (var i = 0; i < slideFiles.length; i++) {
        var xml = await zip.files[slideFiles[i]].async('string');
        var doc = parser.parseFromString(xml, 'application/xml');
        var texts = Array.prototype.map.call(doc.getElementsByTagName('a:t'), function (n) { return n.textContent; }).filter(Boolean);
        if (texts.length) out.push('Slide ' + (i + 1) + ': ' + texts.join(' '));
      }
      return out.join('\n');
    }
    throw new Error('Use a .txt, .md, .pdf, or .pptx file.');
  }

  // ---------------------------------------------------------------- data loading

  async function loadAll() {
    var faQuery = N.inTerm(
      sb.from('faculty_assignments').select('id, section_id, subject_id, group_name, faculty_id, sections!inner(dept, semester, name), subjects!inner(code, name)'),
      'sections.term_id', term
    );
    if (me.role === 'faculty') faQuery = faQuery.eq('faculty_id', me.id);

    var res = await Promise.all([
      must(N.inTerm(sb.from('sections').select('id, dept, semester, name'), 'term_id', term).order('dept').order('semester').order('name')),
      must(faQuery),
      sb.from('quizzes').select('id, title, source_mode, delivery_mode, topic, target_scope, assignment_id, section_id, semester, created_by, created_by_name, time_per_question_sec, total_time_sec, scoring_mode, question_pool_serve_count, shuffle_questions, shuffle_options, status, show_leaderboard, release_answers, strict_mode, starts_at, ends_at, created_at, quiz_sections(section_id), quiz_questions(count), quiz_attempts(count)').order('created_at', { ascending: false }).limit(200),
      sb.rpc('staff_quiz_retry_queue')
    ]);

    if (res[2].error) {
      if (N.isSchemaMissing(res[2].error)) { state.schemaMissing = true; return; }
      throw new Error(res[2].error.message);
    }
    if (res[3].error) {
      if (N.isSchemaMissing(res[3].error)) { state.schemaMissing = true; return; }
      throw new Error(res[3].error.message);
    }

    state.schemaMissing = false;
    state.sections = res[0].data || [];
    state.assignments = (res[1].data || []).sort(function (a, b) {
      return (a.subjects.name + N.classLabel(a.sections, a.group_name)).localeCompare(b.subjects.name + N.classLabel(b.sections, b.group_name));
    });
    state.quizzes = res[2].data || [];
    state.retries = res[3].data || [];
    if (!state.builder) state.builder = newBuilderState();
    updateSidebarBadge();
  }

  function cleanupLiveHost() {
    var lh = state.liveHost;
    if (!lh) return;
    if (lh.pollId) clearInterval(lh.pollId);
    if (lh.channel && sb.removeChannel) sb.removeChannel(lh.channel);
    state.liveHost = null;
  }

  async function refreshLiveHost() {
    var lh = state.liveHost;
    if (!lh) return;
    try {
      var res = await Promise.all([
        must(sb.rpc('quiz_live_question_stats', { p_quiz_id: lh.quiz.id })),
        must(sb.rpc('quiz_leaderboard', { p_quiz_id: lh.quiz.id }))
      ]);
      if (!state.liveHost || state.liveHost.quiz.id !== lh.quiz.id) return;
      lh.stats = res[0].data;
      lh.leaderboard = res[1].data || [];
      if (state.tab === 'live_host') render();
    } catch (e) { /* keep current view on transient poll error */ }
  }

  async function openLiveHost(quizId) {
    cleanupLiveHost();
    state.tab = 'live_host';
    app.innerHTML = '<p class="loading">Starting Live Host Presenter…</p>';

    var q = (await must(sb.from('quizzes').select('*').eq('id', quizId).single())).data;
    var lh = { quiz: q, stats: null, leaderboard: [], channel: null, pollId: null };
    state.liveHost = lh;

    if (sb.channel) {
      lh.channel = sb.channel('quiz-live:' + quizId)
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'quizzes', filter: 'id=eq.' + quizId }, function () { refreshLiveHost(); })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'quiz_live_pulses', filter: 'quiz_id=eq.' + quizId }, function () { refreshLiveHost(); })
        .on('broadcast', { event: 'sync' }, function () { refreshLiveHost(); })
        .subscribe();
    }
    lh.pollId = setInterval(refreshLiveHost, 3000);
    await refreshLiveHost();
  }

  async function openQuizDetail(quizId) {
    cleanupLiveHost();
    state.tab = 'detail';
    state.drill = null;
    app.innerHTML = '<p class="loading">Loading quiz analytics…</p>';

    var quiz = state.quizzes.find(function (q) { return q.id === quizId; });
    var res = await Promise.all([
      must(sb.from('quizzes').select('*').eq('id', quizId).single()),
      must(sb.rpc('quiz_leaderboard', { p_quiz_id: quizId })),
      must(sb.rpc('quiz_question_analytics', { p_quiz_id: quizId })),
      must(sb.rpc('staff_quiz_retry_queue')),
      must(sb.from('quiz_debriefs').select('debrief').eq('quiz_id', quizId).maybeSingle())
    ]);
    quiz = res[0].data;
    quiz.debrief = res[4].data ? res[4].data.debrief : null;
    state.detail = {
      quiz: quiz,
      leaderboard: res[1].data || [],
      questions: res[2].data || [],
      retries: (res[3].data || []).filter(function (r) { return r.quiz_id === quizId; })
    };
    render();
  }

  // ---------------------------------------------------------------- renderers

  function renderTabs() {
    var pendingCount = state.retries.filter(function (r) { return r.status === 'pending'; }).length;
    var items = [
      ['list', 'All quizzes', state.quizzes.length, false],
      ['builder', state.builder && state.builder.id ? 'Edit quiz' : 'Create quiz', null, false],
      ['retries', 'Retry requests', pendingCount, pendingCount > 0]
    ].filter(function (it) { return !(hod && it[0] === 'builder'); });
    return '<div class="qz-tabs" role="tablist">' +
      items.map(function (it) {
        var active = state.tab === it[0] || (state.tab === 'detail' && it[0] === 'list');
        return '<button type="button" class="qz-tab" data-tab="' + it[0] + '" aria-selected="' + active + '">' +
          esc(it[1]) +
          (it[2] != null ? '<span class="c' + (it[3] ? ' risk' : '') + '">' + it[2] + '</span>' : '') +
        '</button>';
      }).join('') +
    '</div>';
  }

  function renderList() {
    var live = state.quizzes.filter(function (q) { return q.status === 'live'; }).length;
    var drafts = state.quizzes.filter(function (q) { return q.status === 'draft'; }).length;
    var pending = state.retries.filter(function (r) { return r.status === 'pending'; }).length;
    var totalAtt = state.quizzes.reduce(function (s, q) { return s + attemptCount(q); }, 0);

    var stats = '<section class="stats">' +
      '<div class="stat"><div class="eyebrow">Live quizzes</div><div class="stat-value">' + live + '</div><div class="stat-note">Currently open to students</div></div>' +
      '<div class="stat"><div class="eyebrow">Drafts</div><div class="stat-value">' + drafts + '</div><div class="stat-note">Waiting to be published</div></div>' +
      '<a class="stat' + (pending ? ' is-risk' : '') + '" href="#retries" data-tab="retries"><div class="eyebrow">Retry requests</div><div class="stat-value">' + pending + '</div><div class="stat-note">' + (pending ? 'Students locked by anti-cheat' : 'None waiting') + '</div></a>' +
      '<div class="stat"><div class="eyebrow">Total attempts</div><div class="stat-value">' + totalAtt + '</div><div class="stat-note">Across ' + state.quizzes.length + ' quiz' + (state.quizzes.length === 1 ? '' : 'zes') + '</div></div>' +
    '</section>';

    var rowsHtml = !state.quizzes.length
      ? '<p class="empty">No quizzes created yet. Click <b>Create quiz</b> to frame a manual or AI quiz.</p>'
      : '<div class="table-wrap"><table class="data"><thead><tr><th>Quiz</th><th>For</th><th>Mode</th><th>Qs</th><th>Attempts</th><th>Status</th><th></th></tr></thead><tbody>' +
        state.quizzes.map(function (q) {
          var qn = questionCount(q), an = attemptCount(q), mgr = canManage(q);
          var stCls = q.status === 'live' ? 'qz-pill-live' : q.status === 'closed' ? 'qz-pill-closed' : 'qz-pill-draft';
          return '<tr>' +
            '<td class="subj">' + esc(q.title) +
              '<div class="meta-line">' + esc(q.topic || 'General') + ' · by ' + esc(q.created_by_name || 'Staff') + '</div></td>' +
            '<td>' + esc(scopeLabel(q)) + '</td>' +
            '<td><span class="pill muted">' + esc(q.source_mode === 'notes_upload' ? 'Notes AI' : q.source_mode === 'ai' ? 'AI' : 'Manual') + '</span> ' +
              '<span class="dim">' + (q.delivery_mode === 'live' ? 'Live' : 'Self-paced') + '</span></td>' +
            // Another teacher's questions stay theirs until the quiz closes.
            '<td class="n">' + (!mgr && !hod && q.status !== 'closed' ? '<span class="dim">—</span>' : qn) + (q.question_pool_serve_count ? ' <span class="dim">(serve ' + q.question_pool_serve_count + ')</span>' : '') + '</td>' +
            '<td class="n">' + an + '</td>' +
            '<td><span class="pill ' + stCls + '">' + esc(q.status) + '</span></td>' +
            '<td class="actions">' +
              (mgr || hod ? '<button type="button" class="btn sm" data-open="' + esc(q.id) + '">Analytics</button> ' : '') +
              (mgr && q.delivery_mode === 'live' && q.status !== 'closed' && qn > 0 ? '<button type="button" class="btn sm primary" data-livehost="' + esc(q.id) + '">Host live</button> ' : '') +
              (mgr && q.status === 'draft' ? '<button type="button" class="btn sm" data-edit="' + esc(q.id) + '">Edit</button> ' : '') +
              (mgr && q.status === 'draft' && qn > 0 ? '<button type="button" class="btn sm primary" data-status="' + esc(q.id) + ':live">Go live</button> ' : '') +
              (mgr && q.status === 'live' ? '<button type="button" class="btn sm" data-status="' + esc(q.id) + ':closed">Close</button> ' : '') +
              (qn > 0 && !hod ? '<button type="button" class="btn sm" data-remix="' + esc(q.id) + '">Reuse &amp; Remix</button> ' : '') +
              (mgr ? '<button type="button" class="btn sm danger" data-delquiz="' + esc(q.id) + '">Delete</button>' : '') +
            '</td>' +
          '</tr>';
        }).join('') + '</tbody></table></div>';

    return stats +
      '<section class="card"><div class="card-head"><h2>' + (hod ? 'Quizzes' : 'Your quizzes') + '</h2>' +
      (hod ? '' : '<button type="button" class="btn sm primary" data-newquiz="1">+ New quiz</button>') + '</div>' +
      rowsHtml + '</section>';
  }

  function renderBuilder() {
    var b = state.builder;
    var audOpts =
      (state.assignments.length ? '<optgroup label="My classes / lab batches / electives">' +
        state.assignments.map(function (a) {
          var val = 'assign:' + a.id;
          return '<option value="' + esc(val) + '"' + (b.audience === val ? ' selected' : '') + '>' +
            esc(a.subjects.name + ' · ' + N.classLabel(a.sections, a.group_name)) + '</option>';
        }).join('') + '</optgroup>' : '') +
      '<option value="secs"' + (b.audience === 'secs' ? ' selected' : '') + '>Choose sections…</option>';

    // Tick boxes, one row per semester, with a box for the whole semester.
    var secPicker = '';
    if (b.audience === 'secs') {
      var bySem = {};
      state.sections.forEach(function (s) { (bySem[s.semester] = bySem[s.semester] || []).push(s); });
      var sems = Object.keys(bySem).map(Number).sort(function (x, y) { return x - y; });
      secPicker = '<fieldset class="qz-secpick"><legend>Which sections take this quiz?</legend>' +
        (sems.length ? sems.map(function (n) {
          var list = bySem[n], all = list.every(function (s) { return b.section_ids.indexOf(s.id) >= 0; });
          return '<div class="qz-secrow"><label class="check qz-semall"><input type="checkbox" data-semall="' + n + '"' + (all ? ' checked' : '') + '> Sem ' + n + ' (all)</label>' +
            list.map(function (s) {
              return '<label class="check"><input type="checkbox" data-secpick="' + esc(s.id) + '" data-sem="' + n + '"' +
                (b.section_ids.indexOf(s.id) >= 0 ? ' checked' : '') + '> ' + esc(N.sectionLabel(s)) + '</label>';
            }).join('') + '</div>';
        }).join('') : '<p class="empty">No sections in the current term.</p>') +
        '<p class="hint" id="secPickCount">' + secCountText(b.section_ids.length) + '</p></fieldset>';
    }

    var aiPanel = b.source_mode === 'manual' ? '' :
      '<section class="card"><div class="card-head"><h2>' + (b.source_mode === 'ai' ? 'Generate questions from topic' : 'Generate questions from lecture notes / PDF / PPTX') + '</h2>' +
        '<span class="aside">Review &amp; edit every generated question below</span></div>' +
        '<div class="form-grid">' +
          '<label class="field">Difficulty<select id="aiDiff">' +
            ['Easy', 'Medium', 'Hard'].map(function (d) { return '<option' + (b.ai_difficulty === d ? ' selected' : '') + '>' + d + '</option>'; }).join('') +
          '</select></label>' +
          '<label class="field">Questions to generate<input id="aiCount" type="number" min="1" max="25" value="' + esc(b.ai_count) + '"></label>' +
          (b.source_mode === 'notes_upload'
            ? '<div class="wide"><label class="qz-drop" id="notesDrop">' +
                '<span class="t">Drop lecture notes here, or choose a file</span>' +
                '<span class="s">Supports .pdf, .pptx, .txt, .md (or paste text below)</span>' +
                '<input type="file" id="notesFile" accept=".pdf,.pptx,.txt,.md">' +
              '</label></div>'
            : '') +
          '<label class="field wide">' + (b.source_mode === 'ai' ? 'Subtopics / focus instructions (optional)' : 'Lecture notes text') +
            '<textarea id="aiNotes" rows="' + (b.source_mode === 'notes_upload' ? 6 : 3) + '" placeholder="' +
            (b.source_mode === 'ai' ? 'e.g. Coffman conditions, Banker\'s algorithm safety check, resource allocation graphs' : 'Paste lecture notes here, or drop a PDF/PPTX above to extract text automatically…') +
            '">' + esc(b.ai_notes) + '</textarea></label>' +
        '</div>' +
        '<div class="row"><button type="button" class="btn primary" id="aiGenBtn">Generate questions with AI</button>' +
        (b.questions.length ? '<label class="check"><input type="checkbox" id="aiAppend"> Append to existing questions instead of replacing</label>' : '') +
        '</div><p class="msg" id="aiMsg" role="status"></p></section>';

    var qCards = !b.questions.length
      ? '<p class="empty">No questions yet. Add manually below or generate them with AI above.</p>'
      : b.questions.map(function (q, idx) {
          return '<div class="qz-qcard" data-qi="' + idx + '">' +
            '<div class="qz-qhead">' +
              '<span class="qz-qnum">Question ' + (idx + 1) + '</span>' +
              '<div class="row">' +
                '<button type="button" class="btn sm" data-qact="up:' + idx + '"' + (idx === 0 ? ' disabled' : '') + ' aria-label="Move up">↑</button>' +
                '<button type="button" class="btn sm" data-qact="dn:' + idx + '"' + (idx === b.questions.length - 1 ? ' disabled' : '') + ' aria-label="Move down">↓</button>' +
                '<button type="button" class="btn sm" data-qact="regen:' + idx + '">Regenerate</button>' +
                '<button type="button" class="btn sm danger" data-qact="del:' + idx + '">Remove</button>' +
              '</div>' +
            '</div>' +
            '<label class="field">Prompt<textarea data-qfield="prompt:' + idx + '" rows="2" placeholder="Enter question prompt…">' + esc(q.prompt) + '</textarea></label>' +
            '<div class="qz-opts-edit">' +
              [0, 1, 2, 3].map(function (oi) {
                var right = Number(q.correct_index) === oi;
                return '<div class="qz-opt-row' + (right ? ' is-right' : '') + '">' +
                  '<input type="radio" name="correct_' + idx + '" value="' + oi + '" data-qcorrect="' + idx + ':' + oi + '"' + (right ? ' checked' : '') + ' aria-label="Mark option ' + LETTERS[oi] + ' correct">' +
                  '<span class="qz-opt-letter">' + LETTERS[oi] + '</span>' +
                  '<input type="text" data-qopt="' + idx + ':' + oi + '" value="' + esc(q.options[oi] || '') + '" placeholder="Option ' + LETTERS[oi] + '">' +
                '</div>';
              }).join('') +
            '</div>' +
            '<div class="form-grid" style="margin:0">' +
              '<label class="field">Topic tag <span class="hint">used for weak-area tracking</span><input type="text" data-qfield="topic_tag:' + idx + '" value="' + esc(q.topic_tag) + '" placeholder="e.g. Deadlocks"></label>' +
              '<label class="field">Points<input type="number" min="1" max="1000" data-qfield="points:' + idx + '" value="' + esc(q.points) + '"></label>' +
              '<label class="field wide">Answer explanation <span class="hint">shown after submission if released</span><input type="text" data-qfield="explanation:' + idx + '" value="' + esc(q.explanation) + '" placeholder="Why the correct option is right…"></label>' +
            '</div>' +
            '<details><summary class="dim" style="cursor:pointer;font-size:13px">Distractor trap notes (optional per-option feedback)</summary>' +
              '<div class="qz-opts-edit" style="margin-top:10px">' +
                [0, 1, 2, 3].map(function (oi) {
                  return '<label class="field">Option ' + LETTERS[oi] + ' feedback<input type="text" data-qdist="' + idx + ':' + oi + '" value="' + esc((q.distractor_explanations || [])[oi] || '') + '" placeholder="Why ' + LETTERS[oi] + ' is a trap / right…"></label>';
                }).join('') +
              '</div>' +
            '</details>' +
          '</div>';
        }).join('');

    return '<section class="card">' +
      '<div class="card-head"><h2>' + (b.id ? 'Edit quiz' : 'New quiz') + '</h2>' +
        '<button type="button" class="btn sm" data-tab="list">Back to list</button></div>' +
      (b.has_attempts ? '<div class="banner">This quiz already has student attempts, so question editing is locked. Use <b>Reuse &amp; Remix</b> to create a new version.</div>' : '') +
      '<div class="qz-modes" role="group" aria-label="Question creation mode">' +
        [['manual', 'Manual Quiz', 'Frame questions and options yourself'],
         ['ai', 'AI on Topic', 'Generate MCQs & distractor notes from any topic'],
         ['notes_upload', 'Notes / PDF / PPTX', 'Extract text from slides/PDFs and generate MCQs']].map(function (m) {
          return '<button type="button" class="qz-mode" data-smode="' + m[0] + '" aria-pressed="' + (b.source_mode === m[0]) + '">' +
            '<span class="t">' + m[1] + '</span><span class="s">' + m[2] + '</span></button>';
        }).join('') +
      '</div>' +
      '<div class="form-grid">' +
        '<label class="field wide">Quiz title<input id="qzTitle" maxlength="200" value="' + esc(b.title) + '" placeholder="e.g. OS Unit 3 — Deadlocks &amp; Memory"></label>' +
        '<label class="field">Topic<input id="qzTopic" maxlength="200" value="' + esc(b.topic) + '" placeholder="e.g. Deadlocks"></label>' +
        '<label class="field">Assign to<select id="qzAudience">' + audOpts + '</select></label>' +
        '<label class="field">Delivery mode<select id="qzDelivery">' +
          '<option value="self_paced"' + (b.delivery_mode === 'self_paced' ? ' selected' : '') + '>Self-Paced (Wayground style)</option>' +
          '<option value="live"' + (b.delivery_mode === 'live' ? ' selected' : '') + '>Live Host (Mentimeter style)</option>' +
        '</select></label>' +
        '<label class="field">Scoring<select id="qzScoring">' +
          '<option value="accuracy_plus_speed"' + (b.scoring_mode === 'accuracy_plus_speed' ? ' selected' : '') + '>Accuracy + Speed bonus</option>' +
          '<option value="accuracy"' + (b.scoring_mode === 'accuracy' ? ' selected' : '') + '>Accuracy only</option>' +
        '</select></label>' +
        '<label class="field">Sec per question <span class="hint">optional</span><input id="qzPerQ" type="number" min="5" max="600" value="' + esc(b.time_per_question_sec) + '" placeholder="30"></label>' +
        '<label class="field">Total time sec <span class="hint">optional</span><input id="qzTotalT" type="number" min="30" max="14400" value="' + esc(b.total_time_sec) + '" placeholder="None"></label>' +
        '<label class="field">Serve K from pool <span class="hint">optional</span><input id="qzPoolK" type="number" min="1" value="' + esc(b.question_pool_serve_count) + '" placeholder="All"></label>' +
        '<label class="field">Opens at <span class="hint">optional</span><input id="qzStarts" type="datetime-local" value="' + esc(b.starts_at) + '"></label>' +
        '<label class="field">Closes at <span class="hint">optional</span><input id="qzEnds" type="datetime-local" value="' + esc(b.ends_at) + '"></label>' +
      '</div>' +
      secPicker +
      '<div class="row" style="gap:18px">' +
        '<label class="check"><input type="checkbox" id="qzStrict"' + (b.strict_mode ? ' checked' : '') + '> Strict anti-cheat lockdown (tab switch / copy fails &amp; locks)</label>' +
        '<label class="check"><input type="checkbox" id="qzShufQ"' + (b.shuffle_questions ? ' checked' : '') + '> Shuffle questions</label>' +
        '<label class="check"><input type="checkbox" id="qzShufO"' + (b.shuffle_options ? ' checked' : '') + '> Shuffle options</label>' +
        '<label class="check"><input type="checkbox" id="qzLead"' + (b.show_leaderboard ? ' checked' : '') + '> Show leaderboard</label>' +
        '<label class="check"><input type="checkbox" id="qzRel"' + (b.release_answers ? ' checked' : '') + '> Release answers &amp; explanations</label>' +
      '</div>' +
    '</section>' +
    aiPanel +
    '<section class="card"><div class="card-head"><h2>Questions (' + b.questions.length + ')</h2>' +
      '<button type="button" class="btn sm" id="addQBtn">+ Add question</button></div>' +
      '<div id="qList">' + qCards + '</div>' +
      '<div class="row" style="margin-top:18px">' +
        '<button type="button" class="btn" id="saveDraftBtn">Save as draft</button>' +
        '<button type="button" class="btn primary" id="saveLiveBtn">Publish &amp; go live</button>' +
      '</div><p class="msg" id="saveMsg" role="status"></p></section>';
  }

  function renderRetries() {
    var shown = state.retryFilter === 'pending'
      ? state.retries.filter(function (r) { return r.status === 'pending'; })
      : state.retries;

    var listHtml = !shown.length
      ? '<p class="empty">' + (state.retryFilter === 'pending' ? 'No pending retry requests.' : 'No retry requests yet.') + '</p>'
      : '<ul class="list">' + shown.map(function (r) {
          var vLabel = VIOLATION_LABEL[r.violation_type] || r.violation_type || 'Violation';
          var pill = r.status === 'approved' ? '<span class="pill ok">Approved</span>'
            : r.status === 'rejected' ? '<span class="pill risk">Rejected</span>'
            : '<span class="pill watch">Pending</span>';
          return '<li><div class="list-row" style="align-items:flex-start">' +
            '<div style="flex:1;min-width:260px">' +
              '<div class="title-line">' + esc(r.student_name) + (r.student_usn ? ' <span class="dim">(' + esc(r.student_usn) + ')</span>' : '') + ' ' + pill + '</div>' +
              '<div class="meta-line">' + esc(r.quiz_title) + ' · Attempt #' + r.attempt_no +
                ' · <b style="color:var(--risk)">' + esc(vLabel) + '</b>' +
                (r.violated_at ? ' at ' + esc(N.fmtDateTime(r.violated_at)) : '') +
                ' · answered ' + r.answered_count + '/' + r.total_served + '</div>' +
              '<p style="margin:8px 0 0">“' + esc(r.reason) + '”</p>' +
              (r.status === 'pending' && !hod
                ? '<input type="text" data-rnote="' + esc(r.request_id) + '" maxlength="300" placeholder="Optional note for student" style="margin-top:8px;width:100%;max-width:460px">'
                : (r.review_note ? '<div class="meta-line">Note: ' + esc(r.review_note) + '</div>' : '')) +
            '</div>' +
            (r.status === 'pending' && !hod
              ? '<div class="row">' +
                  '<button type="button" class="btn sm primary" data-rdecide="approved:' + esc(r.request_id) + '">Approve retry</button>' +
                  '<button type="button" class="btn sm danger" data-rdecide="rejected:' + esc(r.request_id) + '">Reject</button>' +
                '</div>'
              : '<div class="dim" style="font-size:13px">' + (r.reviewed_at ? esc(N.fmtDateTime(r.reviewed_at)) : '') + '</div>') +
          '</div></li>';
        }).join('') + '</ul>';

    return '<section class="card"><div class="card-head"><h2>Anti-cheat retry permission queue</h2>' +
      '<div class="seg" role="group" aria-label="Filter retry requests">' +
        '<button type="button" data-rfilter="pending" aria-pressed="' + (state.retryFilter === 'pending') + '">Pending</button>' +
        '<button type="button" data-rfilter="all" aria-pressed="' + (state.retryFilter === 'all') + '">All history</button>' +
      '</div></div>' + listHtml + '<p class="msg" id="retryMsg" role="status"></p></section>';
  }

  function renderDebriefCard(quiz) {
    var d = quiz.debrief;
    var body = !d && hod
      ? '<p class="empty">No debrief has been generated for this quiz yet.</p>'
      : !d
      ? '<p class="empty">Click <b>Generate Next-Class Debrief</b> to get the #1 misconception, most-picked wrong trap, and list of students scoring below 40%.</p>'
      : '<p>' + esc(d.overall_summary) + '</p>' +
        '<div class="qz-debrief-grid">' +
          '<div class="qz-callout risk"><span class="eyebrow">#1 Misconception to re-teach</span>' +
            (d.top_misconception
              ? '<h3>' + esc(d.top_misconception.headline) + '</h3>' +
                '<div class="meta-line">' + esc(d.top_misconception.topic_tag) + ' · ' + d.top_misconception.wrong_pct + '% missed · ' + d.top_misconception.high_confidence_wrong_count + ' sure-wrong</div>' +
                '<p>' + esc(d.top_misconception.why_students_missed) + '</p>' +
                '<p class="dim"><b>Re-teach:</b> ' + esc(d.top_misconception.re_teach_tip) + '</p>'
              : '<p class="dim">No wrong responses recorded.</p>') +
          '</div>' +
          '<div class="qz-callout watch"><span class="eyebrow">Most-picked wrong distractor</span>' +
            (d.most_picked_wrong_distractor
              ? '<h3>' + esc(d.most_picked_wrong_distractor.wrong_option) + '</h3>' +
                '<div class="meta-line">' + d.most_picked_wrong_distractor.pick_count + ' picks (' + d.most_picked_wrong_distractor.pick_pct + '%) · ' + d.most_picked_wrong_distractor.sure_wrong_count + ' sure-wrong</div>' +
                '<p class="dim">On: ' + esc(d.most_picked_wrong_distractor.question_prompt) + '</p>' +
                '<p>' + esc(d.most_picked_wrong_distractor.trap_explanation) + '</p>'
              : '<p class="dim">No wrong distractor pattern yet.</p>') +
          '</div>' +
          '<div class="qz-callout"><span class="eyebrow">Students below 40% (' + (d.students_below_40 ? d.students_below_40.length : 0) + ')</span>' +
            (d.students_below_40 && d.students_below_40.length
              ? '<ul class="list">' + d.students_below_40.map(function (s) {
                  return '<li style="padding:6px 0"><div class="list-row"><span><b>' + esc(s.full_name) + '</b> <span class="dim">' + esc(s.usn || '') + '</span></span>' +
                    '<span class="pill risk">' + s.accuracy_pct + '% · ' + esc(s.weakest_topic) + '</span></div></li>';
                }).join('') + '</ul>'
              : '<p class="dim">No students scored below 40%.</p>') +
          '</div>' +
        '</div>' +
        (d.suggested_5min_plan ? '<p class="foot-note"><b>Opening 5-min plan:</b> ' + esc(d.suggested_5min_plan) + '</p>' : '');

    return '<section class="card qz-debrief"><div class="card-head">' +
      '<div><h2>60-Second Next-Class Debrief Card</h2><span class="aside">High-confidence traps + students needing follow-up</span></div>' +
      (hod ? '' : '<button type="button" class="btn sm primary" id="genDebriefBtn" data-force="' + (d ? '1' : '') + '">' +
        (d ? 'Regenerate Debrief' : 'Generate Next-Class Debrief') + '</button>') + '</div>' +
      body + '<p class="msg" id="debriefMsg" role="status"></p></section>';
  }

  function renderDrillSection() {
    var dr = state.drill;
    if (!dr) return '';
    var a = dr.review.attempt;
    var items = dr.review.items || [];
    var sum = (dr.weakAreas || []).reduce(function (acc, w) {
      acc.blind += Number(w.dangerous_blind_spots || 0);
      acc.lucky += Number(w.lucky_guesses || 0);
      acc.master += Number(w.mastered || 0);
      acc.review += Number(w.needs_review || 0);
      return acc;
    }, { blind: 0, lucky: 0, master: 0, review: 0 });

    return '<section class="card" id="drillPanel"><div class="card-head">' +
      '<div><h2>Student drill-down: ' + esc(a.student_name || 'Student') + (a.student_usn ? ' · ' + esc(a.student_usn) : '') + '</h2>' +
      '<span class="aside">Attempt #' + a.attempt_no + ' · ' + esc(a.status) + ' · Score ' + a.score + '/' + a.max_score + '</span></div>' +
      '<button type="button" class="btn sm" id="closeDrillBtn">Close</button></div>' +
      '<div class="qz-matrix">' +
        '<div class="qz-quad blind"><span class="eyebrow">Dangerous Blind Spots</span><div class="n">' + sum.blind + '</div><div class="meta-line">100% sure, wrong answer</div></div>' +
        '<div class="qz-quad lucky"><span class="eyebrow">Lucky Guesses</span><div class="n">' + sum.lucky + '</div><div class="meta-line">Guessed, got right</div></div>' +
        '<div class="qz-quad master"><span class="eyebrow">Mastered</span><div class="n">' + sum.master + '</div><div class="meta-line">100% sure &amp; correct</div></div>' +
        '<div class="qz-quad"><span class="eyebrow">Needs Review</span><div class="n">' + sum.review + '</div><div class="meta-line">Unsure / wrong guess</div></div>' +
      '</div>' +
      (dr.weakAreas && dr.weakAreas.length
        ? '<h3 style="margin:18px 0 8px;font-family:var(--head);font-size:14px">Weak areas by topic</h3>' +
          '<div class="table-wrap"><table class="data compact"><thead><tr><th>Topic</th><th>Correct</th><th>Accuracy</th><th>Blind spots</th><th>Needs review</th></tr></thead><tbody>' +
          dr.weakAreas.map(function (w) {
            return '<tr class="' + (Number(w.accuracy_pct) < 50 || w.dangerous_blind_spots > 0 ? 'risk' : '') + '">' +
              '<td class="subj">' + esc(w.topic_tag) + '</td><td class="n">' + w.correct_count + '/' + w.total_questions + '</td>' +
              '<td class="n">' + w.accuracy_pct + '%</td><td class="n">' + w.dangerous_blind_spots + '</td><td class="n">' + w.needs_review + '</td></tr>';
          }).join('') + '</tbody></table></div>'
        : '') +
      '<h3 style="margin:18px 0 8px;font-family:var(--head);font-size:14px">Answer breakdown</h3>' +
      '<ul class="list">' + items.map(function (it) {
        var picked = it.selected_index != null ? LETTERS[it.selected_index] + ': ' + (it.options[it.selected_index] || '') : 'Not answered';
        var right = LETTERS[it.correct_index] + ': ' + (it.options[it.correct_index] || '');
        return '<li><div class="title-line">Q' + it.position + '. ' + esc(it.prompt) + ' <span class="pill ' + (it.is_correct ? 'ok' : 'risk') + '">' + (it.is_correct ? 'Right' : 'Wrong') + '</span> ' +
          '<span class="pill muted">' + esc(it.confidence_level || 'unanswered') + '</span></div>' +
          '<div class="meta-line">Picked: <b>' + esc(picked) + '</b> · Correct: <b>' + esc(right) + '</b> · Tag: ' + esc(it.topic_tag) + '</div></li>';
      }).join('') + '</ul></section>';
  }

  function renderDetail() {
    var d = state.detail, q = d.quiz, board = d.leaderboard, qs = d.questions;
    var mgr = canManage(q);

    var headerCard = '<section class="card"><div class="card-head">' +
      '<div><h2>' + esc(q.title) + '</h2><span class="aside">' + esc(scopeLabel(q)) + ' · ' + esc(q.topic || 'General') + ' · ' + q.status.toUpperCase() + '</span></div>' +
      '<div class="row">' +
        '<button type="button" class="btn sm" data-tab="list">Back</button>' +
        (mgr && q.delivery_mode === 'live' && q.status !== 'closed' && qs.length ? '<button type="button" class="btn sm primary" data-livehost="' + esc(q.id) + '">Live Host Presenter</button>' : '') +
        (mgr && q.status === 'draft' && qs.length ? '<button type="button" class="btn sm primary" data-status="' + esc(q.id) + ':live">Go live</button>' : '') +
        (mgr && q.status === 'live' ? '<button type="button" class="btn sm" data-status="' + esc(q.id) + ':closed">Close quiz</button>' : '') +
        (qs.length && !hod ? '<button type="button" class="btn sm" data-remix="' + esc(q.id) + '">Reuse &amp; Remix</button>' : '') +
      '</div></div>' +
      '<div id="qzExport" class="row"></div>' +
    '</section>';

    var boardHtml = !board.length
      ? '<p class="empty">No student attempts recorded yet.</p>'
      : '<div class="table-wrap"><table class="data"><thead><tr><th>Rank</th><th>USN</th><th>Name</th><th>Status</th><th>Score</th><th>Accuracy</th><th>Answered</th><th>Time</th><th></th></tr></thead><tbody>' +
        board.map(function (r) {
          var stPill = r.status === 'submitted' ? '<span class="pill ok">Submitted</span>'
            : r.status === 'locked_violation' ? '<span class="pill risk">Locked</span>'
            : '<span class="pill watch">In progress</span>';
          return '<tr class="' + (Number(r.accuracy_pct) < 40 && r.status === 'submitted' ? 'risk' : '') + '">' +
            '<td class="n">#' + r.rank + '</td><td class="code">' + esc(r.usn || '—') + '</td><td class="subj">' + esc(r.full_name) + '</td>' +
            '<td>' + stPill + '</td><td class="n">' + Number(r.score) + ' / ' + Number(r.max_score) + '</td>' +
            '<td class="n">' + Number(r.accuracy_pct) + '%</td><td class="n">' + r.correct_count + '/' + r.total_served + '</td>' +
            '<td class="n">' + r.duration_sec + 's</td>' +
            '<td class="actions">' + (r.attempt_id ? '<button type="button" class="btn sm" data-drill="' + esc(r.attempt_id) + ':' + esc(r.student_id) + '">Weak areas</button>' : '') + '</td>' +
          '</tr>';
        }).join('') + '</tbody></table></div>';

    var qaHtml = !qs.length
      ? '<p class="empty">No questions in this quiz.</p>'
      : qs.map(function (item) {
          var opts = item.options || [], counts = item.option_counts || [0, 0, 0, 0], sw = item.sure_wrong_counts || [0, 0, 0, 0];
          var tot = Math.max(1, Number(item.total_responses || 0));
          return '<div class="qz-qcard">' +
            '<div class="qz-qhead"><span class="qz-qnum">Q' + item.position + ' · ' + esc(item.topic_tag) + '</span>' +
              '<span class="pill ' + (Number(item.accuracy_pct) < 50 && item.total_responses ? 'risk' : 'ok') + '">' + Number(item.accuracy_pct) + '% right (' + item.correct_responses + '/' + item.total_responses + ') · avg ' + Math.round((item.avg_time_ms || 0) / 100) / 10 + 's</span></div>' +
            '<div class="title-line">' + esc(item.prompt) + '</div>' +
            '<div class="qz-bars">' +
              [0, 1, 2, 3].map(function (oi) {
                var c = Number(counts[oi] || 0), pct = item.total_responses ? Math.round((100 * c) / tot) : 0;
                var isRight = Number(item.correct_index) === oi, sureW = Number(sw[oi] || 0);
                return '<div class="qz-bar-row' + (isRight ? ' is-right' : sureW > 0 ? ' is-trap' : '') + '">' +
                  '<span><b>' + LETTERS[oi] + '.</b> ' + esc(opts[oi] || '') + (isRight ? ' ✓' : '') + '</span>' +
                  '<div class="qz-bar-track"><div class="qz-bar-fill" style="width:' + pct + '%"></div></div>' +
                  '<span>' + c + ' (' + pct + '%)' + (sureW > 0 ? ' <span class="pill risk">' + sureW + ' sure-wrong</span>' : '') + '</span>' +
                '</div>';
              }).join('') +
            '</div>' +
          '</div>';
        }).join('');

    return headerCard +
      renderDebriefCard(q) +
      renderDrillSection() +
      '<section class="card"><div class="card-head"><h2>Leaderboard</h2><span class="aside">' + board.length + ' student' + (board.length === 1 ? '' : 's') + '</span></div>' + boardHtml + '</section>' +
      '<section class="card"><div class="card-head"><h2>Question-level breakdown</h2><span class="aside">High-confidence traps highlighted</span></div>' + qaHtml + '</section>';
  }

  function renderLiveHost() {
    var lh = state.liveHost, q = lh.quiz, st = lh.stats || {}, cur = st.question;
    var stage = st.live_stage || 'lobby';
    var isDraft = q.status === 'draft' && stage === 'lobby';
    var totalQ = Number(st.total_questions || 0);
    var qIdx = Number(st.live_question_index || 0);
    var participants = Number(st.participants || 0);
    var responses = Number(st.responses_count || 0);
    var counts = st.option_counts || [0, 0, 0, 0];
    var sw = st.sure_wrong_counts || [0, 0, 0, 0];
    var totResp = Math.max(1, responses);
    var stageLabel = isDraft ? 'Draft (Not open to students yet)'
      : stage === 'lobby' ? 'Lobby (Waiting for teacher)'
      : stage === 'question' ? 'Question ' + (qIdx + 1) + ' of ' + totalQ + ' — Open'
      : stage === 'reveal' ? 'Question ' + (qIdx + 1) + ' of ' + totalQ + ' — Answer Revealed'
      : 'Live Session Ended';

    var controls = '';
    if (isDraft) {
      controls = '<button type="button" class="btn" data-ladv="lobby">Open Lobby for Students</button> ' +
        '<button type="button" class="btn primary" data-ladv="start">Start Live Quiz (Question 1)</button>';
    } else if (stage === 'lobby') {
      controls = '<button type="button" class="btn primary" data-ladv="start">Start Live Quiz (Question 1)</button>';
    } else if (stage === 'question') {
      controls = '<button type="button" class="btn primary" data-ladv="reveal">Reveal Answer &amp; Results</button> ' +
        '<button type="button" class="btn danger" data-ladv="end">End Live Quiz</button>';
    } else if (stage === 'reveal') {
      controls = '<button type="button" class="btn primary" data-ladv="next">' +
          (qIdx + 1 >= totalQ ? 'Finish &amp; Release Scorecard' : 'Next Question (' + (qIdx + 2) + '/' + totalQ + ')') +
        '</button> ' +
        '<button type="button" class="btn danger" data-ladv="end">End Early</button>';
    } else {
      controls = '<button type="button" class="btn primary" data-open="' + esc(q.id) + '">Open Full Analytics &amp; Debrief</button> ' +
        '<button type="button" class="btn" data-ladv="lobby">Re-open Lobby</button>';
    }

    var pulseBanner = st.lost_alert
      ? '<div class="qz-pulse-alert"><b>Silent "I\'m Lost" Pulse:</b> ' + Number(st.pulse_pct) + '% of students (' + st.pulse_count + '/' + participants + ') tapped "Need explanation" on this question. Consider a quick recap before advancing.</div>'
      : '';

    var projector = '';
    if (isDraft) {
      projector = '<div class="qz-wait"><h3>Quiz is currently a Draft</h3>' +
        '<p class="dim">Click <b>Open Lobby for Students</b> so students can join the waiting room, or click <b>Start Live Quiz (Question 1)</b> to begin immediately.</p></div>';
    } else if (stage === 'lobby') {
      projector = '<div class="qz-wait"><h3>Lobby open for students</h3>' +
        '<p class="dim">Students see this quiz in their Live Quizzes list. Joined so far: <b>' + participants + '</b></p>' +
        '<p class="dim">Click <b>Start Live Quiz (Question 1)</b> when everyone is ready.</p></div>';
    } else if (cur) {
      var showRight = stage === 'reveal' || stage === 'ended';
      projector = '<div class="qz-qcard">' +
        '<div class="qz-qhead"><span class="qz-qnum">Q' + cur.position + ' · ' + esc(cur.topic_tag) + '</span>' +
          '<span class="dim">Responses: <b>' + responses + '</b> / ' + participants +
          (st.pulse_count ? ' · Need explanation pulses: <b>' + st.pulse_count + ' (' + Number(st.pulse_pct) + '%)</b>' : '') + '</span></div>' +
        '<h3 style="margin:0;font-family:var(--head);font-size:21px;line-height:1.35">' + esc(cur.prompt) + '</h3>' +
        '<div class="qz-bars">' +
          [0, 1, 2, 3].map(function (oi) {
            var c = Number(counts[oi] || 0), pct = responses ? Math.round((100 * c) / totResp) : 0;
            var isRight = showRight && Number(cur.correct_index) === oi;
            var sureW = showRight ? Number(sw[oi] || 0) : 0;
            return '<div class="qz-bar-row' + (isRight ? ' is-right' : sureW > 0 ? ' is-trap' : '') + '">' +
              '<span><b>' + LETTERS[oi] + '.</b> ' + esc((cur.options || [])[oi] || '') + (isRight ? ' ✓' : '') + '</span>' +
              '<div class="qz-bar-track"><div class="qz-bar-fill" style="width:' + pct + '%"></div></div>' +
              '<span>' + c + ' (' + pct + '%)' + (sureW > 0 ? ' <span class="pill risk">' + sureW + ' sure-wrong</span>' : '') + '</span>' +
            '</div>';
          }).join('') +
        '</div>' +
        (showRight && cur.explanation ? '<p class="dim" style="margin:6px 0 0"><b>Explanation:</b> ' + esc(cur.explanation) + '</p>' : '') +
      '</div>';
    }

    var lb = lh.leaderboard || [];
    var lbHtml = !lb.length ? '<p class="empty">Waiting for responses…</p>'
      : '<div class="table-wrap"><table class="data compact"><thead><tr><th>Rank</th><th>USN</th><th>Name</th><th>Score</th><th>Correct</th></tr></thead><tbody>' +
        lb.slice(0, 10).map(function (r) {
          return '<tr><td class="n">#' + r.rank + '</td><td class="code">' + esc(r.usn || '—') + '</td>' +
            '<td class="subj">' + esc(r.full_name) + '</td><td class="n">' + Number(r.score) + '</td>' +
            '<td class="n">' + r.correct_count + '/' + r.total_served + '</td></tr>';
        }).join('') + '</tbody></table></div>';

    return '<section class="card">' +
      '<div class="qz-live-head">' +
        '<div><h2>Live Host: ' + esc(q.title) + '</h2><span class="aside">' + esc(stageLabel) + ' · ' + esc(scopeLabel(q)) + '</span></div>' +
        '<div class="row">' +
          '<button type="button" class="btn sm" data-open="' + esc(q.id) + '">Analytics</button>' +
          '<button type="button" class="btn sm" data-tab="list">Exit Host</button>' +
        '</div>' +
      '</div>' +
      '<div class="row" style="margin-bottom:18px">' + controls + '</div>' +
      pulseBanner +
      projector +
    '</section>' +
    '<section class="card"><div class="card-head"><h2>Live Leaderboard</h2><span class="aside">Top 10 · auto-updating</span></div>' + lbHtml + '</section>';
  }

  function render() {
    if (state.schemaMissing) {
      app.innerHTML = '<section class="card"><div class="card-head"><h2>Quizzes database setup required</h2></div>' +
        '<p>The AI Quiz tables and RPC functions are not applied on this Supabase database yet.</p>' +
        '<p class="dim">Apply <code>supabase/migrations/20261205000000_ai_quiz_engine.sql</code> and <code>20261205010000_quiz_live_host.sql</code>, then deploy the 3 quiz Edge Functions with the AI provider secret configured.</p></section>';
      return;
    }
    var body = state.tab === 'builder' ? renderBuilder()
      : state.tab === 'retries' ? renderRetries()
      : state.tab === 'live_host' && state.liveHost ? renderLiveHost()
      : state.tab === 'detail' && state.detail ? renderDetail()
      : renderList();
    app.innerHTML = renderTabs() + body;
    if (state.tab === 'detail' && state.detail && state.detail.quiz) {
      var host = N.$('qzExport'), qid = state.detail.quiz.id;
      if (host && N.exportXlsx) N.exportXlsx.buttons(host, me, function () { return N.exportXlsx.quizWorkbook(qid); });
    }
  }

  // ---------------------------------------------------------------- builder actions

  function syncBuilderMetaFromDOM() {
    var b = state.builder;
    if (!b || !N.$('qzTitle')) return;
    b.title = N.$('qzTitle').value.trim();
    b.topic = N.$('qzTopic').value.trim();
    b.audience = N.$('qzAudience').value;
    if (app.querySelector('[data-secpick]')) {
      b.section_ids = Array.prototype.map.call(app.querySelectorAll('[data-secpick]:checked'), function (c) { return c.getAttribute('data-secpick'); });
    }
    b.delivery_mode = N.$('qzDelivery').value;
    b.scoring_mode = N.$('qzScoring').value;
    b.time_per_question_sec = N.$('qzPerQ').value ? Number(N.$('qzPerQ').value) : '';
    b.total_time_sec = N.$('qzTotalT').value ? Number(N.$('qzTotalT').value) : '';
    b.question_pool_serve_count = N.$('qzPoolK').value ? Number(N.$('qzPoolK').value) : '';
    b.starts_at = N.$('qzStarts').value;
    b.ends_at = N.$('qzEnds').value;
    b.strict_mode = N.$('qzStrict').checked;
    b.shuffle_questions = N.$('qzShufQ').checked;
    b.shuffle_options = N.$('qzShufO').checked;
    b.show_leaderboard = N.$('qzLead').checked;
    b.release_answers = N.$('qzRel').checked;
    if (N.$('aiDiff')) b.ai_difficulty = N.$('aiDiff').value;
    if (N.$('aiCount')) b.ai_count = Number(N.$('aiCount').value) || 5;
    if (N.$('aiNotes')) b.ai_notes = N.$('aiNotes').value;
  }

  async function runAIGenerate(btn) {
    syncBuilderMetaFromDOM();
    var b = state.builder, msg = N.$('aiMsg');
    if (b.source_mode === 'ai' && !b.topic && !b.ai_notes.trim()) {
      return N.say(msg, 'err', 'Enter a topic or subtopics first.');
    }
    if (b.source_mode === 'notes_upload' && b.ai_notes.trim().length < 40) {
      return N.say(msg, 'err', 'Paste at least 40 characters of notes or upload a PDF/PPTX.');
    }

    await N.busy(btn, 'Generating…', async function () {
      N.say(msg, '', 'Calling AI generator…');
      var r = await sb.functions.invoke('generate-quiz-questions', {
        body: {
          mode: b.source_mode === 'notes_upload' ? 'notes' : 'topic',
          topic: b.topic || b.title,
          subtopics_or_notes: b.ai_notes,
          difficulty: b.ai_difficulty,
          count: b.ai_count
        }
      });
      if (r.error || (r.data && r.data.error)) {
        return N.say(msg, 'err', (r.data && r.data.error) || r.error.message);
      }
      var incoming = (r.data && r.data.questions) || [];
      if (!b.title && b.topic) b.title = b.topic + ' Quiz';
      var append = N.$('aiAppend') && N.$('aiAppend').checked;
      b.questions = append ? b.questions.concat(incoming) : incoming;
      render();
      N.toast('Generated ' + incoming.length + ' questions');
    });
  }

  async function saveQuiz(targetStatus, btn) {
    syncBuilderMetaFromDOM();
    var b = state.builder, msg = N.$('saveMsg');
    if (!b.title) return N.say(msg, 'err', 'Give the quiz a title.');
    if (!b.questions.length) return N.say(msg, 'err', 'Add at least one question first.');
    if (b.question_pool_serve_count && Number(b.question_pool_serve_count) > b.questions.length) {
      return N.say(msg, 'err', 'Pool serve count cannot exceed total questions (' + b.questions.length + ').');
    }
    if (b.audience === 'secs' && !b.section_ids.length) {
      return N.say(msg, 'err', 'Tick at least one section to give the quiz to.');
    }
    if (b.starts_at && b.ends_at && new Date(b.ends_at) <= new Date(b.starts_at)) {
      return N.say(msg, 'err', 'Closes at must be later than Opens at.');
    }

    for (var i = 0; i < b.questions.length; i++) {
      var q = b.questions[i];
      if (!String(q.prompt || '').trim()) return N.say(msg, 'err', 'Question ' + (i + 1) + ' needs a prompt.');
      if (!Array.isArray(q.options) || q.options.some(function (o) { return !String(o || '').trim(); })) {
        return N.say(msg, 'err', 'Question ' + (i + 1) + ' needs all 4 options filled in.');
      }
    }

    var row = {
      title: b.title,
      source_mode: b.source_mode,
      delivery_mode: b.delivery_mode,
      topic: b.topic || '',
      target_scope: b.audience === 'secs' ? 'sections' : 'class',
      assignment_id: b.audience.indexOf('assign:') === 0 ? b.audience.slice(7) : null,
      section_id: null,
      semester: null,
      time_per_question_sec: b.time_per_question_sec ? Number(b.time_per_question_sec) : null,
      total_time_sec: b.total_time_sec ? Number(b.total_time_sec) : null,
      question_pool_serve_count: b.question_pool_serve_count ? Number(b.question_pool_serve_count) : null,
      shuffle_questions: b.shuffle_questions,
      shuffle_options: b.shuffle_options,
      strict_mode: b.strict_mode,
      show_leaderboard: b.show_leaderboard,
      release_answers: b.release_answers,
      scoring_mode: b.scoring_mode,
      starts_at: b.starts_at ? new Date(b.starts_at).toISOString() : null,
      ends_at: b.ends_at ? new Date(b.ends_at).toISOString() : null,
      status: targetStatus
    };

    await N.busy(btn, targetStatus === 'live' ? 'Publishing…' : 'Saving…', async function () {
      var quizId = b.id;
      if (quizId) {
        var upd = await sb.from('quizzes').update(row).eq('id', quizId);
        if (upd.error) return N.say(msg, 'err', upd.error.message);
      } else {
        var ins = await sb.from('quizzes').insert(row).select('id').single();
        if (ins.error) return N.say(msg, 'err', ins.error.message);
        quizId = ins.data.id;
      }

      // Who takes it: the ticked sections (none when it's for one class).
      if (b.audience === 'secs' || b.id) {
        var secs = await sb.rpc('set_quiz_sections', { p_quiz_id: quizId, p_section_ids: b.audience === 'secs' ? b.section_ids : [] });
        if (secs.error) return N.say(msg, 'err', secs.error.message);
      }

      if (!b.has_attempts) {
        var qRows = b.questions.map(function (q, idx) {
          return {
            quiz_id: quizId,
            position: idx + 1,
            prompt: q.prompt.trim(),
            options: q.options.map(function (o) { return o.trim(); }),
            correct_index: Number(q.correct_index) || 0,
            topic_tag: (q.topic_tag || b.topic || 'General').trim(),
            explanation: (q.explanation || '').trim(),
            distractor_explanations: (q.distractor_explanations || ['', '', '', '']).map(function (d) { return String(d || '').trim(); }),
            points: Math.max(1, Number(q.points) || 100)
          };
        });
        // One call, one transaction: the old questions go only if the new ones are saved.
        var insQ = await sb.rpc('save_quiz_questions', { p_quiz_id: quizId, p_questions: qRows });
        if (insQ.error) return N.say(msg, 'err', insQ.error.message);
      }

      N.toast(targetStatus === 'live' ? 'Quiz is live for students!' : 'Quiz saved as draft');
      state.builder = newBuilderState();
      state.tab = 'list';
      await loadAll();
      render();
    });
  }

  // ---------------------------------------------------------------- events

  app.addEventListener('input', function (e) {
    var el = e.target, b = state.builder;
    if (!b) return;
    if (el.id === 'aiNotes') { b.ai_notes = el.value; return; }
    var f = el.getAttribute('data-qfield');
    if (f) {
      var parts = f.split(':'), idx = Number(parts[1]);
      b.questions[idx][parts[0]] = parts[0] === 'points' ? Number(el.value) || 100 : el.value;
      return;
    }
    var o = el.getAttribute('data-qopt');
    if (o) {
      var op = o.split(':');
      b.questions[Number(op[0])].options[Number(op[1])] = el.value;
      return;
    }
    var d = el.getAttribute('data-qdist');
    if (d) {
      var dp = d.split(':');
      b.questions[Number(dp[0])].distractor_explanations[Number(dp[1])] = el.value;
    }
  });

  async function handleNotesFile(file) {
    var msg = N.$('aiMsg');
    try {
      N.say(msg, '', 'Reading ' + file.name + '…');
      var text = await extractNotesFromFile(file);
      state.builder.ai_notes = text.slice(0, 18000);
      if (N.$('aiNotes')) N.$('aiNotes').value = state.builder.ai_notes;
      N.say(msg, 'good', 'Extracted ' + state.builder.ai_notes.length + ' characters from ' + file.name + '. Ready to generate.');
    } catch (err) {
      N.say(msg, 'err', err.message);
    }
  }

  ['dragenter', 'dragover'].forEach(function (ev) {
    app.addEventListener(ev, function (e) {
      var dz = e.target.closest('#notesDrop');
      if (dz) { e.preventDefault(); dz.classList.add('over'); }
    });
  });
  ['dragleave', 'drop'].forEach(function (ev) {
    app.addEventListener(ev, function (e) {
      var dz = e.target.closest('#notesDrop');
      if (dz) { e.preventDefault(); dz.classList.remove('over'); }
    });
  });
  app.addEventListener('drop', function (e) {
    var dz = e.target.closest('#notesDrop');
    if (dz && e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleNotesFile(e.dataTransfer.files[0]);
    }
  });

  app.addEventListener('change', async function (e) {
    var el = e.target;
    if (el.id === 'qzAudience') {
      syncBuilderMetaFromDOM();
      render();
      return;
    }
    if (el.hasAttribute('data-semall')) {
      Array.prototype.forEach.call(app.querySelectorAll('[data-secpick][data-sem="' + el.getAttribute('data-semall') + '"]'), function (c) { c.checked = el.checked; });
    }
    if (el.hasAttribute('data-secpick')) {
      var sem = el.getAttribute('data-sem'), boxes = app.querySelectorAll('[data-secpick][data-sem="' + sem + '"]');
      var semAll = app.querySelector('[data-semall="' + sem + '"]');
      if (semAll) semAll.checked = Array.prototype.every.call(boxes, function (c) { return c.checked; });
    }
    if (el.hasAttribute('data-semall') || el.hasAttribute('data-secpick')) {
      var n = app.querySelectorAll('[data-secpick]:checked').length;
      if (N.$('secPickCount')) N.$('secPickCount').textContent = secCountText(n);
      return;
    }
    if (el.id === 'notesFile' && el.files && el.files[0]) {
      await handleNotesFile(el.files[0]);
      el.value = '';
      return;
    }
    var cr = el.getAttribute('data-qcorrect');
    if (cr) {
      var cp = cr.split(':'), qi = Number(cp[0]), oi = Number(cp[1]);
      state.builder.questions[qi].correct_index = oi;
      var card = el.closest('.qz-qcard');
      if (card) {
        Array.prototype.forEach.call(card.querySelectorAll('.qz-opt-row'), function (r, i) {
          r.classList.toggle('is-right', i === oi);
        });
      }
    }
  });

  app.addEventListener('click', async function (e) {
    var b;
    if ((b = e.target.closest('[data-tab]'))) {
      e.preventDefault();
      cleanupLiveHost();
      syncBuilderMetaFromDOM();
      state.tab = b.getAttribute('data-tab');
      if (state.tab !== 'detail') state.detail = null;
      render();
      return;
    }
    if ((b = e.target.closest('[data-livehost]'))) {
      await openLiveHost(b.getAttribute('data-livehost'));
      return;
    }
    if ((b = e.target.closest('[data-ladv]')) && state.liveHost) {
      var action = b.getAttribute('data-ladv'), lqid = state.liveHost.quiz.id;
      await N.busy(b, 'Updating…', async function () {
        var r = await sb.rpc('quiz_live_advance', { p_quiz_id: lqid, p_action: action });
        if (r.error) return N.toast(r.error.message);
        if (state.liveHost && state.liveHost.channel) {
          state.liveHost.channel.send({ type: 'broadcast', event: 'sync', payload: r.data }).catch(function () {});
        }
        if (state.liveHost && r.data) {
          state.liveHost.quiz.status = r.data.status;
          state.liveHost.quiz.live_stage = r.data.live_stage;
        }
        await refreshLiveHost();
      });
      return;
    }
    if (e.target.closest('[data-newquiz]')) {
      state.builder = newBuilderState();
      state.tab = 'builder';
      render();
      return;
    }
    if ((b = e.target.closest('[data-smode]'))) {
      syncBuilderMetaFromDOM();
      state.builder.source_mode = b.getAttribute('data-smode');
      if (state.builder.source_mode === 'manual' && !state.builder.questions.length) {
        state.builder.questions.push(emptyQuestion());
      }
      render();
      return;
    }
    if (e.target.closest('#addQBtn')) {
      syncBuilderMetaFromDOM();
      state.builder.questions.push(emptyQuestion());
      render();
      return;
    }
    if ((b = e.target.closest('[data-qact]'))) {
      syncBuilderMetaFromDOM();
      var p = b.getAttribute('data-qact').split(':'), act = p[0], idx = Number(p[1]), list = state.builder.questions;
      if (act === 'del') { list.splice(idx, 1); render(); return; }
      if (act === 'up' && idx > 0) { var t = list[idx - 1]; list[idx - 1] = list[idx]; list[idx] = t; render(); return; }
      if (act === 'dn' && idx < list.length - 1) { var t2 = list[idx + 1]; list[idx + 1] = list[idx]; list[idx] = t2; render(); return; }
      if (act === 'regen') {
        await N.busy(b, 'Regenerating…', async function () {
          var r = await sb.functions.invoke('generate-quiz-questions', {
            body: { mode: 'remix', topic: state.builder.topic || state.builder.title, count: 1, existing_questions: [list[idx]] }
          });
          if (r.error || (r.data && r.data.error)) return N.toast((r.data && r.data.error) || r.error.message);
          if (r.data && r.data.questions && r.data.questions[0]) {
            list[idx] = r.data.questions[0];
            render();
            N.toast('Question regenerated');
          }
        });
      }
      return;
    }
    if (e.target.closest('#aiGenBtn')) {
      await runAIGenerate(e.target.closest('#aiGenBtn'));
      return;
    }
    if (e.target.closest('#saveDraftBtn')) {
      await saveQuiz('draft', e.target.closest('#saveDraftBtn'));
      return;
    }
    if (e.target.closest('#saveLiveBtn')) {
      await saveQuiz('live', e.target.closest('#saveLiveBtn'));
      return;
    }
    if ((b = e.target.closest('[data-open]'))) {
      await openQuizDetail(b.getAttribute('data-open'));
      return;
    }
    if ((b = e.target.closest('[data-edit]'))) {
      var qid = b.getAttribute('data-edit');
      var res = await Promise.all([
        must(sb.from('quizzes').select('*, quiz_sections(section_id), quiz_attempts(count)').eq('id', qid).single()),
        must(sb.from('quiz_questions').select('*').eq('quiz_id', qid).order('position'))
      ]);
      state.builder = mapQuizToBuilder(res[0].data, res[1].data, false);
      state.tab = 'builder';
      render();
      return;
    }
    if ((b = e.target.closest('[data-remix]'))) {
      var rqid = b.getAttribute('data-remix');
      await N.busy(b, 'Remixing…', async function () {
        var res = await Promise.all([
          must(sb.from('quizzes').select('*, quiz_sections(section_id)').eq('id', rqid).single()),
          must(sb.from('quiz_questions').select('*').eq('quiz_id', rqid).order('position'))
        ]);
        var origQ = res[0].data, origQs = res[1].data || [];
        if (!origQs.length) return N.toast('This quiz has no questions to remix.');
        var gen = await sb.functions.invoke('generate-quiz-questions', {
          body: {
            mode: 'remix',
            topic: origQ.topic || origQ.title,
            count: Math.min(25, origQs.length),
            existing_questions: origQs.map(function (x) { return { prompt: x.prompt, topic_tag: x.topic_tag, options: x.options }; })
          }
        });
        if (gen.error || (gen.data && gen.data.error)) {
          return N.toast((gen.data && gen.data.error) || gen.error.message);
        }
        state.builder = mapQuizToBuilder(origQ, (gen.data && gen.data.questions) || [], true);
        state.tab = 'builder';
        render();
        N.toast('Remixed ' + state.builder.questions.length + ' fresh questions — review before publishing');
      });
      return;
    }
    if ((b = e.target.closest('[data-status]'))) {
      var sp = b.getAttribute('data-status').split(':');
      await N.busy(b, 'Updating…', async function () {
        var r = await sb.from('quizzes').update({ status: sp[1] }).eq('id', sp[0]);
        if (r.error) return N.toast(r.error.message);
        N.toast(sp[1] === 'live' ? 'Quiz is live' : 'Quiz closed');
        await loadAll();
        if (state.tab === 'detail' && state.detail && state.detail.quiz.id === sp[0]) {
          await openQuizDetail(sp[0]);
        } else {
          render();
        }
      });
      return;
    }
    if ((b = e.target.closest('[data-delquiz]'))) {
      if (!confirm('Delete this quiz and all its attempts? This cannot be undone.')) return;
      await N.busy(b, 'Deleting…', async function () {
        var r = await sb.from('quizzes').delete().eq('id', b.getAttribute('data-delquiz'));
        if (r.error) return N.toast(r.error.message);
        N.toast('Quiz deleted');
        await loadAll();
        render();
      });
      return;
    }
    if ((b = e.target.closest('[data-rfilter]'))) {
      state.retryFilter = b.getAttribute('data-rfilter');
      render();
      return;
    }
    if ((b = e.target.closest('[data-rdecide]'))) {
      var dp = b.getAttribute('data-rdecide').split(':'), decision = dp[0], reqId = dp[1];
      var noteEl = app.querySelector('[data-rnote="' + reqId + '"]');
      var note = noteEl ? noteEl.value.trim() : null;
      await N.busy(b, decision === 'approved' ? 'Approving…' : 'Rejecting…', async function () {
        var r = await sb.rpc('approve_or_reject_quiz_retry', {
          p_request_id: reqId,
          p_decision: decision,
          p_review_note: note || null
        });
        if (r.error) return N.say(N.$('retryMsg'), 'err', r.error.message);
        N.toast(decision === 'approved' ? 'Retry approved — student can start a new attempt' : 'Retry rejected');
        await loadAll();
        render();
      });
      return;
    }
    if (e.target.closest('#genDebriefBtn') && state.detail) {
      var dbBtn = e.target.closest('#genDebriefBtn'), dMsg = N.$('debriefMsg');
      await N.busy(dbBtn, 'Analyzing…', async function () {
        N.say(dMsg, '', 'Building 60-Second Next-Class Debrief…');
        var r = await sb.functions.invoke('generate-quiz-debrief', {
          body: { quiz_id: state.detail.quiz.id, force: dbBtn.getAttribute('data-force') === '1' }
        });
        if (r.error || (r.data && r.data.error)) {
          return N.say(dMsg, 'err', (r.data && r.data.error) || r.error.message);
        }
        await openQuizDetail(state.detail.quiz.id);
      });
      return;
    }
    if ((b = e.target.closest('[data-drill]')) && state.detail) {
      var drp = b.getAttribute('data-drill').split(':'), attId = drp[0], stuId = drp[1];
      await N.busy(b, 'Loading…', async function () {
        var res = await Promise.all([
          must(sb.rpc('student_quiz_weak_areas', { p_quiz_id: state.detail.quiz.id, p_student_id: stuId })),
          must(sb.rpc('get_quiz_attempt_review', { p_attempt_id: attId }))
        ]);
        state.drill = { weakAreas: res[0].data || [], review: res[1].data };
        render();
        var el = N.$('drillPanel');
        if (el) el.scrollIntoView({ behavior: 'smooth' });
      });
      return;
    }
    if (e.target.closest('#closeDrillBtn')) {
      state.drill = null;
      render();
    }
  });

  await loadAll();
  if (!state.schemaMissing && N.param('quiz')) {
    await openQuizDetail(N.param('quiz'));
  } else {
    render();
  }
})();
