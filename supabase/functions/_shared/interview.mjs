// Pure ES module for NEST AI & Manual Mock Interview Studio.
// Runnable in both Deno Edge Functions and Node tests.

function clampInt(val, min, max, fallback) {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function cleanText(val, maxLen = 4000, fallback = '') {
  const s = String(val ?? '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return fallback;
  return s.slice(0, maxLen);
}

export const ALLOWED_ROUNDS = ['technical', 'hr', 'coding', 'full_panel'];
export const ALLOWED_CAPTURE_MODES = ['proctored', 'voice_only', 'text_only'];

export const CODING_BANK = {
  fullstack: {
    id: 'rate-limiter-window',
    title: 'Sliding-Window API Rate Limiter',
    prompt: 'Implement `allowRequest(timestamps, nowSec, limit, windowSec)` returning true if a user made fewer than `limit` requests inside `(nowSec - windowSec, nowSec]`, or false if rate-limited.',
    language: 'javascript',
    starter_code: `function allowRequest(timestamps, nowSec, limit, windowSec) {\n  // timestamps: sorted array of past request timestamps (seconds)\n  // Return true if request at nowSec is allowed\n  \n}`,
    constraints: '0 <= timestamps.length <= 10^4, 1 <= limit <= 1000',
    sample_io: 'timestamps=[1, 4, 8], nowSec=10, limit=3, windowSec=8 => true (only 4, 8 are in (2, 10])',
    target_complexity: 'O(n) scan or O(log n) binary search',
    hints: [
      'Filter or binary search for timestamps strictly greater than (nowSec - windowSec).',
      'Compare the count of active requests in the window strictly against limit (< limit).'
    ],
    js_tests: [
      { call: 'allowRequest([1, 4, 8], 10, 3, 8)', expected: true },
      { call: 'allowRequest([3, 5, 8], 10, 3, 8)', expected: false },
      { call: 'allowRequest([], 5, 2, 10)', expected: true }
    ]
  },
  frontend: {
    id: 'debounce-helper',
    title: 'Two-Sum Target Pair Finder (Search Index)',
    prompt: 'Implement `findPairIndices(nums, target)` returning `[i, j]` (`i < j`) of two distinct indices whose values sum to `target`, or `[]` if none exist.',
    language: 'javascript',
    starter_code: `function findPairIndices(nums, target) {\n  // Return [i, j] in O(n) time using a Map\n  \n}`,
    constraints: '2 <= nums.length <= 10^5, use single-pass hash map',
    sample_io: 'nums=[2, 7, 11, 15], target=9 => [0, 1]',
    target_complexity: 'O(n) time, O(n) space',
    hints: [
      'Track each visited number -> index inside a Map.',
      'For each num at index i, check if Map.has(target - num).'
    ],
    js_tests: [
      { call: 'findPairIndices([2, 7, 11, 15], 9)', expected: [0, 1] },
      { call: 'findPairIndices([3, 2, 4], 6)', expected: [1, 2] },
      { call: 'findPairIndices([1, 2, 3], 10)', expected: [] }
    ]
  },
  backend: {
    id: 'sql-attendance-summary',
    title: 'Backend Deduplication & Grouping (`groupAnagrams` / Event Aggregator)',
    prompt: 'Implement `countByStatus(events)` taking an array of `{ userId, status }` objects and returning `{ [status]: uniqueUserCount }` (count each user once per status).',
    language: 'javascript',
    starter_code: `function countByStatus(events) {\n  // Deduplicate userIds per status and return counts object\n  \n}`,
    constraints: 'Handle empty arrays cleanly; deduplicate repeated userId events for the same status',
    sample_io: '[{userId:"u1",status:"ok"},{userId:"u1",status:"ok"},{userId:"u2",status:"err"}] => {ok:1,err:1}',
    target_complexity: 'O(n) time using Sets',
    hints: [
      'Maintain a map of status -> new Set().',
      'Convert each Set size back to an integer count object.'
    ],
    js_tests: [
      { call: 'countByStatus([{userId:"u1",status:"ok"},{userId:"u1",status:"ok"},{userId:"u2",status:"err"}])', expected: { ok: 1, err: 1 } },
      { call: 'countByStatus([])', expected: {} }
    ]
  },
  ai: {
    id: 'cosine-top-k',
    title: 'Top-K Keyword Overlap Scorer (RAG / Retrieval)',
    prompt: 'Implement `overlapScore(queryTokens, docTokens)` returning the percentage integer (0–100) of unique queryTokens found in docTokens.',
    language: 'javascript',
    starter_code: `function overlapScore(queryTokens, docTokens) {\n  // Case-insensitive unique token overlap % rounded to nearest integer\n  \n}`,
    constraints: 'Return 0 when queryTokens is empty',
    sample_io: 'query=["Python","RAG","Docker"], doc=["docker","python","sql"] => 67',
    target_complexity: 'O(q + d) using Set',
    hints: [
      'Normalize docTokens into a lowercase Set first.',
      'Deduplicate lowercase queryTokens and compute Math.round((hits / uniqueQuery.size) * 100).'
    ],
    js_tests: [
      { call: 'overlapScore(["Python","RAG","Docker"], ["docker","python","sql"])', expected: 67 },
      { call: 'overlapScore([], ["sql"])', expected: 0 }
    ]
  },
  cloud: {
    id: 'interval-merge',
    title: 'Merge Overlapping Maintenance Windows',
    prompt: 'Implement `mergeWindows(intervals)` merging overlapping `[start, end]` intervals sorted by start time.',
    language: 'javascript',
    starter_code: `function mergeWindows(intervals) {\n  // Merge overlapping [start, end] pairs\n  \n}`,
    constraints: '0 <= intervals.length <= 10^4',
    sample_io: '[[1,3],[2,6],[8,10]] => [[1,6],[8,10]]',
    target_complexity: 'O(n log n) sort + O(n) pass',
    hints: [
      'Sort a copy of intervals by start ascending.',
      'If next[0] <= last[1], update last[1] = Math.max(last[1], next[1]).'
    ],
    js_tests: [
      { call: 'mergeWindows([[1,3],[2,6],[8,10]])', expected: [[1, 6], [8, 10]] },
      { call: 'mergeWindows([])', expected: [] }
    ]
  }
};

export function pickCodingTaskForRole(targetRole) {
  const low = String(targetRole || '').toLowerCase();
  if (/ai|ml|data|nlp|llm|rag/.test(low)) return { ...CODING_BANK.ai };
  if (/cloud|devops|sre|infra/.test(low)) return { ...CODING_BANK.cloud };
  if (/frontend|react|ui/.test(low)) return { ...CODING_BANK.frontend };
  if (/backend|node|java|python|sql|api/.test(low)) return { ...CODING_BANK.backend };
  return { ...CODING_BANK.fullstack };
}

const FILLER_WORDS = ['um', 'uh', 'basically', 'actually', 'literally', 'you know', 'kind of', 'sort of'];

export function analyzeSpeechMetrics(transcript, durationSec = 0, roundType = 'technical') {
  const txt = cleanText(transcript, 8000, '');
  const lower = txt.toLowerCase();
  const words = txt ? txt.split(/\s+/).filter(Boolean).length : 0;
  const dur = clampInt(durationSec, 0, 900, 0);
  const wpm = dur >= 5 && words > 0 ? Math.round((words * 60) / dur) : 0;

  let paceVerdict = 'Typed / Untimed';
  if (wpm > 0) {
    if (wpm > 175) paceVerdict = 'Fast — slow down slightly';
    else if (wpm < 95) paceVerdict = 'Deliberate — keep momentum';
    else paceVerdict = 'Clear Optimal Pace';
  }

  let fillerCount = 0;
  const fillerHits = [];
  for (const fw of FILLER_WORDS) {
    const rx = new RegExp(`\\b${fw.replace(/\s+/g, '\\s+')}\\b`, 'gi');
    const m = lower.match(rx);
    if (m && m.length) {
      fillerCount += m.length;
      fillerHits.push({ word: fw, count: m.length });
    }
  }

  // Detect STAR structure cues on behavioral/HR or general project narratives.
  const star = {
    situation: /\b(when|during|in my|while|project|semester|hackathon|team|problem was|context)\b/i.test(txt),
    task: /\b(needed to|goal|responsible|assigned|objective|challenge|had to|task)\b/i.test(txt),
    action: /\b(i built|i implemented|i designed|i refactored|i debugged|i migrated|wrote|added|used)\b/i.test(txt),
    result: /\b(\d+\s*(%|ms|s|x|users|students|req\/s)|reduced|improved|increased|fixed|deployed|outcome|result)\b/i.test(txt)
  };
  const starScore = Object.values(star).filter(Boolean).length;

  return {
    words,
    duration_sec: dur,
    wpm,
    pace_verdict: paceVerdict,
    filler_count: fillerCount,
    filler_hits: fillerHits,
    star,
    star_count: starScore,
    is_hr_round: roundType === 'hr' || roundType === 'full_panel'
  };
}

export function validateStartInterviewPayload(body = {}) {
  const b = body && typeof body === 'object' ? body : {};
  const roundType = ALLOWED_ROUNDS.includes(String(b.round_type)) ? String(b.round_type) : 'full_panel';
  const targetRole = cleanText(b.target_role, 120, 'Full Stack Developer');
  const resumeSnippet = cleanText(b.resume_text, 6000, '');
  const rawCapture = String(b.capture_mode || '');
  const captureMode = ALLOWED_CAPTURE_MODES.includes(rawCapture)
    ? rawCapture
    : (b.strict_mode === false ? 'voice_only' : 'proctored');
  const strictMode = captureMode === 'proctored' && b.strict_mode !== false;
  const questionBudget = clampInt(b.question_count, 3, 6, roundType === 'hr' ? 4 : 4);

  return {
    round_type: roundType,
    target_role: targetRole,
    resume_text: resumeSnippet,
    capture_mode: captureMode,
    strict_mode: strictMode,
    question_count: questionBudget
  };
}

export function buildStartInterviewPrompt(resumeContext, payload, candidateName = '') {
  const name = cleanText(candidateName, 80, 'Candidate');
  const resumeJson = JSON.stringify(resumeContext).slice(0, 3500);
  const system = [
    'You are a Principal Engineering Interviewer conducting a crisp, realistic campus placement mock interview.',
    'Ground questions directly in the student resume context provided.',
    'Keep questions spoken-word friendly (1-2 clear sentences, no giant essays).',
    'Return ONLY one strict JSON object.'
  ].join('\n');

  const user = [
    `Student: ${name}`,
    `Target Role: ${payload.target_role}`,
    `Round Type: ${payload.round_type}`,
    `Resume Context: ${resumeJson}`,
    '',
    'Generate the opening Question #1 and extract up to 3 resume claims to cross-examine later.',
    'Return JSON:',
    '{',
    '  "greeting": "1 brief warm sentence greeting the candidate by name.",',
    '  "question": "Crisp Question #1 tailored to their resume and role.",',
    '  "focus_area": "e.g. Role Fit / Project Architecture",',
    '  "resume_claim": "Specific project or skill from their resume being probed (or Role Fundamentals)",',
    '  "claims_to_probe": ["Claim 1 from resume", "Claim 2 from resume"]',
    '}'
  ].join('\n');

  return { system, user };
}

export function buildAnswerTurnPrompt(session, answerText, speechMetrics, nextIndex, shouldTriggerCoding) {
  const hist = (session.qa_history || []).slice(-5).map((q, i) => ({
    q_num: i + 1,
    question: q.question,
    answer: cleanText(q.answer, 600)
  }));

  const system = [
    'You are a natural, attentive Senior Engineering Interviewer on a live video call.',
    'Listen carefully to what the student just explained, acknowledge 1 specific point briefly in spoken_ack (never generic praise like Great answer), then ask a sharp follow-up OR transition to coding.',
    'Notice: If shouldTriggerCoding is true, invite the student smoothly into the coding task opening on the right side.',
    'Return ONLY one strict JSON object.'
  ].join('\n');

  const user = [
    `Target Role: ${session.target_role} | Round: ${session.round_type}`,
    `Resume Context: ${JSON.stringify(session.resume_context || {}).slice(0, 2600)}`,
    `Previous Turns: ${JSON.stringify(hist)}`,
    `Latest Question: ${cleanText(hist[hist.length - 1]?.question || '')}`,
    `Student Answer: ${cleanText(answerText, 2500)}`,
    `Speech Stats: ${speechMetrics.words} words, STAR ${speechMetrics.star_count}/4, Fillers=${speechMetrics.filler_count}`,
    `Next Question Index: ${nextIndex} | Trigger Coding Drawer Next: ${shouldTriggerCoding}`,
    '',
    'Return ONE JSON object:',
    '{',
    '  "spoken_ack": "1 brief conversational reaction referencing what the student just said (max 20 words).",',
    '  "turn_evaluation": {',
    '    "score": 72,',
    '    "defended_claim": "Defended Well | Shallow | Off-Topic",',
    '    "brief_note": "1-sentence internal coaching feedback for final scorecard",',
    '    "ideal_answer": "Concise 2-3 sentence model answer a strong candidate would give"',
    '  },',
    shouldTriggerCoding
      ? '  "next_stage": "coding",\n  "spoken_transition": "1 crisp sentence inviting the student to solve the coding task now opening on the right side."'
      : '  "next_stage": "qa",\n  "next_question": "1-2 sentence follow-up probing depth, trade-offs, or another resume claim",\n  "focus_area": "Topic tag",\n  "resume_claim": "Specific resume claim probed"',
    '}'
  ].join('\n');

  return { system, user };
}

export function buildCodeReviewPrompt(session, code, language, testSummary) {
  const task = session.coding_task || {};
  const system = [
    'You are evaluating live code written by a student during an interview.',
    'Inspect correctness, edge cases, complexity, and generate 1 crisp oral defense follow-up question referencing their exact code.',
    'Return ONLY one strict JSON object.'
  ].join('\n');

  const user = [
    `Target Role: ${session.target_role}`,
    `Coding Problem: ${task.title || ''} — ${task.prompt || ''}`,
    `Language: ${language}`,
    `Client JS Test Summary: ${cleanText(testSummary || 'N/A', 400)}`,
    `Student Submitted Code:\n${String(code || '').slice(0, 6000)}`,
    '',
    'Return ONE JSON object:',
    '{',
    '  "code_score": 75,',
    '  "complexity_found": "e.g. O(n) time, O(n) space",',
    '  "strengths": "Brief strength in their code",',
    '  "bugs_or_edge_cases": "Any missed edge case or bug (or None)",',
    '  "oral_followup_question": "1 sharp spoken follow-up referencing a specific line, loop, or complexity choice in their submitted code"',
    '}'
  ].join('\n');

  return { system, user };
}

export function buildScorecardPrompt(session) {
  const system = [
    'You are writing an honest, academically rigorous placement mock interview Scorecard for an engineering student.',
    'Ground EVERY claim strictly in actual answered Q&As, submitted code, and proctoring integrity.',
    'CRITICAL RULE: Never award generous scores for unanswered, skipped, blank, or superficial (<15 word) responses. If answers are missing or weak, score strictly low.',
    'Return ONLY one strict JSON object.'
  ].join('\n');

  const user = [
    `Target Role: ${session.target_role} | Round: ${session.round_type}`,
    `Integrity Score: ${session.integrity_score}/100 (${(session.integrity_events || []).length} events)`,
    `Resume Context: ${JSON.stringify(session.resume_context || {}).slice(0, 2200)}`,
    `Q&A History: ${JSON.stringify(session.qa_history || []).slice(0, 5000)}`,
    `Code Evaluation: ${JSON.stringify(session.code_followup || {}).slice(0, 1200)}`,
    '',
    'Return ONE JSON object:',
    '{',
    '  "pillars": {',
    '    "technical": 74,',
    '    "coding": 78,',
    '    "resume_fit": 70,',
    '    "communication": 76',
    '  },',
    '  "verdict": "Placement Ready | Promising — Polish Gaps | Needs Mock Retake",',
    '  "executive_summary": "2-3 direct sentences summarizing performance and readiness.",',
    '  "resume_consistency": [',
    '    { "claim": "Project/Skill claim from resume", "status": "Defended Well | Shallow | Contradiction", "note": "What happened orally" }',
    '  ],',
    '  "weak_topics": ["Topic 1", "Topic 2"],',
    '  "next_steps": ["Concrete fix 1", "Concrete fix 2", "Concrete fix 3"]',
    '}'
  ].join('\n');

  return { system, user };
}

export function normalizeInterviewScorecard(raw, session) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const p = r.pillars && typeof r.pillars === 'object' ? r.pillars : {};

  const qaList = Array.isArray(session.qa_history) ? session.qa_history : [];
  const realTurns = qaList.filter((q) => {
    const a = String(q?.answer || '').trim();
    return Boolean(a && a !== '[Candidate skipped this question]' && a.length >= 12);
  });
  const hasCode = Boolean(session.code_submission && String(session.code_submission.code || '').trim().length >= 25 && session.code_followup);
  const integrity = clampInt(session.integrity_score, 0, 100, 100);
  const completedWork = realTurns.length + (hasCode ? 1 : 0);

  if (completedWork === 0) {
    return {
      overall_score: 0,
      verdict: 'Incomplete — No Responses Submitted',
      pillars: { technical: 0, coding: 0, resume_fit: 0, communication: 0, integrity },
      executive_summary: 'No verbal, written, or coding answers were submitted during this interview. Complete questions or submit code to earn an evaluation.',
      speech_summary: { avg_wpm: 0, total_fillers: 0, turns_answered: 0, total_questions: qaList.length },
      resume_consistency: [],
      weak_topics: ['Complete Interview Practice'],
      next_steps: [
        'Answer each interviewer question using your microphone or text box.',
        'Submit your coding solution and answer the oral defense follow-up.'
      ],
      scoring_formula: 'Technical 30% + Coding 25% + Resume Fit 20% + Communication 15% + Integrity 10%'
    };
  }

  const expectedMin = session.round_type === 'coding'
    ? 2
    : clampInt(session.resume_context?.question_budget, 2, 6, 3);
  const completionRatio = Math.min(1, completedWork / expectedMin);

  const denominator = Math.max(realTurns.length, Math.min(qaList.length, expectedMin));
  const avgTurn = realTurns.length
    ? Math.round(realTurns.reduce((s, q) => s + clampInt(q?.evaluation?.score, 0, 100, 45), 0) / denominator)
    : (hasCode ? clampInt(session.code_followup?.code_score, 0, 100, 60) : 0);

  const techRaw = clampInt(p.technical, 0, 100, avgTurn);
  const tech = clampInt(Math.round(Math.min(techRaw, realTurns.length ? avgTurn + 18 : 30) * completionRatio), 0, 100, 0);

  let codeScore;
  if (hasCode) {
    const rawCode = Math.round(Number(session.code_followup.code_score) * 0.65 + clampInt(p.coding, 0, 100, 65) * 0.35);
    codeScore = clampInt(Math.round(rawCode * completionRatio), 0, 100, 0);
  } else if (session.round_type === 'hr') {
    codeScore = clampInt(Math.round(clampInt(p.coding, 0, 100, avgTurn) * completionRatio), 0, 100, 0);
  } else {
    // Penalize skipping coding in technical/full_panel/coding rounds
    codeScore = clampInt(Math.round(avgTurn * 0.45 * completionRatio), 0, 100, 0);
  }

  const resumeFit = clampInt(Math.round(Math.min(clampInt(p.resume_fit, 0, 100, avgTurn), avgTurn + 20) * completionRatio), 0, 100, 0);
  const comm = clampInt(Math.round(Math.min(clampInt(p.communication, 0, 100, avgTurn), avgTurn + 20) * completionRatio), 0, 100, 0);

  // Calibrated weighted formula:
  // Technical 30% + Coding 25% + Resume Fit 20% + Communication 15% + Integrity 10%
  const overall = clampInt(
    Math.round(tech * 0.30 + codeScore * 0.25 + resumeFit * 0.20 + comm * 0.15 + integrity * 0.10),
    0,
    100,
    0
  );

  const defaultVerdict = completionRatio < 0.65
    ? 'Incomplete Interview — Finish More Questions'
    : overall >= 80
    ? 'Placement Ready'
    : overall >= 62
    ? 'Promising — Polish Gaps'
    : 'Needs Mock Retake';

  const weakTopics = (Array.isArray(r.weak_topics) ? r.weak_topics : [])
    .map((x) => cleanText(x, 60))
    .filter(Boolean)
    .slice(0, 6);

  const consistency = (Array.isArray(r.resume_consistency) ? r.resume_consistency : [])
    .filter((x) => x && typeof x === 'object')
    .map((x) => ({
      claim: cleanText(x.claim, 160, 'Core Track Skill'),
      status: /^(defended well|shallow|contradiction)$/i.test(String(x.status || '').trim())
        ? cleanText(x.status, 30)
        : 'Shallow',
      note: cleanText(x.note, 260)
    }))
    .slice(0, 6);

  const nextSteps = (Array.isArray(r.next_steps) ? r.next_steps : [])
    .map((x) => cleanText(x, 240))
    .filter(Boolean)
    .slice(0, 5);

  const wpmList = realTurns.map((q) => q?.speech?.wpm).filter((w) => Number(w) > 0);
  const avgWpm = wpmList.length ? Math.round(wpmList.reduce((a, b) => a + b, 0) / wpmList.length) : 0;
  const totalFillers = realTurns.reduce((a, q) => a + Number(q?.speech?.filler_count || 0), 0);

  return {
    overall_score: overall,
    verdict: completionRatio < 0.65 ? defaultVerdict : cleanText(r.verdict, 80, defaultVerdict),
    pillars: {
      technical: tech,
      coding: codeScore,
      resume_fit: resumeFit,
      communication: comm,
      integrity
    },
    executive_summary: cleanText(
      r.executive_summary,
      500,
      'Completed interview evaluation grounded in actual candidate answers and code.'
    ),
    speech_summary: {
      avg_wpm: avgWpm,
      total_fillers: totalFillers,
      turns_answered: realTurns.length,
      total_questions: qaList.length
    },
    resume_consistency: consistency,
    weak_topics: weakTopics.length ? weakTopics : ['System Edge Cases'],
    next_steps: nextSteps.length ? nextSteps : ['Review weak topics in AI Roadmap and tighten one project resume bullet.'],
    scoring_formula: 'Technical 30% + Coding 25% + Resume Fit 20% + Communication 15% + Integrity 10%'
  };
}
