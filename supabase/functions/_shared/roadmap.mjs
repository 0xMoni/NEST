// Pure ES module for NEST AI Learning Roadmaps:
// - Validation, curated free-first resource & certification resolver (zero hallucinated URLs)
// - Deterministic weekday/weekend schedule packer & Adaptive Drift rebalancer
// - Concept-to-Code prompt builder, response normalization, and phase micro-quiz helpers
// - Placement Readiness, ATS Boost keywords, and .ics calendar helpers

function clampInt(val, min, max, fallback) {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function cleanStr(val, maxLen = 400, fallback = '') {
  const s = String(val ?? '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return fallback;
  return s.slice(0, maxLen);
}

function ytSearch(query) {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
}

export const ROLE_TRACKS = [
  'Full Stack Developer',
  'Frontend Engineer (React / Next.js)',
  'Backend Engineer (Node / Python / Java)',
  'Cloud & DevOps Engineer',
  'AI / ML & Data Science Engineer',
  'DSA & Placement Prep'
];

export const CURATED_RESOURCES = {
  html_css: [
    { title: 'MDN Web Docs: Learn HTML & CSS', url: 'https://developer.mozilla.org/en-US/docs/Learn_web_development', type: 'Docs', cost: 'Free', source: 'MDN' },
    { title: 'freeCodeCamp Responsive Web Design', url: 'https://www.freecodecamp.org/learn/2022/responsive-web-design/', type: 'Interactive', cost: 'Free', source: 'freeCodeCamp' },
    { title: 'Chai aur Code / Web Dev Playlists (YouTube)', url: ytSearch('HTML CSS responsive flexbox grid full course tutorial'), type: 'Video', cost: 'Free', source: 'YouTube' }
  ],
  javascript: [
    { title: 'MDN JavaScript Guide & Async JS', url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide', type: 'Docs', cost: 'Free', source: 'MDN' },
    { title: 'JavaScript.info Modern JS Tutorial', url: 'https://javascript.info/', type: 'Docs', cost: 'Free', source: 'javascript.info' },
    { title: 'Namaste / Modern JS Deep Dive (YouTube)', url: ytSearch('JavaScript event loop closures promises async await tutorial'), type: 'Video', cost: 'Free', source: 'YouTube' }
  ],
  typescript: [
    { title: 'TypeScript Official Handbook', url: 'https://www.typescriptlang.org/docs/handbook/intro.html', type: 'Docs', cost: 'Free', source: 'TypeScript' },
    { title: 'TypeScript Full Course (YouTube)', url: ytSearch('TypeScript full course for React and Node developers'), type: 'Video', cost: 'Free', source: 'YouTube' }
  ],
  react: [
    { title: 'Official React Docs (Learn React)', url: 'https://react.dev/learn', type: 'Docs', cost: 'Free', source: 'react.dev' },
    { title: 'React Hooks & State Patterns (YouTube)', url: ytSearch('React hooks useState useEffect context full project tutorial'), type: 'Video', cost: 'Free', source: 'YouTube' }
  ],
  nextjs: [
    { title: 'Next.js Official App Router Course', url: 'https://nextjs.org/learn', type: 'Interactive', cost: 'Free', source: 'Vercel / Next.js' },
    { title: 'Next.js App Router Full Guide (YouTube)', url: ytSearch('Next.js App Router server actions authentication tutorial'), type: 'Video', cost: 'Free', source: 'YouTube' }
  ],
  nodejs: [
    { title: 'Node.js Official Learning Path', url: 'https://nodejs.org/en/learn/getting-started/introduction-to-nodejs', type: 'Docs', cost: 'Free', source: 'Node.js' },
    { title: 'Node.js & Express API Architecture (YouTube)', url: ytSearch('Node.js Express REST API middleware JWT authentication course'), type: 'Video', cost: 'Free', source: 'YouTube' }
  ],
  sql_postgres: [
    { title: 'PostgreSQL Official Tutorial', url: 'https://www.postgresql.org/docs/current/tutorial.html', type: 'Docs', cost: 'Free', source: 'PostgreSQL' },
    { title: 'SQLBolt Interactive SQL Practice', url: 'https://sqlbolt.com/', type: 'Interactive', cost: 'Free', source: 'SQLBolt' },
    { title: 'PostgreSQL Indexing & Joins (YouTube)', url: ytSearch('PostgreSQL indexes query optimization joins explained'), type: 'Video', cost: 'Free', source: 'YouTube' }
  ],
  rest_api: [
    { title: 'RESTful API & HTTP Status Design', url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Overview', type: 'Docs', cost: 'Free', source: 'MDN' },
    { title: 'Postman API Fundamentals Student Course', url: 'https://academy.postman.com/', type: 'Interactive', cost: 'Free', source: 'Postman Academy' }
  ],
  python: [
    { title: 'Python Official Tutorial', url: 'https://docs.python.org/3/tutorial/', type: 'Docs', cost: 'Free', source: 'Python.org' },
    { title: 'CS50P / Python Engineering (YouTube)', url: ytSearch('CS50 Python full course OOP decorators async'), type: 'Video', cost: 'Free', source: 'YouTube' }
  ],
  fastapi: [
    { title: 'FastAPI Official Tutorial & User Guide', url: 'https://fastapi.tiangolo.com/tutorial/', type: 'Docs', cost: 'Free', source: 'FastAPI' },
    { title: 'FastAPI Production API Tutorial (YouTube)', url: ytSearch('FastAPI full course Pydantic async database testing'), type: 'Video', cost: 'Free', source: 'YouTube' }
  ],
  docker: [
    { title: 'Docker Official Get Started Guide', url: 'https://docs.docker.com/get-started/', type: 'Docs', cost: 'Free', source: 'Docker' },
    { title: 'Docker & Containers for Beginners (YouTube)', url: ytSearch('Docker containers Dockerfile docker compose full course'), type: 'Video', cost: 'Free', source: 'YouTube' }
  ],
  kubernetes: [
    { title: 'Kubernetes Basics Interactive Docs', url: 'https://kubernetes.io/docs/tutorials/kubernetes-basics/', type: 'Docs', cost: 'Free', source: 'Kubernetes' },
    { title: 'Kubernetes DevOps Playlist (YouTube)', url: ytSearch('Abhishek Veeramalla Kubernetes full course pods deployments'), type: 'Video', cost: 'Free', source: 'YouTube' }
  ],
  aws_cloud: [
    { title: 'AWS Skill Builder Free Courses', url: 'https://explore.skillbuilder.aws/learn', type: 'Interactive', cost: 'Freemium', source: 'AWS' },
    { title: 'Google Cloud Skills Boost Free Labs', url: 'https://www.cloudskillsboost.google/', type: 'Interactive', cost: 'Freemium', source: 'Google Cloud' },
    { title: 'Cloud Architecture & Deployment (YouTube)', url: ytSearch('AWS EC2 S3 RDS IAM full hands on project tutorial'), type: 'Video', cost: 'Free', source: 'YouTube' }
  ],
  ci_cd: [
    { title: 'GitHub Actions Quickstart Docs', url: 'https://docs.github.com/en/actions/get-started', type: 'Docs', cost: 'Free', source: 'GitHub' },
    { title: 'CI/CD Pipeline with GitHub Actions (YouTube)', url: ytSearch('GitHub Actions CI CD automated testing deployment tutorial'), type: 'Video', cost: 'Free', source: 'YouTube' }
  ],
  ml_foundations: [
    { title: 'Kaggle Learn Free Micro-Courses', url: 'https://www.kaggle.com/learn', type: 'Interactive', cost: 'Free', source: 'Kaggle' },
    { title: 'Scikit-Learn User Guide & Tutorials', url: 'https://scikit-learn.org/stable/user_guide.html', type: 'Docs', cost: 'Free', source: 'scikit-learn' },
    { title: 'Machine Learning Engineering Course (YouTube)', url: ytSearch('Krish Naik machine learning feature engineering evaluation'), type: 'Video', cost: 'Free', source: 'YouTube' }
  ],
  pytorch: [
    { title: 'PyTorch Official Learning Tutorials', url: 'https://pytorch.org/tutorials/', type: 'Docs', cost: 'Free', source: 'PyTorch' },
    { title: 'Andrej Karpathy Neural Networks Series (YouTube)', url: ytSearch('Andrej Karpathy neural networks zero to hero'), type: 'Video', cost: 'Free', source: 'YouTube' }
  ],
  llm_rag: [
    { title: 'Hugging Face LLM Free Course', url: 'https://huggingface.co/learn/llm-course/', type: 'Interactive', cost: 'Free', source: 'Hugging Face' },
    { title: 'RAG & LLM Evaluation Architecture (YouTube)', url: ytSearch('RAG pipeline vector database embeddings evaluation LLM tutorial'), type: 'Video', cost: 'Free', source: 'YouTube' }
  ],
  dsa: [
    { title: 'Striver A2Z DSA Sheet & Patterns', url: 'https://takeuforward.org/strivers-a2z-dsa-course/strivers-a2z-dsa-course-sheet-2/', type: 'Interactive', cost: 'Free', source: 'takeUforward' },
    { title: 'NeetCode DSA Roadmap & Patterns', url: 'https://neetcode.io/roadmap', type: 'Interactive', cost: 'Freemium', source: 'NeetCode' },
    { title: 'DSA Graph & DP Problem Solving (YouTube)', url: ytSearch('takeUforward dynamic programming trees graphs playlist'), type: 'Video', cost: 'Free', source: 'YouTube' }
  ],
  testing: [
    { title: 'Playwright / Automated Testing Docs', url: 'https://playwright.dev/docs/intro', type: 'Docs', cost: 'Free', source: 'Playwright' },
    { title: 'Unit & Integration Testing Guide (YouTube)', url: ytSearch('unit testing integration testing Node.js Python pytest tutorial'), type: 'Video', cost: 'Free', source: 'YouTube' }
  ],
  git_github: [
    { title: 'Git Book & Branching Guide', url: 'https://git-scm.com/doc', type: 'Docs', cost: 'Free', source: 'Git' },
    { title: 'Learn Git Branching Interactive', url: 'https://learngitbranching.js.org/', type: 'Interactive', cost: 'Free', source: 'LearnGitBranching' }
  ],
  system_design: [
    { title: 'System Design Primer (GitHub)', url: 'https://github.com/donnemartin/system-design-primer', type: 'Docs', cost: 'Free', source: 'Open Source' },
    { title: 'ByteByteGo System Design Concepts (YouTube)', url: ytSearch('ByteByteGo caching load balancer rate limiter database sharding'), type: 'Video', cost: 'Free', source: 'YouTube' }
  ]
};

export const CURATED_CERTS = {
  fullstack: [
    { name: 'freeCodeCamp Full Stack / JavaScript & Backend', provider: 'freeCodeCamp', url: 'https://www.freecodecamp.org/learn', cost: 'Free', nest_compatible: true },
    { name: 'Postman API Fundamentals Student Expert', provider: 'Postman', url: 'https://academy.postman.com/', cost: 'Free', nest_compatible: true },
    { name: 'NPTEL Web / Database Management Systems', provider: 'NPTEL', url: 'https://onlinecourses.nptel.ac.in/', cost: 'Free (Optional Exam Fee)', nest_compatible: true },
    { name: 'Meta Full-Stack / React Specialization (Audit/Aid)', provider: 'Coursera', url: 'https://www.coursera.org/', cost: 'Freemium', nest_compatible: true }
  ],
  cloud: [
    { name: 'Google Cloud Computing Foundations / GenAI', provider: 'Google Cloud', url: 'https://www.cloudskillsboost.google/', cost: 'Freemium', nest_compatible: true },
    { name: 'AWS Cloud Quest / Cloud Practitioner Essentials', provider: 'AWS', url: 'https://explore.skillbuilder.aws/', cost: 'Freemium', nest_compatible: true },
    { name: 'NPTEL Cloud Computing', provider: 'NPTEL', url: 'https://onlinecourses.nptel.ac.in/', cost: 'Free (Optional Exam Fee)', nest_compatible: true },
    { name: 'AWS Certified Cloud Practitioner Exam', provider: 'AWS', url: 'https://aws.amazon.com/certification/certified-cloud-practitioner/', cost: 'Paid (Optional)', nest_compatible: true }
  ],
  ai: [
    { name: 'Kaggle Python, Intro to ML & Deep Learning', provider: 'Kaggle', url: 'https://www.kaggle.com/learn', cost: 'Free', nest_compatible: true },
    { name: 'Hugging Face NLP / LLM Certification', provider: 'Hugging Face', url: 'https://huggingface.co/learn', cost: 'Free', nest_compatible: true },
    { name: 'NPTEL Introduction to Machine Learning', provider: 'NPTEL', url: 'https://onlinecourses.nptel.ac.in/', cost: 'Free (Optional Exam Fee)', nest_compatible: true },
    { name: 'DeepLearning.AI Machine Learning Specialization (Audit)', provider: 'Coursera', url: 'https://www.coursera.org/specializations/machine-learning-introduction', cost: 'Freemium', nest_compatible: true }
  ],
  dsa: [
    { name: 'NPTEL Programming, Data Structures & Algorithms', provider: 'NPTEL', url: 'https://onlinecourses.nptel.ac.in/', cost: 'Free (Optional Exam Fee)', nest_compatible: true },
    { name: 'HackerRank Problem Solving / SQL Skills Cert', provider: 'HackerRank', url: 'https://www.hackerrank.com/skills-verification', cost: 'Free', nest_compatible: true }
  ]
};

const TAG_SYNONYMS = [
  ['html_css', /\b(html|css|tailwind|responsive|flex|grid)\b/i],
  ['nextjs', /\b(next\.?js|app router|ssr|ssg)\b/i],
  ['react', /\b(react|hooks|redux|jsx|state management)\b/i],
  ['typescript', /\b(typescript|ts|types|generics)\b/i],
  ['javascript', /\b(javascript|es6|dom|async|event loop)\b/i],
  ['nodejs', /\b(node\.?js|express|middleware|backend)\b/i],
  ['fastapi', /\b(fastapi|pydantic)\b/i],
  ['python', /\b(python|oop|pandas|numpy)\b/i],
  ['sql_postgres', /\b(sql|postgres|postgresql|mysql|index|schema|database|acid)\b/i],
  ['rest_api', /\b(rest|api|openapi|jwt|auth|oauth|crud)\b/i],
  ['docker', /\b(docker|container|dockerfile|compose)\b/i],
  ['kubernetes', /\b(kubernetes|k8s|helm|pod)\b/i],
  ['aws_cloud', /\b(aws|gcp|azure|cloud|ec2|s3|iam|cloud run)\b/i],
  ['ci_cd', /\b(ci\/cd|github actions|pipeline|deploy)\b/i],
  ['llm_rag', /\b(llm|rag|vector|embedding|langchain|agent|prompt)\b/i],
  ['pytorch', /\b(pytorch|neural|deep learning|transformer|cnn)\b/i],
  ['ml_foundations', /\b(ml|machine learning|scikit|regression|classification|evaluation)\b/i],
  ['dsa', /\b(dsa|data structure|algorithm|tree|graph|dp|dynamic programming|binary search|sliding window)\b/i],
  ['testing', /\b(test|testing|jest|vitest|pytest|playwright)\b/i],
  ['git_github', /\b(git|github|branch|merge|pull request)\b/i],
  ['system_design', /\b(system design|caching|redis|load balanc|rate limit|scal)\b/i]
];

export function inferTopicTag(tagHint, title = '') {
  const cleanHint = cleanStr(tagHint, 40, '').toLowerCase();
  if (CURATED_RESOURCES[cleanHint]) return cleanHint;
  const hay = `${cleanHint} ${title}`.toLowerCase();
  for (const [key, rx] of TAG_SYNONYMS) {
    if (rx.test(hay)) return key;
  }
  return 'system_design';
}

export function resolveResourcesForConcept(tagHint, conceptTitle, targetRole) {
  const tag = inferTopicTag(tagHint, conceptTitle);
  const curated = CURATED_RESOURCES[tag] || CURATED_RESOURCES.system_design;
  // Always provide curated verified entries + a concept-specific YouTube search link (guaranteed non-404).
  const out = curated.slice(0, 2).map((r) => ({ ...r }));
  out.push({
    title: `YouTube: ${cleanStr(conceptTitle, 70)} Tutorial`,
    url: ytSearch(`${conceptTitle} ${targetRole || ''} tutorial`.trim()),
    type: 'Video Search',
    cost: 'Free',
    source: 'YouTube'
  });
  return out;
}

export function resolveCertsForTrack(targetRole) {
  const low = String(targetRole || '').toLowerCase();
  if (/cloud|devops|sre|infra/.test(low)) return CURATED_CERTS.cloud;
  if (/ai|ml|data|machine learning|genai/.test(low)) return CURATED_CERTS.ai;
  if (/dsa|placement|coding|interview/.test(low)) return CURATED_CERTS.dsa;
  return CURATED_CERTS.fullstack;
}

export function validateRoadmapPayload(body = {}) {
  const b = body && typeof body === 'object' ? body : {};
  const careerGoal = cleanStr(b.career_goal, 120, 'Full Stack Developer');
  const rawLevel = cleanStr(b.skill_level, 30, 'beginner').toLowerCase();
  const skillLevel = ['beginner', 'intermediate', 'advanced'].includes(rawLevel) ? rawLevel : 'beginner';

  const totalDays = clampInt(b.total_days, 7, 180, 30);
  const weekdayMinutes = clampInt(b.weekday_minutes, 15, 480, 60);
  const weekendMinutes = clampInt(b.weekend_minutes, 15, 600, 180);
  const startRaw = cleanStr(b.start_date, 20, '');
  const startDate = /^\d{4}-\d{2}-\d{2}$/.test(startRaw)
    ? startRaw
    : new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);

  const focusGaps = (Array.isArray(b.focus_gaps) ? b.focus_gaps : [])
    .map((x) => cleanStr(x, 60))
    .filter(Boolean)
    .slice(0, 12);

  return {
    career_goal: careerGoal,
    skill_level: skillLevel,
    total_days: totalDays,
    weekday_minutes: weekdayMinutes,
    weekend_minutes: weekendMinutes,
    start_date: startDate,
    focus_gaps: focusGaps,
    use_ats_gaps: !!b.use_ats_gaps,
    replace_active: b.replace_active !== false
  };
}

function addDaysISO(baseIso, offsetDays) {
  const d = new Date(`${baseIso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return {
    iso: d.toISOString().slice(0, 10),
    isWeekend: d.getUTCDay() === 0 || d.getUTCDay() === 6
  };
}

export function computeBudgetedMinutes(payload) {
  let total = 0;
  for (let i = 0; i < payload.total_days; i++) {
    const info = addDaysISO(payload.start_date, i);
    total += info.isWeekend ? payload.weekend_minutes : payload.weekday_minutes;
  }
  return total;
}

export function buildRoadmapPrompt(payload, candidateName = '') {
  const name = cleanStr(candidateName, 100, 'Student');
  const totalBudget = computeBudgetedMinutes(payload);
  const totalHours = Math.round((totalBudget / 60) * 10) / 10;
  // Cap concepts realistically: ~1 concept module per ~45-75 minutes of study.
  const targetConcepts = clampInt(Math.round(totalBudget / 60), 8, 32, 16);
  const gapsLine = payload.focus_gaps.length
    ? `Prioritize closing these missing ATS resume skills first: ${payload.focus_gaps.join(', ')}.`
    : 'Cover core hiring skills from fundamentals to deployment & interview readiness.';

  const system = [
    'You are a Principal Engineering Mentor designing structured, realistic placement roadmaps for Indian engineering students.',
    'STRICT ACCURACY RULES:',
    '1. DO NOT invent any external URLs or YouTube links. Our verified catalog resolves URLs deterministically from topic_tag.',
    '2. Keep time estimates honest (max ~1 concept per 60 minutes). Every concept est_minutes must be 20 to 120 minutes.',
    '3. Every build_task must be a concrete, verifiable 20-35 minute mini coding task (never vague "study X" or "read more").',
    '4. Every recall_qa item must contain realistic interview questions with concise answers.',
    '5. Return ONLY one valid JSON object matching the exact schema.'
  ].join('\n');

  const user = [
    `Student: ${name}`,
    `Target Role: ${payload.career_goal}`,
    `Skill Level: ${payload.skill_level}`,
    `Schedule Budget: ${payload.total_days} days (${payload.weekday_minutes} min/weekday, ${payload.weekend_minutes} min/weekend; ~${totalHours} total hours)`,
    `Target total concept modules across all phases: roughly ${targetConcepts} concepts`,
    gapsLine,
    '',
    'Return ONE JSON object matching:',
    '{',
    `  "career_goal": "${payload.career_goal}",`,
    '  "summary": "2 concise sentences explaining how this plan builds job readiness.",',
    '  "phases": [',
    '    {',
    '      "id": "phase-1",',
    '      "title": "Phase Title",',
    '      "outcome": "What the student can ship or explain after this phase",',
    '      "milestone_project": "Concrete capstone/mini-project for Phase Proof-of-Work",',
    '      "milestone_bullet": "ATS-ready resume X-Y-Z bullet for this phase project (using [metric] placeholders where needed)",',
    '      "ats_keywords": ["keyword1", "keyword2"],',
    '      "concepts": [',
    '        {',
    '          "id": "c-1-1",',
    '          "title": "Concept Title",',
    '          "topic_tag": "react",',
    '          "est_minutes": 45,',
    '          "why_asked": ["Recruiter/interview reason 1", "Reason 2"],',
    '          "build_task": "Build X in ~25 minutes that outputs Y",',
    '          "recall_qa": [',
    '            { "q": "Interview question 1?", "a": "Concise 1-2 sentence technical answer." },',
    '            { "q": "Interview question 2?", "a": "Concise 1-2 sentence technical answer." }',
    '          ],',
    '          "ats_keywords": ["keyword1"]',
    '        }',
    '      ]',
    '    }',
    '  ]',
    '}'
  ].join('\n');

  return { system, user };
}

/**
 * Deterministic scheduler packing modular phase concepts into Day 1..Day N
 * respecting weekday/weekend limits, exam_survival mode, or per-day overrides.
 */
export function buildDailySchedule(phases, scheduleConfig = {}, startDate = '', totalDays = 30, doneMap = {}) {
  const mode = scheduleConfig.mode === 'exam_survival' ? 'exam_survival' : 'normal';
  const weekdayMin = clampInt(scheduleConfig.weekday_minutes, 15, 480, 60);
  const weekendMin = clampInt(scheduleConfig.weekend_minutes, 15, 600, 180);
  const overrides = scheduleConfig.day_overrides && typeof scheduleConfig.day_overrides === 'object'
    ? scheduleConfig.day_overrides
    : {};
  const baseDate = /^\d{4}-\d{2}-\d{2}$/.test(String(startDate || scheduleConfig.start_date || ''))
    ? (startDate || scheduleConfig.start_date)
    : new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);

  const skipped = new Set(Array.isArray(scheduleConfig.skipped_ids) ? scheduleConfig.skipped_ids : []);
  const flatConcepts = [];
  for (const ph of phases || []) {
    for (const c of ph.concepts || []) {
      if (skipped.has(c.id)) continue;
      flatConcepts.push({
        phase_id: ph.id,
        phase_title: ph.title,
        ...c
      });
    }
  }

  const days = [];
  const capDays = clampInt(totalDays, 7, 180, 30);

  if (mode === 'exam_survival') {
    // Exam Survival Mode: lightweight 15-20 min daily recall sprints of remaining concepts.
    const pending = flatConcepts.filter((c) => !doneMap[c.id]);
    const pool = pending.length ? pending : flatConcepts;
    const sprintDays = Math.min(capDays, Math.max(7, Math.min(14, pool.length || 7)));
    for (let i = 0; i < sprintDays; i++) {
      const info = addDaysISO(baseDate, i);
      const concept = pool[i % Math.max(1, pool.length)];
      days.push({
        day_number: i + 1,
        date_iso: info.iso,
        is_weekend: info.isWeekend,
        budget_minutes: 20,
        planned_minutes: concept ? 15 : 0,
        mode: 'exam_survival',
        items: concept ? [{ ...concept, allocated_minutes: 15, study_focus: 'Recall Flashcards Only' }] : []
      });
    }
    return { days, unscheduled_count: 0 };
  }

  let idx = 0;
  for (let d = 0; d < capDays && idx < flatConcepts.length; d++) {
    const info = addDaysISO(baseDate, d);
    const dayKey = String(d + 1);
    const defaultBudget = info.isWeekend ? weekendMin : weekdayMin;
    const budget = clampInt(overrides[dayKey], 15, 600, defaultBudget);
    const items = [];
    let used = 0;

    while (idx < flatConcepts.length) {
      const c = flatConcepts[idx];
      const dur = clampInt(c.est_minutes, 15, 240, 45);
      // Enforce strict cap (~115% of budget), always placing at least 1 concept on an empty day.
      if (items.length > 0 && used + dur > Math.round(budget * 1.15)) break;
      const alloc = items.length === 0 && dur > Math.round(budget * 1.15) ? budget : dur;
      items.push({ ...c, allocated_minutes: alloc });
      used += alloc;
      idx++;
    }

    days.push({
      day_number: d + 1,
      date_iso: info.iso,
      is_weekend: info.isWeekend,
      budget_minutes: budget,
      planned_minutes: used,
      mode: 'normal',
      items
    });
  }

  // If concepts remain past capDays, distribute trailing overflow smoothly up to capDays+30 max
  // only when requested via extend; otherwise report unscheduled_count cleanly.
  return {
    days,
    unscheduled_count: Math.max(0, flatConcepts.length - idx)
  };
}

/**
 * Adaptive Drift Rebalancer: deterministically fits remaining incomplete concepts
 * under shift / extend / exam_survival strategies without calling LLM.
 */
export function computeRebalancePlan(roadmapData, scheduleConfig, doneMap = {}, strategy = 'extend_deadline') {
  const phases = (roadmapData && roadmapData.phases) || [];
  const remainingPhases = phases
    .map((ph) => ({
      ...ph,
      concepts: (ph.concepts || []).filter((c) => !doneMap[c.id])
    }))
    .filter((ph) => ph.concepts.length > 0);

  const remMinutes = remainingPhases.reduce(
    (sum, ph) => sum + ph.concepts.reduce((s, c) => s + clampInt(c.est_minutes, 15, 180, 45), 0),
    0
  );

  const todayIso = new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);
  const wd = clampInt(scheduleConfig.weekday_minutes, 15, 480, 60);
  const we = clampInt(scheduleConfig.weekend_minutes, 15, 600, 180);

  const skippedIds = Object.keys(doneMap || {}).filter((k) => !!doneMap[k]);

  if (strategy === 'exam_survival') {
    return {
      schedule_config: {
        ...scheduleConfig,
        mode: 'exam_survival',
        start_date: todayIso,
        skipped_ids: skippedIds
      },
      total_days: clampInt(Math.max(7, remainingPhases.length * 3), 7, 180, 14),
      remaining_minutes: remMinutes
    };
  }

  if (strategy === 'weekend_boost') {
    const newWe = Math.min(480, Math.max(we + 60, 180));
    const avgDaily = (wd * 5 + newWe * 2) / 7;
    const neededDays = clampInt(Math.ceil(remMinutes / Math.max(20, avgDaily)), 7, 180, 30);
    return {
      schedule_config: {
        ...scheduleConfig,
        mode: 'normal',
        weekend_minutes: newWe,
        start_date: todayIso,
        skipped_ids: skippedIds
      },
      total_days: neededDays,
      remaining_minutes: remMinutes
    };
  }

  // Default: extend_deadline comfortably using current weekday/weekend split
  const avgDaily = (wd * 5 + we * 2) / 7;
  const neededDays = clampInt(Math.ceil(remMinutes / Math.max(20, avgDaily)) + 1, 7, 180, 30);
  return {
    schedule_config: {
      ...scheduleConfig,
      mode: 'normal',
      start_date: todayIso,
      skipped_ids: skippedIds
    },
    total_days: neededDays,
    remaining_minutes: remMinutes
  };
}

export function normalizeRoadmapPlan(raw, payload, candidateName = '') {
  const r = raw && typeof raw === 'object' ? raw : {};
  const phasesSrc = Array.isArray(r.phases) ? r.phases : [];
  const totalBudget = computeBudgetedMinutes(payload);

  const phases = phasesSrc
    .filter((p) => p && typeof p === 'object')
    .slice(0, 8)
    .map((p, pIdx) => {
      const pId = cleanStr(p.id, 40, `phase-${pIdx + 1}`);
      const pTitle = cleanStr(p.title, 120, `Phase ${pIdx + 1}`);
      const conceptsSrc = Array.isArray(p.concepts) ? p.concepts : [];
      const concepts = conceptsSrc
        .filter((c) => c && typeof c === 'object')
        .slice(0, 8)
        .map((c, cIdx) => {
          const title = cleanStr(c.title, 120, `Core Concept ${cIdx + 1}`);
          const tag = inferTopicTag(c.topic_tag, `${pTitle} ${title}`);
          const qaSrc = Array.isArray(c.recall_qa) ? c.recall_qa : [];
          const recallQa = qaSrc
            .filter((q) => q && typeof q === 'object' && cleanStr(q.q) && cleanStr(q.a))
            .slice(0, 3)
            .map((q) => ({ q: cleanStr(q.q, 240), a: cleanStr(q.a, 360) }));
          const whySrc = Array.isArray(c.why_asked) ? c.why_asked : [];
          const whyAsked = whySrc.map((w) => cleanStr(w, 220)).filter(Boolean).slice(0, 3);
          const atsKws = (Array.isArray(c.ats_keywords) ? c.ats_keywords : [])
            .map((k) => cleanStr(k, 50))
            .filter(Boolean)
            .slice(0, 5);

          return {
            id: cleanStr(c.id, 50, `c-${pIdx + 1}-${cIdx + 1}`),
            title,
            topic_tag: tag,
            est_minutes: clampInt(c.est_minutes, 20, 120, 45),
            why_asked: whyAsked.length ? whyAsked : [`Frequently tested in ${payload.career_goal} interviews.`],
            build_task: cleanStr(c.build_task, 320, `Build a small working example demonstrating ${title} and commit it to GitHub.`),
            recall_qa: recallQa.length ? recallQa : [
              { q: `What problem does ${title} solve in real systems?`, a: 'Explain core trade-offs, edge cases, and failure handling cleanly.' }
            ],
            ats_keywords: atsKws,
            resources: resolveResourcesForConcept(tag, title, payload.career_goal)
          };
        });

      const phaseAts = Array.from(new Set(
        (Array.isArray(p.ats_keywords) ? p.ats_keywords : [])
          .map((k) => cleanStr(k, 50))
          .concat(concepts.flatMap((c) => c.ats_keywords || []))
          .filter(Boolean)
      )).slice(0, 8);

      return {
        id: pId,
        title: pTitle,
        outcome: cleanStr(p.outcome, 260, `Confidently implement and debug ${pTitle} skills.`),
        milestone_project: cleanStr(p.milestone_project, 220, `Build a verifiable mini-project covering ${pTitle}.`),
        milestone_bullet: cleanStr(p.milestone_bullet, 300, `Engineered ${pTitle} module with automated tests and [measured latency/throughput].`),
        ats_keywords: phaseAts,
        concepts
      };
    })
    .filter((ph) => ph.concepts.length > 0);

  if (!phases.length) {
    throw new Error('AI roadmap returned no usable study modules. Please try again.');
  }

  const scheduleConfig = {
    weekday_minutes: payload.weekday_minutes,
    weekend_minutes: payload.weekend_minutes,
    mode: 'normal',
    start_date: payload.start_date,
    day_overrides: {}
  };

  const packed = buildDailySchedule(phases, scheduleConfig, payload.start_date, payload.total_days, {});
  const totalConceptMinutes = phases.reduce(
    (acc, ph) => acc + ph.concepts.reduce((s, c) => s + c.est_minutes, 0),
    0
  );

  return {
    version: 2,
    candidate_name: cleanStr(candidateName, 100, 'Student'),
    career_goal: payload.career_goal,
    skill_level: payload.skill_level,
    summary: cleanStr(
      r.summary,
      450,
      `Structured ${payload.total_days}-day ${payload.career_goal} plan balanced around ${payload.weekday_minutes} min/weekday and ${payload.weekend_minutes} min/weekend.`
    ),
    focus_gaps: payload.focus_gaps,
    total_budget_minutes: totalBudget,
    total_concept_minutes: totalConceptMinutes,
    unscheduled_count: packed.unscheduled_count,
    certifications: resolveCertsForTrack(payload.career_goal),
    phases
  };
}

export function computeRoadmapMetrics(roadmapRow) {
  const row = roadmapRow || {};
  const data = row.roadmap_data || {};
  const phases = Array.isArray(data.phases) ? data.phases : [];
  const prog = row.progress_state || {};
  const done = prog.done && typeof prog.done === 'object' ? prog.done : {};
  const proofs = row.verified_proofs && typeof row.verified_proofs === 'object' ? row.verified_proofs : {};

  let totalConcepts = 0;
  let doneConcepts = 0;
  let verifiedConcepts = 0;
  const unlockedKeywords = new Set();
  const readyBullets = [];

  for (const ph of phases) {
    const cs = Array.isArray(ph.concepts) ? ph.concepts : [];
    totalConcepts += cs.length;
    const phaseDone = cs.filter((c) => !!done[c.id]).length;
    doneConcepts += phaseDone;
    const hasProof = !!proofs[ph.id];
    if (hasProof) {
      verifiedConcepts += cs.length;
      (ph.ats_keywords || []).forEach((k) => unlockedKeywords.add(k));
      if (ph.milestone_bullet) readyBullets.push({ phase: ph.title, bullet: ph.milestone_bullet });
    }
  }

  const selfPct = totalConcepts ? Math.round((100 * doneConcepts) / totalConcepts) : 0;
  const verifiedPct = totalConcepts ? Math.round((100 * verifiedConcepts) / totalConcepts) : 0;
  const readinessPct = Math.round(selfPct * 0.4 + verifiedPct * 0.6);

  return {
    total_concepts: totalConcepts,
    done_concepts: doneConcepts,
    phases_total: phases.length,
    phases_verified: Object.keys(proofs).filter((k) => proofs[k]).length,
    self_pct: selfPct,
    verified_pct: verifiedPct,
    placement_readiness_pct: readinessPct,
    unlocked_keywords: Array.from(unlockedKeywords),
    ready_bullets: readyBullets
  };
}

export function generateIcsCalendar(careerGoal, days) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//NEST//AI Learning Roadmap//EN',
    'CALSCALE:GREGORIAN'
  ];

  for (const d of (days || []).slice(0, 7)) {
    if (!d.items || !d.items.length) continue;
    const ymd = String(d.date_iso || '').replace(/-/g, '');
    if (!/^\d{8}$/.test(ymd)) continue;
    const mins = clampInt(d.planned_minutes, 15, 480, 60);
    // Schedule evening study slot 18:30 IST (13:00 UTC) on weekdays, 10:00 IST (04:30 UTC) on weekends
    const startH = d.is_weekend ? '100000' : '183000';
    const startMinTotal = d.is_weekend ? 10 * 60 : 18 * 60 + 30;
    const endMinTotal = Math.min(23 * 60 + 55, startMinTotal + mins);
    const eh = String(Math.floor(endMinTotal / 60)).padStart(2, '0');
    const em = String(endMinTotal % 60).padStart(2, '0');
    const endH = `${eh}${em}00`;
    const summary = cleanStr(`NEST Study Day ${d.day_number}: ${d.items.map((x) => x.title).join(', ')}`, 140);
    const desc = cleanStr(`${careerGoal} (${mins}m): ${d.items.map((x) => x.build_task || x.title).join(' | ')}`, 400);

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:nest-roadmap-day-${d.day_number}-${ymd}@nest.local`);
    lines.push(`DTSTART:${ymd}T${startH}`);
    lines.push(`DTEND:${ymd}T${endH}`);
    lines.push(`SUMMARY:${summary}`);
    lines.push(`DESCRIPTION:${desc}`);
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

export function buildPhaseQuizPrompt(careerGoal, phase) {
  const titles = (phase.concepts || []).map((c) => `- ${c.title}: ${c.build_task}`).join('\n');
  const system = [
    'You write crisp, conceptual 3-question placement verification quizzes for engineering students.',
    'Questions must test practical understanding and edge cases—never trivia.',
    'Return ONLY a single valid JSON object.'
  ].join('\n');

  const user = [
    `Target Role: ${careerGoal}`,
    `Phase: ${phase.title}`,
    `Milestone: ${phase.milestone_project}`,
    'Concepts covered:',
    titles,
    '',
    'Return ONE JSON object with EXACTLY 3 multiple-choice questions:',
    '{',
    '  "questions": [',
    '    {',
    '      "prompt": "Practical engineering scenario question?",',
    '      "options": ["Option A", "Option B", "Option C", "Option D"],',
    '      "correct_index": 0,',
    '      "explanation": "Brief explanation of why this option is right."',
    '    }',
    '  ]',
    '}'
  ].join('\n');

  return { system, user };
}

export function normalizePhaseQuiz(raw) {
  const src = Array.isArray(raw && raw.questions) ? raw.questions : [];
  const cleaned = src
    .filter((q) => q && typeof q === 'object' && Array.isArray(q.options) && q.options.length >= 4)
    .slice(0, 3)
    .map((q) => ({
      prompt: cleanStr(q.prompt, 320, 'Explain the core trade-off in this module.'),
      options: q.options.slice(0, 4).map((o) => cleanStr(o, 180, 'Option')),
      correct_index: clampInt(q.correct_index, 0, 3, 0),
      explanation: cleanStr(q.explanation, 300, 'Review this concept before moving forward.')
    }));

  if (cleaned.length < 3) {
    throw new Error('Could not generate all 3 phase verification questions. Try again.');
  }
  return cleaned;
}

async function deriveAesKey(secret) {
  const enc = new TextEncoder();
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(String(secret || 'nest-fallback')));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function sealQuizPayload(secret, data) {
  const key = await deriveAesKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(data));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded));
  const out = new Uint8Array(iv.length + cipher.length);
  out.set(iv, 0);
  out.set(cipher, iv.length);
  let bin = '';
  for (let i = 0; i < out.length; i++) bin += String.fromCharCode(out[i]);
  return btoa(bin);
}

export async function openQuizPayload(secret, token) {
  const bin = atob(String(token || ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  if (bytes.length < 16) throw new Error('Invalid verification token.');
  const iv = bytes.slice(0, 12);
  const cipher = bytes.slice(12);
  const key = await deriveAesKey(secret);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
  return JSON.parse(new TextDecoder().decode(plain));
}
