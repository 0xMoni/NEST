/* Student ATS Resume Scorer:
   - Upload PDF/TXT/MD or paste text + optional Target Job Description
   - Server-side Groq/Gemini analysis via review-resume Edge Function
   - ATS gauge, 4 sub-metrics, LPA projection, Top 1% SVG benchmark comparison,
     Strengths & Loopholes, Power Vocabulary + Google X-Y-Z rewrites,
     persistent 48-Hour Action Checklist, Print / Save PDF, and Review History. */
(async function () {
  'use strict';
  var N = NEST, sb = N.sb, esc = N.esc;
  var me = await N.requireRole('student');
  var app = N.shell(me, {
    active: 'resume',
    title: 'ATS Resume Scorer',
    sub: 'Score your resume for ATS parsability, placement bracket potential, X-Y-Z bullet rewrites, and a 48-hour action checklist.'
  });

  var ROLE_CHIPS = [
    'Full Stack Developer',
    'Frontend Engineer (React / Next.js)',
    'Backend Engineer (Python / Java / Node)',
    'Cloud & DevOps Engineer',
    'AI / ML & Data Science Engineer',
    'Product Engineering Intern'
  ];

  var SAMPLE_RESUME = [
    'ROHAN SHARMA',
    'Bengaluru, India | rohan.sharma@gmail.com | +91 9876543210 | github.com/rohansharma',
    '',
    'CAREER OBJECTIVE',
    'Hardworking and passionate 5th semester Computer Science student looking for an entry-level software engineering internship in a challenging environment to utilize my technical skills and learn new technologies.',
    '',
    'EDUCATION',
    '- East Point College of Engineering & Technology, Bengaluru',
    '  B.E. in Computer Science & Engineering (2023 - 2027) | CGPA: 7.9 / 10.0',
    '',
    'TECHNICAL SKILLS',
    '- Programming: Java, Python, C++, JavaScript',
    '- Web Technologies: React, HTML5, CSS3, Node.js, Express',
    '- Databases: MySQL, MongoDB | Tools: Git, VS Code, Postman',
    '',
    'PROJECTS',
    '- Online Book Store Website',
    '  - Built an online bookstore web application using React.js and Node.js.',
    '  - Designed the user login page, product catalog, and shopping cart UI.',
    '  - Worked on storing book details in MongoDB.',
    '- Student Attendance Portal',
    '  - Helped create a college attendance management website using HTML, CSS, JS, and SQL.',
    '  - Implemented basic CRUD operations for student records.',
    '',
    'ACTIVITIES',
    '- Member of College Coding Club | Participated in Intra-college Hackathon 2025'
  ].join('\n');

  var state = {
    schemaMissing: false,
    tab: 'upload',
    file: null,
    text: '',
    role: 'Full Stack Developer',
    jd: '',
    loading: false,
    history: [],
    activeRow: null,    // { id, resume_title, target_role, overall_score, score_badge, review_data, checklist_state, created_at }
    checked: {},
    error: ''
  };

  var pdfLoader = null;
  function loadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve();
    if (pdfLoader) return pdfLoader;
    return (pdfLoader = new Promise(function (ok, fail) {
      var s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
      s.async = true;
      s.onload = function () {
        if (window.pdfjsLib) {
          window.pdfjsLib.GlobalWorkerOptions.workerSrc =
            'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
          ok();
        } else {
          pdfLoader = null;
          fail(new Error('Could not initialize PDF reader.'));
        }
      };
      s.onerror = function () {
        pdfLoader = null;
        fail(new Error('Could not load PDF reader library. Check your connection or paste text instead.'));
      };
      document.head.appendChild(s);
    }));
  }

  function cleanExtractedText(raw) {
    var lig = { '\uFB00': 'ff', '\uFB01': 'fi', '\uFB02': 'fl', '\uFB03': 'ffi', '\uFB04': 'ffl', '\uFB05': 'ft', '\uFB06': 'st' };
    return String(raw || '')
      .replace(/[\uFB00-\uFB06]/g, function (m) { return lig[m] || m; })
      .replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g, function (m) { return m.length === 2 ? m : ''; })
      .replace(/[\uE000-\uF8FF]/g, ' ')
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  async function extractTextFromFile(file) {
    if (!file) throw new Error('Select a resume file first.');
    if (file.size > 10 * 1024 * 1024) throw new Error('Resume file must be under 10 MB.');
    var name = file.name.toLowerCase();
    if (/\.pdf$/.test(name)) {
      await loadPdfJs();
      var pdf = await window.pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
      var pages = [];
      for (var i = 1; i <= Math.min(pdf.numPages, 15); i++) {
        var page = await pdf.getPage(i);
        var tc = await page.getTextContent();
        var lines = [], cur = [], lastY = null;
        for (var j = 0; j < tc.items.length; j++) {
          var it = tc.items[j];
          var txt = it.str || '';
          var y = it.transform && it.transform.length >= 6 ? it.transform[5] : lastY;
          if (lastY !== null && y !== null && Math.abs(y - lastY) > 2.5 && cur.length) {
            lines.push(cur.join(' '));
            cur = [];
          }
          if (txt) cur.push(txt);
          if (it.hasEOL && cur.length) {
            lines.push(cur.join(' '));
            cur = [];
            lastY = null;
          } else if (y !== null) {
            lastY = y;
          }
        }
        if (cur.length) lines.push(cur.join(' '));
        pages.push(lines.join('\n'));
      }
      return cleanExtractedText(pages.join('\n'));
    }
    if (/\.(txt|md)$/i.test(name)) {
      return cleanExtractedText(await file.text());
    }
    throw new Error('Upload a .pdf, .txt, or .md resume file.');
  }

  async function extractEdgeError(res) {
    if (res && res.data && res.data.error) return { status: 200, message: res.data.error };
    var err = res && res.error;
    if (!err) return null;
    var status = err.context && typeof err.context.status === 'number' ? err.context.status : 0;
    if (err.context && typeof err.context.clone === 'function') {
      try {
        var cloned = err.context.clone();
        var bodyTxt = await cloned.text();
        try {
          var parsed = JSON.parse(bodyTxt);
          if (parsed && (parsed.error || parsed.message)) {
            return { status: status, message: parsed.error || parsed.message };
          }
        } catch (_e) { /* plain text fallback */ }
        if (bodyTxt && bodyTxt.trim()) return { status: status, message: bodyTxt.trim().slice(0, 300) };
      } catch (_e2) { /* fall through */ }
    }
    return { status: status, message: err.message || 'Analysis failed.' };
  }

  async function loadHistory() {
    var r = await sb.from('ai_resume_reviews')
      .select('id, resume_title, target_role, overall_score, score_badge, review_data, checklist_state, created_at')
      .eq('student_id', me.id)
      .order('created_at', { ascending: false })
      .limit(25);
    if (r.error) {
      if (N.isSchemaMissing(r.error)) { state.schemaMissing = true; state.history = []; return; }
      throw new Error(r.error.message);
    }
    state.schemaMissing = false;
    state.history = r.data || [];
  }

  function openSavedReview(row) {
    state.activeRow = row;
    state.checked = Object.assign({}, (row && row.checklist_state) || {});
    state.error = '';
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function scoreColor(score) {
    if (score >= 80) return 'var(--ok)';
    if (score >= 65) return 'var(--gold)';
    if (score >= 50) return 'var(--watch)';
    return 'var(--risk)';
  }

  function scorePillClass(score) {
    if (score >= 80) return 'ok';
    if (score >= 60) return 'watch';
    return 'risk';
  }

  function gapPillClass(sev) {
    var s = String(sev || '').toLowerCase();
    if (s === 'critical' || s === 'high') return 'risk';
    if (s === 'strong' || s === 'low') return 'ok';
    return 'watch';
  }

  function renderMetricCard(title, m) {
    m = m || {};
    var s = Math.max(0, Math.min(100, Number(m.score || 0)));
    return '<div class="rs-metric-card">' +
      '<div class="rs-metric-top"><span>' + esc(title) + '</span><b>' + s + '%</b></div>' +
      '<div class="rs-progress"><div class="rs-progress-bar" style="width:' + s + '%;background:' + scoreColor(s) + '"></div></div>' +
      '<p class="dim" style="font-size:13.5px;margin:0;line-height:1.45">' + esc(m.feedback || '') + '</p>' +
    '</div>';
  }

  function renderHistoryCard() {
    if (!state.history.length) return '';
    return '<section class="card no-print">' +
      '<div class="card-head"><div><h2>Past ATS Reviews</h2><span class="aside">Track how your score improves across edits</span></div>' +
      '<span class="dim">' + state.history.length + ' saved</span></div>' +
      '<ul class="list">' + state.history.map(function (h) {
        var isCur = state.activeRow && state.activeRow.id === h.id;
        return '<li><div class="list-row">' +
          '<div>' +
            '<div class="title-line">' + esc(h.resume_title) + ' ' +
              '<span class="pill ' + scorePillClass(h.overall_score) + '">' + Number(h.overall_score) + '/100 · ' + esc(h.score_badge) + '</span>' +
              (isCur ? ' <span class="pill muted">Viewing</span>' : '') +
            '</div>' +
            '<span class="meta-line">' + esc(h.target_role) + ' · ' + esc(N.fmtDateTime(h.created_at)) + '</span>' +
          '</div>' +
          '<div class="row">' +
            '<button type="button" class="btn sm primary" data-openrev="' + esc(h.id) + '">Open report</button>' +
            '<button type="button" class="btn sm danger" data-delrev="' + esc(h.id) + '">Delete</button>' +
          '</div>' +
        '</div></li>';
      }).join('') + '</ul>' +
    '</section>';
  }

  function renderInputView() {
    var formCard = '<section class="card">' +
      '<div class="card-head"><div><h2>Upload or Paste Your Resume</h2>' +
        '<span class="aside">Server-side ATS evaluation · 5 reviews/day limit</span></div></div>' +
      '<div class="rs-tabs" role="tablist">' +
        '<button type="button" class="rs-tab ' + (state.tab === 'upload' ? 'active' : '') + '" id="tabUpload">Upload Document (PDF / TXT)</button>' +
        '<button type="button" class="rs-tab ' + (state.tab === 'paste' ? 'active' : '') + '" id="tabPaste">Paste Resume Text</button>' +
      '</div>' +
      (state.tab === 'upload'
        ? (!state.file
            ? '<div class="rs-drop" id="drop" tabindex="0" role="button" aria-label="Choose or drop resume file">' +
                '<p class="rs-drop-title">Click to browse or drag &amp; drop your resume</p>' +
                '<p class="rs-drop-sub">Supports .pdf, .txt, and .md (text extracted cleanly in your browser)</p>' +
                '<input type="file" id="fileInput" accept=".pdf,.txt,.md" hidden>' +
              '</div>'
            : '<div class="rs-file-preview">' +
                '<span class="rs-file-name">' + esc(state.file.name) + ' <span class="dim">(' + (state.file.size / 1024).toFixed(1) + ' KB)</span></span>' +
                '<button type="button" class="btn sm" id="removeFile">Remove</button>' +
              '</div>')
        : '<label class="field">Resume text' +
            '<textarea class="rs-textarea" id="resumeText" placeholder="Paste your full resume content (Education, Skills, Projects, Internships, Links)…">' + esc(state.text) + '</textarea>' +
          '</label>') +
      '<div class="rs-role-box">' +
        '<label class="field">Target Role / Placement Track' +
          '<input type="text" id="targetRole" maxlength="120" value="' + esc(state.role) + '" placeholder="e.g. Full Stack Developer, Backend Engineer…">' +
        '</label>' +
        '<div class="rs-chips">' + ROLE_CHIPS.map(function (c) {
          return '<button type="button" class="rs-chip ' + (state.role === c ? 'active' : '') + '" data-chip="' + esc(c) + '">' + esc(c) + '</button>';
        }).join('') + '</div>' +
      '</div>' +
      '<details class="rs-jd-details"' + (state.jd ? ' open' : '') + '>' +
        '<summary>Optional: Paste a target Job Description to check keyword match</summary>' +
        '<textarea id="jobDesc" rows="3" maxlength="4000" style="width:100%" placeholder="Paste key requirements from a company JD you are applying to…">' + esc(state.jd) + '</textarea>' +
      '</details>' +
      '<div class="rs-actions">' +
        '<div class="row">' +
          '<button type="button" class="btn primary" id="runBtn"' + (state.loading ? ' disabled' : '') + '>' +
            (state.loading ? 'Analyzing resume…' : 'Run ATS Review') +
          '</button>' +
          '<button type="button" class="btn" id="sampleBtn"' + (state.loading ? ' disabled' : '') + '>Try Sample Resume</button>' +
        '</div>' +
      '</div>' +
      '<p class="msg' + (state.error ? ' err' : '') + '" id="rsMsg" role="status">' + esc(state.error) + '</p>' +
    '</section>';

    return '<div class="rs-wrap">' + formCard + renderHistoryCard() + '</div>';
  }

  function renderReportView() {
    var row = state.activeRow, r = row.review_data || {};
    var score = Math.max(0, Math.min(100, Number(r.overall_score != null ? r.overall_score : row.overall_score || 0)));
    var m = r.metrics || {};
    var pkg = r.package_prediction || {};
    var w = r.word_analysis || {};
    var tasks = r.action_checklist || [];
    var doneCount = tasks.filter(function (_, i) { return !!state.checked[i]; }).length;
    var chkPct = tasks.length ? Math.round((doneCount / tasks.length) * 100) : 0;

    var hero = '<section class="card rs-hero">' +
      '<div class="rs-gauge-box">' +
        '<div class="rs-gauge" style="background:conic-gradient(' + scoreColor(score) + ' ' + (score * 3.6) + 'deg, var(--surface-3) 0deg)">' +
          '<div class="rs-gauge-inner">' +
            '<span class="rs-score">' + score + '</span>' +
            '<span class="rs-score-max">/ 100</span>' +
          '</div>' +
        '</div>' +
        '<span class="pill ' + scorePillClass(score) + '">' + esc(r.score_badge || row.score_badge || 'Reviewed') + '</span>' +
      '</div>' +
      '<div style="display:grid;gap:8px">' +
        '<span class="eyebrow">' + esc(r.candidate_name || me.full_name) + ' · ' + esc(r.target_role || row.target_role) + ' · ' + esc(N.fmtDateTime(row.created_at)) + '</span>' +
        '<h2 style="margin:0;font-family:var(--head);font-size:24px">' +
          (score >= 80 ? 'Top-Tier Competitive Profile' : score >= 65 ? 'Strong Foundation with Clear Upgrades' : 'Promising Base — Close Key ATS Gaps') +
        '</h2>' +
        '<p class="dim" style="line-height:1.55;margin:0">' + esc(r.summary_critique || '') + '</p>' +
        '<div class="row no-print" style="margin-top:8px">' +
          '<button type="button" class="btn sm primary" id="printBtn">Print / Save PDF</button>' +
          '<button type="button" class="btn sm" id="againBtn">Analyze Another Resume</button>' +
        '</div>' +
      '</div>' +
    '</section>';

    var metricsGrid = '<section class="rs-metrics">' +
      renderMetricCard('ATS Parsability & Format', m.ats_formatting) +
      renderMetricCard('Content & Engineering Depth', m.content_impact) +
      renderMetricCard('Keyword Depth & Match', m.keyword_depth) +
      renderMetricCard('Quantified Results & Metrics', m.quantified_results) +
    '</section>';

    var au = r.audit || null;
    var auditCard = !au ? '' : (function () {
      var lk = au.links || {};
      var linkChecks = [
        ['Email', lk.email],
        ['Phone', lk.phone],
        ['GitHub', lk.github],
        ['LinkedIn', lk.linkedin],
        ['Live Demo', lk.live_demo]
      ];
      return '<section class="card">' +
        '<div class="card-head"><div><h2>Verified ATS Signal &amp; Keyword Audit</h2>' +
          '<span class="aside">' + esc(au.scoring_formula || 'Hybrid parser + AI rubric') + '</span></div>' +
          '<span class="pill muted">Parser Verified</span></div>' +
        '<div class="rs-audit-grid">' +
          '<div class="rs-audit-box"><span class="eyebrow">Resume Length</span>' +
            '<b>' + Number(au.word_count || 0) + ' words</b>' +
            '<span class="meta-line" style="margin:0">' + esc(au.length_verdict || '') + '</span></div>' +
          '<div class="rs-audit-box"><span class="eyebrow">Standard Sections</span>' +
            '<b>' + Number(au.sections_found || 0) + ' / 4 detected</b>' +
            '<span class="meta-line" style="margin:0">Education, Skills, Projects, Achievements</span></div>' +
          '<div class="rs-audit-box"><span class="eyebrow">Quantified Bullets</span>' +
            '<b>' + Number(au.bullets_quantified || 0) + ' / ' + Number(au.bullets_total || 0) + ' bullets (' + Number(au.quantified_pct || 0) + '%)</b>' +
            '<span class="meta-line" style="margin:0">' + (au.bullets_quantified ? 'Measured impact found' : 'No benchmark numbers detected yet') + '</span></div>' +
          '<div class="rs-audit-box"><span class="eyebrow">Contact &amp; Proof Links</span>' +
            '<div class="rs-kw-list">' + linkChecks.map(function (lc) {
              return '<span class="pill ' + (lc[1] ? 'ok' : 'risk') + '">' + esc(lc[0]) + (lc[1] ? ' ✓' : ' ✗') + '</span>';
            }).join('') + '</div></div>' +
        '</div>' +
        '<div class="rs-kw-wrap">' +
          '<div><span class="eyebrow" style="display:block;margin-bottom:6px">Matched ' + (au.jd_mode ? 'Job Description + Track' : 'Track') + ' Keywords (' + Number(au.keyword_match_pct || 0) + '%)</span>' +
            '<div class="rs-kw-list">' + ((au.matched_keywords && au.matched_keywords.length)
              ? au.matched_keywords.map(function (k) { return '<span class="pill ok">' + esc(k) + '</span>'; }).join('')
              : '<span class="dim">None matched from track taxonomy.</span>') + '</div></div>' +
          '<div><span class="eyebrow" style="display:block;margin-bottom:6px">Missing Keywords (Add Only Genuine Skills You Know)</span>' +
            '<div class="rs-kw-list">' + ((au.missing_keywords && au.missing_keywords.length)
              ? au.missing_keywords.map(function (k) { return '<span class="pill watch">' + esc(k) + '</span>'; }).join('')
              : '<span class="pill ok">All core track keywords covered</span>') + '</div></div>' +
        '</div>' +
      '</section>';
    })();

    var pkgCard = '<section class="card">' +
      '<div class="card-head"><div><h2>Market Placement Package Potential</h2>' +
        '<span class="aside">Indicative Indian campus CTC range based on project complexity &amp; proof</span></div></div>' +
      '<div class="rs-pkg-grid">' +
        '<div class="rs-pkg-current">' +
          '<span class="eyebrow">Current Placement Bracket</span>' +
          '<div class="rs-pkg-amount">' + esc(pkg.current_bracket || '₹5.0 – ₹7.5 LPA') + '</div>' +
          '<div class="dim"><b>Target Tier:</b> ' + esc(pkg.current_tier || '') + '</div>' +
          '<p style="font-size:14px;line-height:1.5;margin:0">' + esc(pkg.current_rationale || '') + '</p>' +
        '</div>' +
        '<div class="rs-pkg-potential">' +
          '<span class="eyebrow" style="color:var(--ok)">Potential Unlocked Bracket</span>' +
          '<div class="rs-pkg-amount green">' + esc(pkg.potential_bracket || '₹12.0 – ₹18.0 LPA') + '</div>' +
          '<div class="dim"><b>Target Tier:</b> ' + esc(pkg.potential_tier || '') + '</div>' +
          '<p style="font-size:13.5px;font-weight:700;margin:2px 0 0">Unlock steps:</p>' +
          '<ul style="padding-left:18px;margin:0;font-size:14px;line-height:1.5">' +
            (pkg.unlock_requirements || []).map(function (req) { return '<li>' + esc(req) + '</li>'; }).join('') +
          '</ul>' +
        '</div>' +
      '</div>' +
    '</section>';

    var benchCard = '<section class="card">' +
      '<div class="card-head"><div><h2>Visual Comparison: Average College Resume vs Top 1% Benchmark</h2>' +
        '<span class="aside">Why single-column layout and proof links beat typical templates</span></div></div>' +
      '<div class="rs-img-grid">' +
        '<div class="rs-img-card"><b style="font-family:var(--head);font-size:13.5px">Typical Average College Resume</b>' +
          '<div class="rs-img-wrap"><img src="../assets/resume-average.svg" alt="Average college resume highlighting common ATS parsing red flags"></div></div>' +
        '<div class="rs-img-card"><b style="font-family:var(--head);font-size:13.5px;color:var(--ok)">Top 1% Market Benchmark</b>' +
          '<div class="rs-img-wrap"><img src="../assets/resume-benchmark.svg" alt="Top 1% single-column ATS resume with X-Y-Z metrics and verified links"></div></div>' +
      '</div>' +
      (r.market_comparison && r.market_comparison.length
        ? '<div class="table-wrap" style="margin-top:16px"><table class="data compact"><thead><tr><th>Aspect</th><th>Your Resume</th><th>Top 1% Standard</th><th>Gap</th></tr></thead><tbody>' +
          r.market_comparison.map(function (c) {
            return '<tr><td class="subj">' + esc(c.aspect) + '</td><td class="dim">' + esc(c.your_resume) + '</td>' +
              '<td>' + esc(c.top_1_percent_standard) + '</td>' +
              '<td><span class="pill ' + gapPillClass(c.gap_severity) + '">' + esc(c.gap_severity) + '</span></td></tr>';
          }).join('') + '</tbody></table></div>'
        : '') +
    '</section>';

    var strengthsLoopholes = '<div class="rs-two-col">' +
      '<section class="card"><div class="card-head"><h2>Strong Points &amp; Competitive Edges</h2></div>' +
        ((r.strong_points && r.strong_points.length)
          ? r.strong_points.map(function (sp) {
              return '<div class="rs-item"><div class="list-row"><b>' + esc(sp.title) + '</b><span class="pill ok">' + esc(sp.tag) + '</span></div>' +
                '<p class="dim" style="font-size:14px;margin:6px 0 0;line-height:1.45">' + esc(sp.description) + '</p></div>';
            }).join('')
          : '<p class="empty">None highlighted yet.</p>') +
      '</section>' +
      '<section class="card"><div class="card-head"><h2>Loopholes &amp; Missing Scope</h2></div>' +
        ((r.loopholes && r.loopholes.length)
          ? r.loopholes.map(function (lh) {
              return '<div class="rs-item"><div class="list-row"><b>' + esc(lh.loophole) + '</b><span class="pill risk">Loophole</span></div>' +
                '<p class="dim" style="font-size:14px;margin:6px 0 0;line-height:1.45"><b>Why flagged:</b> ' + esc(lh.why_it_matters) + '</p>' +
                '<div class="rs-fix-box"><b>Fix:</b> ' + esc(lh.how_to_fix) + '</div></div>';
            }).join('')
          : '<p class="empty">No major loopholes flagged.</p>') +
      '</section>' +
    '</div>';

    var vocabCard = '<section class="card">' +
      '<div class="card-head"><div><h2>Power Vocabulary &amp; Google X-Y-Z Bullet Rewrites</h2>' +
        '<span class="aside">Accomplished [X], measured by [Y], by doing [Z]</span></div></div>' +
      ((w.overused_buzzwords && w.overused_buzzwords.length)
        ? '<div><span class="eyebrow">Passive / Overused Words Detected</span>' +
          '<div class="rs-buzzwords">' + w.overused_buzzwords.map(function (bw) {
            return '<span class="rs-buzzword">' + esc(bw) + '</span>';
          }).join('') + '</div></div>'
        : '') +
      ((w.power_replacements && w.power_replacements.length)
        ? '<div class="table-wrap" style="margin-bottom:18px"><table class="data compact"><thead><tr><th>Weak Phrase</th><th>Stronger Verb</th><th>Usage Example</th></tr></thead><tbody>' +
          w.power_replacements.map(function (pr) {
            return '<tr><td class="dim">' + esc(pr.weak_word) + '</td><td style="font-weight:700;color:var(--ok)">' + esc(pr.powerful_replacement) + '</td>' +
              '<td>' + esc(pr.usage_example) + '</td></tr>';
          }).join('') + '</tbody></table></div>'
        : '') +
      ((w.bullet_rewrites && w.bullet_rewrites.length)
        ? '<div><span class="eyebrow" style="display:block;margin-bottom:10px">Bullet Point Transformations</span>' +
          w.bullet_rewrites.map(function (rw) {
            return '<div class="rs-rewrite-card">' +
              '<div class="rs-rewrite-row"><b style="color:var(--risk);font-size:12px">ORIGINAL</b><span class="dim">“' + esc(rw.original_bullet) + '”</span></div>' +
              '<div class="rs-rewrite-row"><b style="color:var(--ok);font-size:12px">REWRITTEN</b><span style="font-weight:600">“' + esc(rw.rewritten_bullet) + '”</span></div>' +
              '<div class="meta-line" style="border-top:1px solid var(--border);padding-top:8px;margin-top:2px"><b>' + esc(rw.formula_applied) + ':</b> ' + esc(rw.why_it_wins) + '</div>' +
            '</div>';
          }).join('') + '</div>'
        : '<p class="empty">No bullet rewrites returned.</p>') +
    '</section>';

    var improveCard = '<section class="card">' +
      '<div class="card-head"><div><h2>Section-by-Section Improvement Plan</h2>' +
        '<span class="aside">Concrete upgrades per section</span></div></div>' +
      ((r.improvement_areas && r.improvement_areas.length)
        ? r.improvement_areas.map(function (ia) {
            return '<div class="rs-item"><b>' + esc(ia.section) + '</b>' +
              '<p style="font-size:14px;margin:4px 0;color:var(--risk)"><b>Issue:</b> ' + esc(ia.critique) + '</p>' +
              '<p style="font-size:14px;margin:0;color:var(--ok)"><b>Action Plan:</b> ' + esc(ia.action_plan) + '</p></div>';
          }).join('')
        : '<p class="empty">No section issues noted.</p>') +
    '</section>';

    var checklistCard = '<section class="card">' +
      '<div class="card-head"><div><h2>48-Hour Action Checklist</h2>' +
        '<span class="aside">Progress saves automatically to your review</span></div>' +
        '<span class="pill ' + (chkPct === 100 ? 'ok' : 'muted') + '" id="chkPill">' + doneCount + ' of ' + tasks.length + ' done (' + chkPct + '%)</span></div>' +
      '<div class="rs-progress" style="height:8px;margin-bottom:14px"><div class="rs-progress-bar" id="chkBar" style="width:' + chkPct + '%;background:var(--ok)"></div></div>' +
      '<div>' + tasks.map(function (t, i) {
        var done = !!state.checked[i];
        return '<label class="rs-check-item">' +
          '<input type="checkbox" data-check="' + i + '"' + (done ? ' checked' : '') + '>' +
          '<span class="' + (done ? 'rs-check-done' : '') + '">' + esc(t) + '</span>' +
        '</label>';
      }).join('') + '</div>' +
    '</section>';

    var motiveCard = '<section class="rs-motivation">' +
      '<span class="eyebrow" style="color:var(--gold)">Mentor Note</span>' +
      '<p style="font-size:17px;font-style:italic;line-height:1.55;margin:0">“' + esc(r.motivation_boost || '') + '”</p>' +
    '</section>';

    return '<div class="rs-wrap rs-report">' +
      hero + metricsGrid + auditCard + pkgCard + benchCard + strengthsLoopholes + vocabCard + improveCard + checklistCard + motiveCard + renderHistoryCard() +
    '</div>';
  }

  function render() {
    if (state.schemaMissing) {
      app.innerHTML = '<section class="card"><div class="card-head"><h2>ATS Resume Scorer not activated yet</h2></div>' +
        '<p class="dim">Your department has not applied the <code>20261206000000_ai_resumes.sql</code> migration and <code>review-resume</code> Edge Function on this Supabase database yet.</p></section>';
      return;
    }
    app.innerHTML = state.activeRow ? renderReportView() : renderInputView();
  }

  // ---------------------------------------------------------------- events (delegated cleanly once on app)

  app.addEventListener('input', function (e) {
    if (e.target.id === 'resumeText') state.text = e.target.value;
    else if (e.target.id === 'targetRole') state.role = e.target.value;
    else if (e.target.id === 'jobDesc') state.jd = e.target.value;
  });

  app.addEventListener('change', async function (e) {
    var el = e.target;
    if (el.id === 'fileInput' && el.files && el.files[0]) {
      state.file = el.files[0];
      state.error = '';
      render();
      return;
    }
    var idx = el.getAttribute('data-check');
    if (idx !== null && state.activeRow) {
      state.checked[idx] = !!el.checked;
      state.activeRow.checklist_state = Object.assign({}, state.checked);
      var span = el.parentNode && el.parentNode.querySelector('span');
      if (span) span.classList.toggle('rs-check-done', !!el.checked);

      var tasks = (state.activeRow.review_data && state.activeRow.review_data.action_checklist) || [];
      var doneCount = tasks.filter(function (_, i) { return !!state.checked[i]; }).length;
      var pct = tasks.length ? Math.round((doneCount / tasks.length) * 100) : 0;
      if (N.$('chkPill')) N.$('chkPill').textContent = doneCount + ' of ' + tasks.length + ' done (' + pct + '%)';
      if (N.$('chkBar')) N.$('chkBar').style.width = pct + '%';

      var upd = await sb.from('ai_resume_reviews').update({ checklist_state: state.checked }).eq('id', state.activeRow.id);
      if (upd.error) N.toast(upd.error.message);
    }
  });

  ['dragenter', 'dragover'].forEach(function (ev) {
    app.addEventListener(ev, function (e) {
      var dz = e.target.closest('#drop');
      if (dz) { e.preventDefault(); dz.classList.add('over'); }
    });
  });
  ['dragleave', 'drop'].forEach(function (ev) {
    app.addEventListener(ev, function (e) {
      var dz = e.target.closest('#drop');
      if (dz) { e.preventDefault(); dz.classList.remove('over'); }
    });
  });
  app.addEventListener('drop', function (e) {
    var dz = e.target.closest('#drop');
    if (dz && e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
      state.file = e.dataTransfer.files[0];
      state.error = '';
      render();
    }
  });

  app.addEventListener('keydown', function (e) {
    if (e.target.id === 'drop' && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      if (N.$('fileInput')) N.$('fileInput').click();
    }
  });

  app.addEventListener('click', async function (e) {
    var b;
    if (e.target.closest('#tabUpload')) { state.tab = 'upload'; state.error = ''; render(); return; }
    if (e.target.closest('#tabPaste')) { state.tab = 'paste'; state.error = ''; render(); return; }
    if (e.target.closest('#drop') && N.$('fileInput')) { N.$('fileInput').click(); return; }
    if (e.target.closest('#removeFile')) { state.file = null; state.error = ''; render(); return; }
    if ((b = e.target.closest('[data-chip]'))) { state.role = b.getAttribute('data-chip'); render(); return; }
    if (e.target.closest('#sampleBtn')) {
      state.tab = 'paste';
      state.text = SAMPLE_RESUME;
      state.role = 'Full Stack Developer';
      state.error = '';
      render();
      return;
    }
    if (e.target.closest('#printBtn')) { window.print(); return; }
    if (e.target.closest('#againBtn')) { state.activeRow = null; state.error = ''; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }

    if ((b = e.target.closest('[data-openrev]'))) {
      var rid = b.getAttribute('data-openrev');
      var row = state.history.find(function (x) { return x.id === rid; });
      if (row) openSavedReview(row);
      return;
    }

    if ((b = e.target.closest('[data-delrev]'))) {
      var did = b.getAttribute('data-delrev');
      if (!confirm('Delete this saved resume review?')) return;
      await N.busy(b, 'Deleting…', async function () {
        var r = await sb.from('ai_resume_reviews').delete().eq('id', did);
        if (r.error) return N.toast(r.error.message);
        state.history = state.history.filter(function (x) { return x.id !== did; });
        if (state.activeRow && state.activeRow.id === did) state.activeRow = null;
        N.toast('Review deleted');
        render();
      });
      return;
    }

    if (e.target.closest('#runBtn')) {
      var runBtn = e.target.closest('#runBtn');
      state.error = '';
      if (state.tab === 'upload' && !state.file) {
        state.error = 'Choose a resume PDF/TXT file or switch to Paste Resume Text.';
        render();
        return;
      }
      if (state.tab === 'paste' && (!state.text || state.text.trim().length < 50)) {
        state.error = 'Paste at least 50 characters of your resume.';
        render();
        return;
      }

      await N.busy(runBtn, 'Analyzing resume…', async function () {
        state.loading = true;
        try {
          var resumeText = state.tab === 'upload' ? await extractTextFromFile(state.file) : state.text;
          if (!resumeText || resumeText.trim().length < 50) {
            throw new Error('Could not extract readable text from that file (it may be scanned or image-based). Use "Paste Resume Text" or export a text-selectable PDF.');
          }
          var title = state.tab === 'upload' && state.file
            ? state.file.name.replace(/\.[^.]+$/, '')
            : (state.role || 'Resume') + ' Review';

          var reqOpts = {
            body: {
              resume_text: resumeText,
              target_role: state.role,
              resume_title: title,
              job_description: state.jd
            }
          };
          var res = await sb.functions.invoke('review-resume', reqOpts);
          var errInfo = await extractEdgeError(res);
          if (errInfo && errInfo.status === 401) {
            await sb.auth.refreshSession();
            res = await sb.functions.invoke('review-resume', reqOpts);
            errInfo = await extractEdgeError(res);
          }
          if (errInfo) throw new Error(errInfo.message);
          var saved = res.data && res.data.review;
          if (!saved) throw new Error('Unexpected response from review service.');
          await loadHistory();
          openSavedReview(saved);
          N.toast('ATS review ready (' + saved.overall_score + '/100)');
        } catch (err) {
          state.error = (err && err.message) || 'Analysis failed.';
          N.say(N.$('rsMsg'), 'err', state.error);
        } finally {
          state.loading = false;
        }
      });
    }
  });

  await loadHistory();
  var preId = !state.schemaMissing && N.param('review');
  if (preId) {
    var found = state.history.find(function (x) { return x.id === preId; });
    if (found) state.activeRow = found;
  }
  render();
})();
