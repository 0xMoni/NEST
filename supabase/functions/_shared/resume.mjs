// Shared validation, deterministic ATS signal extraction, calibrated scoring,
// prompt construction, and strict normalization for NEST AI Resume / ATS Scorer.
// Pure ES module runnable in both Deno Edge Functions and Node tests.

function clampInt(val, min, max, fallback = 0) {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

const LIGATURES = {
  '\uFB00': 'ff',
  '\uFB01': 'fi',
  '\uFB02': 'fl',
  '\uFB03': 'ffi',
  '\uFB04': 'ffl',
  '\uFB05': 'ft',
  '\uFB06': 'st'
};

export function sanitizeText(val, keepNewlines = true) {
  let s = String(val ?? '').replace(/[\uFB00-\uFB06]/g, (m) => LIGATURES[m] || m);
  // Strip unpaired UTF-16 surrogates, PUA icon glyphs (FontAwesome/Canva), null bytes, and control chars.
  s = s
    .replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g, (m) => (m.length === 2 ? m : ''))
    .replace(/[\uE000-\uF8FF]/g, ' ')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, ' ');
  return keepNewlines ? s.replace(/\r\n/g, '\n') : s.replace(/\s+/g, ' ').trim();
}

function cleanStr(val, maxLen = 500, fallback = '') {
  const s = sanitizeText(val, false);
  if (!s) return fallback;
  return s.slice(0, maxLen);
}

function defaultBadgeForScore(score) {
  if (score >= 85) return 'Top 1% Material';
  if (score >= 72) return 'Placement Ready';
  if (score >= 58) return 'High Potential';
  return 'Emerging Contender';
}

const TRACK_KEYWORDS = {
  frontend: [
    'react', 'next.js', 'typescript', 'javascript', 'html', 'css', 'tailwind',
    'redux', 'accessibility', 'responsive', 'vite', 'jest', 'vitest', 'rest api', 'git'
  ],
  backend: [
    'node.js', 'python', 'java', 'go', 'postgresql', 'sql', 'mongodb', 'redis',
    'rest api', 'graphql', 'docker', 'kubernetes', 'microservices', 'testing', 'ci/cd', 'git'
  ],
  cloud: [
    'aws', 'azure', 'gcp', 'docker', 'kubernetes', 'terraform', 'linux',
    'ci/cd', 'github actions', 'nginx', 'prometheus', 'grafana', 'python', 'bash', 'git'
  ],
  ai: [
    'python', 'pytorch', 'tensorflow', 'scikit-learn', 'pandas', 'numpy', 'sql',
    'nlp', 'llm', 'rag', 'fastapi', 'docker', 'evaluation', 'hugging face', 'git'
  ],
  intern: [
    'data structures', 'algorithms', 'git', 'sql', 'python', 'java', 'javascript',
    'react', 'node.js', 'rest api', 'testing', 'linux'
  ],
  fullstack: [
    'react', 'next.js', 'node.js', 'express', 'typescript', 'javascript',
    'postgresql', 'sql', 'mongodb', 'rest api', 'git', 'docker', 'testing', 'ci/cd', 'redis'
  ]
};

const ALL_KNOWN_TECH = Array.from(new Set(Object.values(TRACK_KEYWORDS).flat().concat([
  'c++', 'c#', 'spring boot', 'django', 'flask', 'prisma', 'supabase', 'firebase',
  'kafka', 'rabbitmq', 'aws s3', 'ec2', 'lambda', 'oauth', 'jwt', 'graphql',
  'playwright', 'cypress', 'mysql', 'sqlite', 'figma', 'html5', 'css3'
])));

const KEYWORD_ALIASES = {
  'react': ['react', 'react.js', 'reactjs'],
  'next.js': ['next.js', 'nextjs'],
  'node.js': ['node.js', 'nodejs'],
  'postgresql': ['postgresql', 'postgres', 'psql'],
  'sql': ['sql', 'mysql', 'postgresql', 'sqlite', 'pl/sql'],
  'rest api': ['rest api', 'restful', 'rest apis', 'api endpoints'],
  'ci/cd': ['ci/cd', 'github actions', 'jenkins', 'gitlab ci'],
  'testing': ['unit test', 'unit tests', 'jest', 'vitest', 'pytest', 'playwright', 'cypress', 'junit', 'integration test'],
  'data structures': ['data structures', 'dsa'],
  'algorithms': ['algorithms', 'dsa', 'leetcode'],
  'aws': ['aws', 'amazon web services', 'ec2', 's3', 'lambda'],
  'gcp': ['gcp', 'google cloud'],
  'tailwind': ['tailwind', 'tailwindcss'],
  'html': ['html', 'html5'],
  'css': ['css', 'css3'],
  'ai/ml': ['machine learning', 'deep learning', 'ai/ml']
};

const PASSIVE_PHRASES = [
  'worked on', 'helped in', 'helped with', 'helped create', 'responsible for',
  'assisted in', 'assisted with', 'hardworking and passionate', 'team player',
  'good communication', 'fast learner', 'seeking a challenging', 'basic crud'
];

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function textContainsKeyword(lowerText, keyword) {
  const variants = KEYWORD_ALIASES[keyword] || [keyword];
  return variants.some((term) => {
    const escaped = escapeRegex(term);
    // Use non-word boundaries so symbols like c++, ci/cd, node.js match reliably.
    const rx = new RegExp(`(^|[^a-z0-9_])${escaped}($|[^a-z0-9_])`, 'i');
    return rx.test(lowerText);
  });
}

function pickExpectedKeywords(targetRole, jobDescription) {
  const roleLow = String(targetRole || '').toLowerCase();
  let trackKey = 'fullstack';
  if (/frontend|ui|ux|react/i.test(roleLow)) trackKey = 'frontend';
  else if (/backend|server|api/i.test(roleLow)) trackKey = 'backend';
  else if (/cloud|devops|sre|infra/i.test(roleLow)) trackKey = 'cloud';
  else if (/ai|ml|data|machine learning/i.test(roleLow)) trackKey = 'ai';
  else if (/intern|fresher|entry/i.test(roleLow)) trackKey = 'intern';

  const base = TRACK_KEYWORDS[trackKey] || TRACK_KEYWORDS.fullstack;

  if (!jobDescription) return { keywords: base, jdMode: false };

  const jdLow = jobDescription.toLowerCase();
  const jdMatched = ALL_KNOWN_TECH.filter((k) => textContainsKeyword(jdLow, k));
  const combined = Array.from(new Set([...jdMatched, ...base])).slice(0, 18);
  return { keywords: combined, jdMode: jdMatched.length > 0 };
}

/**
 * Deterministic, reproducible ATS inspection of the student's raw text.
 * Grounds the LLM prompt and calibrates scoring so results stay accurate & auditable.
 */
export function analyzeResumeSignals(payload) {
  const text = String(payload.resume_text || '');
  const lower = text.toLowerCase();
  const words = text.trim().split(/\s+/).filter(Boolean);
  const wordCount = words.length;

  let lengthVerdict = 'Optimal (1 page sweet spot)';
  if (wordCount < 160) lengthVerdict = 'Too sparse (add project depth)';
  else if (wordCount < 240) lengthVerdict = 'Slightly concise';
  else if (wordCount > 950) lengthVerdict = 'Too dense (likely 2+ pages)';
  else if (wordCount > 750) lengthVerdict = 'Slightly long';

  const hasEmail = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(text);
  const hasPhone = /(?:\+?\d[\d\s-]{8,14}\d)/.test(text);
  const hasGithub = /github\.com\/[a-z0-9_-]+/i.test(text);
  const hasLinkedin = /linkedin\.com\/in\/[a-z0-9_-]+/i.test(text);
  const hasLiveLinks = /(https?:\/\/)?[a-z0-9.-]+\.(vercel\.app|netlify\.app|herokuapp\.com|github\.io|onrender\.com|railway\.app|web\.app|pages\.dev|fly\.dev)/i.test(text)
    || /https?:\/\/(?!((www\.)?(github\.com\/|linkedin\.com\/)))[a-z0-9.-]+\.[a-z]{2,}/i.test(text)
    || /\blive\s*(demo|url|link)\b/i.test(text);

  const sections = {
    education: /\b(education|academic|b\.e\.|b\.tech|cgpa|university|college)\b/i.test(text),
    skills: /\b(skills|technologies|tech stack|programming|frameworks|tools)\b/i.test(text),
    projects_or_experience: /\b(projects|experience|internship|internships|work history)\b/i.test(text),
    achievements_or_certs: /\b(certifications?|achievements?|awards?|hackathon|activities|leadership)\b/i.test(text)
  };
  const sectionsFound = Object.values(sections).filter(Boolean).length;

  const lines = text.split(/\r?\n|\s+(?=[•‣◦▪❖➤✓]\s+)/).map((l) => l.trim()).filter(Boolean);
  const bulletLines = lines.filter((l) => /^(?:[-*•‣◦▪❖➤✓]|–)\s+.{15,}/.test(l));
  // Strip years, GPAs, and phone numbers before checking real metric values.
  const hasMetricValue = (line) => {
    const cleaned = line
      .replace(/\b(19|20)\d{2}\b/g, ' ')
      .replace(/\b\d(\.\d{1,2})?\s*\/\s*(10(\.0)?|4(\.0)?)\b/g, ' ')
      .replace(/\b\+?\d[\d\s-]{8,14}\d\b/g, ' ');
    return /(\d+(\.\d+)?\s*(%|ms|sec|s\b|x\b|k\b|m\b|\+|lpa|req\/s|rps|qps|tps|events\/s(?:ec)?|requests\/s(?:ec)?|users\/day|users|clients|requests|orders|students|problems|hours?|mins?|mb|kb|gb|fps))|((reduced|improved|increased|cut|boosted|handled|served|processed|saved|achieved|rated|rank|top|solving|solved|under|sub-)\b[^.\n]{0,28}\b\d+)/i.test(cleaned);
  };

  const quantifiedBullets = bulletLines.filter(hasMetricValue).length;
  const anyQuantifiedOutsideBullets = !bulletLines.length ? (hasMetricValue(text) ? 1 : 0) : quantifiedBullets;
  const quantifiedPct = bulletLines.length
    ? Math.round((100 * quantifiedBullets) / bulletLines.length)
    : (anyQuantifiedOutsideBullets ? 40 : 0);

  const detectedBuzzwords = PASSIVE_PHRASES.filter((p) => lower.includes(p));

  const { keywords: expectedKeywords, jdMode } = pickExpectedKeywords(payload.target_role, payload.job_description);
  const matchedKeywords = expectedKeywords.filter((k) => textContainsKeyword(lower, k));
  const missingKeywords = expectedKeywords.filter((k) => !textContainsKeyword(lower, k));
  const keywordMatchPct = expectedKeywords.length
    ? Math.round((100 * matchedKeywords.length) / expectedKeywords.length)
    : 50;

  // Deterministic pillar baselines (0-100)
  let formatScore = 36;
  if (hasEmail) formatScore += 12;
  if (hasPhone) formatScore += 10;
  if (hasGithub) formatScore += 12;
  if (hasLinkedin) formatScore += 8;
  if (hasLiveLinks) formatScore += 6;
  formatScore += sectionsFound * 4; // up to +16
  if (wordCount >= 220 && wordCount <= 750) formatScore += 6;
  else if (wordCount < 150 || wordCount > 1000) formatScore -= 10;
  formatScore = clampInt(formatScore, 15, 98, 60);

  const keywordScore = clampInt(25 + keywordMatchPct * 0.72, 15, 98, 50);

  let quantScore = 25;
  if (quantifiedBullets === 0 && !anyQuantifiedOutsideBullets) quantScore = 22;
  else if (quantifiedBullets === 1) quantScore = 48;
  else if (quantifiedBullets === 2) quantScore = 64;
  else if (quantifiedBullets >= 3) quantScore = Math.min(95, 65 + Math.round(quantifiedPct * 0.3));

  return {
    word_count: wordCount,
    length_verdict: lengthVerdict,
    links: {
      email: hasEmail,
      phone: hasPhone,
      github: hasGithub,
      linkedin: hasLinkedin,
      live_demo: hasLiveLinks
    },
    sections_found: sectionsFound,
    sections,
    bullets_total: bulletLines.length,
    bullets_quantified: quantifiedBullets,
    quantified_pct: quantifiedPct,
    detected_buzzwords: detectedBuzzwords,
    jd_mode: jdMode,
    matched_keywords: matchedKeywords,
    missing_keywords: missingKeywords,
    keyword_match_pct: keywordMatchPct,
    deterministic_baselines: {
      ats_formatting: formatScore,
      keyword_depth: keywordScore,
      quantified_results: quantScore
    }
  };
}

export function validateResumePayload(body = {}) {
  const rawText = sanitizeText(body.resume_text, true).trim();

  if (rawText.length < 50) {
    throw new Error('Paste or upload a complete resume (at least 50 characters).');
  }

  const targetRole = cleanStr(body.target_role, 120, 'Full Stack Developer');
  const jobDescription = cleanStr(body.job_description, 4000, '');
  const titleSeed = cleanStr(body.resume_title, 200, '');
  const resumeTitle = titleSeed || cleanStr(`${targetRole} Resume Review`, 200, 'Resume Review');

  return {
    resume_text: rawText.slice(0, 20000),
    target_role: targetRole,
    resume_title: resumeTitle,
    job_description: jobDescription
  };
}

export function buildResumeReviewPrompt(payload, candidateName = '', signals = null) {
  const name = cleanStr(candidateName, 120, 'Candidate');
  const audit = signals || analyzeResumeSignals(payload);
  const jdBlock = payload.job_description
    ? `\n--- TARGET JOB DESCRIPTION (MATCH AGAINST THIS TOO) ---\n${payload.job_description}\n--- END JOB DESCRIPTION ---\n`
    : '';

  const verifiedFacts = [
    `--- VERIFIED DETERMINISTIC PARSER FACTS (DO NOT CONTRADICT THESE) ---`,
    `Word count: ${audit.word_count} (${audit.length_verdict})`,
    `Links present: Email=${audit.links.email}, Phone=${audit.links.phone}, GitHub=${audit.links.github}, LinkedIn=${audit.links.linkedin}, Live Demo URLs=${audit.links.live_demo}`,
    `Standard sections found (${audit.sections_found}/4): ${JSON.stringify(audit.sections)}`,
    `Bullets found: ${audit.bullets_total}, Quantified bullets with verified numbers: ${audit.bullets_quantified} (${audit.quantified_pct}%)`,
    `Passive/cliche phrases found verbatim: ${audit.detected_buzzwords.length ? audit.detected_buzzwords.join(', ') : 'None detected'}`,
    `Matched ${audit.jd_mode ? 'JD + Track' : 'Track'} keywords (${audit.keyword_match_pct}%): ${audit.matched_keywords.join(', ') || 'None'}`,
    `Missing ${audit.jd_mode ? 'JD + Track' : 'Track'} keywords: ${audit.missing_keywords.join(', ') || 'None'}`,
    `--- END VERIFIED FACTS ---`
  ].join('\n');

  const system = [
    'You are a Principal Engineering Recruiter, ATS Algorithm Architect, and Placement Mentor evaluating student engineering resumes in India.',
    'STRICT TRUST & INTEGRITY RULES:',
    '1. Ground every single critique ONLY in evidence actually present in the resume text and the VERIFIED PARSER FACTS provided.',
    '2. NEVER claim a link/skill is missing if VERIFIED PARSER FACTS confirms it is present, and NEVER claim metrics exist if quantified bullets = 0.',
    '3. For bullet_rewrites: quote original_bullet VERBATIM from the resume. NEVER invent fake user counts, latencies, or percentages — use clear placeholders like [X ms / Y% faster] or [N concurrent requests] and tell the student how to measure them (e.g., Chrome DevTools, Lighthouse, pytest, k6).',
    '4. For Package / CTC potential: give grounded, realistic Indian fresher placement brackets (INR LPA) tied to actual engineering depth and proof of work.',
    '5. Return ONLY a strict valid JSON object matching the requested schema.'
  ].join('\n');

  const user = [
    `Target Role / Placement Track: ${payload.target_role}`,
    `Candidate Name: ${name}`,
    '',
    verifiedFacts,
    jdBlock,
    '--- STUDENT RESUME CONTENT START ---',
    payload.resume_text.slice(0, 10000),
    '--- STUDENT RESUME CONTENT END ---',
    '',
    'Return ONE JSON object with this exact schema:',
    '{',
    `  "candidate_name": "${name}",`,
    `  "target_role": "${payload.target_role}",`,
    '  "overall_score": 68,',
    '  "score_badge": "High Potential",',
    '  "summary_critique": "2-3 honest, specific sentences referencing actual resume contents.",',
    '  "metrics": {',
    `    "ats_formatting": { "score": ${audit.deterministic_baselines.ats_formatting}, "feedback": "Grounded layout, links, and section observation." },`,
    '    "content_impact": { "score": 62, "feedback": "Evaluation of project engineering complexity and ownership." },',
    `    "keyword_depth": { "score": ${audit.deterministic_baselines.keyword_depth}, "feedback": "Alignment with matched/missing keywords." },`,
    `    "quantified_results": { "score": ${audit.deterministic_baselines.quantified_results}, "feedback": "Audit of quantified engineering impact." }`,
    '  },',
    '  "package_prediction": {',
    '    "current_bracket": "₹4.5 – ₹7.0 LPA",',
    '    "current_tier": "IT Services / Early-Stage Startups",',
    '    "current_rationale": "Specific rationale based on current project depth and proof of work.",',
    '    "potential_bracket": "₹10.0 – ₹16.0 LPA",',
    '    "potential_tier": "Mid-to-Tier-1 Product Startups",',
    '    "unlock_requirements": ["Step 1", "Step 2", "Step 3"]',
    '  },',
    '  "strong_points": [{ "title": "Strength", "description": "Evidence from resume.", "tag": "Projects" }],',
    '  "weak_points": [{ "title": "Gap", "description": "Specific weakness.", "impact_level": "High" }],',
    '  "loopholes": [{ "loophole": "Missing proof", "why_it_matters": "Recruiter objection", "how_to_fix": "Actionable fix" }],',
    '  "improvement_areas": [{ "section": "Projects", "critique": "Issue", "action_plan": "Concrete fix" }],',
    '  "word_analysis": {',
    '    "overused_buzzwords": ["worked on", "helped create"],',
    '    "power_replacements": [{ "weak_word": "worked on", "powerful_replacement": "Architected", "usage_example": "Architected a normalized schema supporting [X req/sec]..." }],',
    '    "bullet_rewrites": [{',
    '      "original_bullet": "Exact bullet copied from the student resume",',
    '      "rewritten_bullet": "Google X-Y-Z rewrite using [measured metric] placeholders if no number exists yet",',
    '      "formula_applied": "Google X-Y-Z (Accomplished X measured by Y by doing Z)",',
    '      "why_it_wins": "Why recruiters shortlist this + how to benchmark the metric"',
    '    }]',
    '  },',
    '  "market_comparison": [',
    '    { "aspect": "ATS Formatting & Links", "your_resume": "...", "top_1_percent_standard": "...", "gap_severity": "Moderate" },',
    '    { "aspect": "Quantified Metrics & Proof", "your_resume": "...", "top_1_percent_standard": "...", "gap_severity": "Critical" }',
    '  ],',
    '  "action_checklist": ["Quick win 1", "Quick win 2", "Quick win 3", "Quick win 4", "Quick win 5"],',
    '  "motivation_boost": "Encouraging 1-2 sentence closing mentor message."',
    '}'
  ].join('\n');

  return { system, user };
}

function normMetric(m, fallbackScore) {
  const src = m && typeof m === 'object' ? m : {};
  return {
    score: clampInt(src.score, 0, 100, fallbackScore),
    feedback: cleanStr(src.feedback, 500, 'Add concrete details in this area to strengthen your ATS match.')
  };
}

function calibrateScore(aiScore, detScore, weightDet = 0.65) {
  return clampInt(Math.round(detScore * weightDet + aiScore * (1 - weightDet)), 0, 100, detScore);
}

export function normalizeResumeReview(raw, payload, candidateName = '', precomputedSignals = null) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const audit = precomputedSignals || analyzeResumeSignals(payload);
  const metricsSrc = r.metrics && typeof r.metrics === 'object' ? r.metrics : {};
  const det = audit.deterministic_baselines;

  const aiFormat = normMetric(metricsSrc.ats_formatting, det.ats_formatting);
  const aiImpact = normMetric(metricsSrc.content_impact, 60);
  const aiKeyword = normMetric(metricsSrc.keyword_depth, det.keyword_depth);
  const aiQuant = normMetric(metricsSrc.quantified_results, det.quantified_results);

  // Calibrate quantitative/measurable pillars against verified parser facts so
  // scores never inflate wildly or contradict zero-metric / missing-keyword resumes.
  let quantScore = calibrateScore(aiQuant.score, det.quantified_results, 0.7);
  if (audit.bullets_quantified === 0) quantScore = Math.min(quantScore, 40);

  const metrics = {
    ats_formatting: {
      score: calibrateScore(aiFormat.score, det.ats_formatting, 0.65),
      feedback: aiFormat.feedback
    },
    content_impact: {
      score: aiImpact.score,
      feedback: aiImpact.feedback
    },
    keyword_depth: {
      score: calibrateScore(aiKeyword.score, det.keyword_depth, 0.65),
      feedback: aiKeyword.feedback
    },
    quantified_results: {
      score: quantScore,
      feedback: aiQuant.feedback
    }
  };

  // Weighted formula: Formatting 25% + Content Depth 30% + Keywords 25% + Quantified Results 20%
  const overallScore = clampInt(
    Math.round(
      metrics.ats_formatting.score * 0.25 +
      metrics.content_impact.score * 0.30 +
      metrics.keyword_depth.score * 0.25 +
      metrics.quantified_results.score * 0.20
    ),
    0,
    100
  );
  const scoreBadge = cleanStr(r.score_badge, 80, defaultBadgeForScore(overallScore));

  const pkgSrc = r.package_prediction && typeof r.package_prediction === 'object' ? r.package_prediction : {};
  const unlockReqs = (Array.isArray(pkgSrc.unlock_requirements) ? pkgSrc.unlock_requirements : [])
    .map((x) => cleanStr(x, 260))
    .filter(Boolean)
    .slice(0, 6);

  const strongPoints = (Array.isArray(r.strong_points) ? r.strong_points : [])
    .filter((x) => x && typeof x === 'object')
    .map((x) => ({
      title: cleanStr(x.title, 140, 'Solid Foundation'),
      description: cleanStr(x.description, 450),
      tag: cleanStr(x.tag, 50, 'Core')
    }))
    .filter((x) => x.description || x.title)
    .slice(0, 6);

  const weakPoints = (Array.isArray(r.weak_points) ? r.weak_points : [])
    .filter((x) => x && typeof x === 'object')
    .map((x) => ({
      title: cleanStr(x.title, 140, 'Gap Identified'),
      description: cleanStr(x.description, 450),
      impact_level: /^(high|medium|low)$/i.test(String(x.impact_level ?? '').trim())
        ? cleanStr(x.impact_level, 20)
        : 'Medium'
    }))
    .filter((x) => x.description || x.title)
    .slice(0, 6);

  const loopholes = (Array.isArray(r.loopholes) ? r.loopholes : [])
    .filter((x) => x && typeof x === 'object')
    .map((x) => ({
      loophole: cleanStr(x.loophole, 180),
      why_it_matters: cleanStr(x.why_it_matters, 400),
      how_to_fix: cleanStr(x.how_to_fix, 400)
    }))
    .filter((x) => x.loophole && (x.how_to_fix || x.why_it_matters))
    .slice(0, 6);

  const improvementAreas = (Array.isArray(r.improvement_areas) ? r.improvement_areas : [])
    .filter((x) => x && typeof x === 'object')
    .map((x) => ({
      section: cleanStr(x.section, 100, 'Projects'),
      critique: cleanStr(x.critique, 450),
      action_plan: cleanStr(x.action_plan, 450)
    }))
    .filter((x) => x.critique || x.action_plan)
    .slice(0, 6);

  const STRONG_VERBS = new Set([
    'built', 'designed', 'engineered', 'implemented', 'created', 'developed',
    'led', 'architected', 'optimized', 'deployed', 'tested', 'configured',
    'automated', 'integrated', 'reduced', 'improved', 'launched', 'published'
  ]);
  const wSrc = r.word_analysis && typeof r.word_analysis === 'object' ? r.word_analysis : {};
  const llmBuzzwords = (Array.isArray(wSrc.overused_buzzwords) ? wSrc.overused_buzzwords : [])
    .map((x) => cleanStr(x, 60))
    .filter((x) => x && !STRONG_VERBS.has(x.toLowerCase()) && payload.resume_text.toLowerCase().includes(x.toLowerCase()));
  const overusedBuzzwords = Array.from(new Set([...audit.detected_buzzwords, ...llmBuzzwords])).slice(0, 12);

  const powerReplacements = (Array.isArray(wSrc.power_replacements) ? wSrc.power_replacements : [])
    .filter((x) => x && typeof x === 'object')
    .map((x) => ({
      weak_word: cleanStr(x.weak_word, 60),
      powerful_replacement: cleanStr(x.powerful_replacement, 100),
      usage_example: cleanStr(x.usage_example, 260)
    }))
    .filter((x) => x.weak_word && x.powerful_replacement)
    .slice(0, 8);

  const bulletRewrites = (Array.isArray(wSrc.bullet_rewrites) ? wSrc.bullet_rewrites : [])
    .filter((x) => x && typeof x === 'object')
    .map((x) => ({
      original_bullet: cleanStr(x.original_bullet, 350),
      rewritten_bullet: cleanStr(x.rewritten_bullet, 420),
      formula_applied: cleanStr(x.formula_applied, 140, 'Google X-Y-Z Formula'),
      why_it_wins: cleanStr(x.why_it_wins, 320)
    }))
    .filter((x) => x.original_bullet && x.rewritten_bullet)
    .slice(0, 5);

  const marketComparison = (Array.isArray(r.market_comparison) ? r.market_comparison : [])
    .filter((x) => x && typeof x === 'object')
    .map((x) => ({
      aspect: cleanStr(x.aspect, 100),
      your_resume: cleanStr(x.your_resume, 320),
      top_1_percent_standard: cleanStr(x.top_1_percent_standard, 320),
      gap_severity: /^(critical|moderate|low|strong)$/i.test(String(x.gap_severity ?? '').trim())
        ? cleanStr(x.gap_severity, 30)
        : 'Moderate'
    }))
    .filter((x) => x.aspect && (x.your_resume || x.top_1_percent_standard))
    .slice(0, 8);

  let actionChecklist = (Array.isArray(r.action_checklist) ? r.action_checklist : [])
    .map((x) => cleanStr(x, 260))
    .filter(Boolean)
    .slice(0, 10);

  if (!actionChecklist.length) {
    actionChecklist = [
      'Quantify major project bullets using measured performance metrics (latency, accuracy, test coverage).',
      'Add live deployment URLs and clean GitHub repository links with README architecture notes.',
      'Replace passive phrases ("worked on", "helped") with strong engineering action verbs.'
    ];
  }

  return {
    candidate_name: cleanStr(r.candidate_name, 120, cleanStr(candidateName, 120, 'Candidate')),
    target_role: payload.target_role,
    overall_score: overallScore,
    score_badge: scoreBadge,
    summary_critique: cleanStr(
      r.summary_critique,
      600,
      'Your resume shows foundational technical skills and can improve shortlist rates with quantified outcomes and stronger project proof.'
    ),
    audit: {
      word_count: audit.word_count,
      length_verdict: audit.length_verdict,
      links: audit.links,
      sections_found: audit.sections_found,
      sections: audit.sections,
      bullets_total: audit.bullets_total,
      bullets_quantified: audit.bullets_quantified,
      quantified_pct: audit.quantified_pct,
      jd_mode: audit.jd_mode,
      matched_keywords: audit.matched_keywords,
      missing_keywords: audit.missing_keywords,
      keyword_match_pct: audit.keyword_match_pct,
      scoring_formula: 'Format 25% + Engineering Depth 30% + Keywords 25% + Quantified Impact 20%'
    },
    metrics,
    package_prediction: {
      current_bracket: cleanStr(pkgSrc.current_bracket, 80, '₹4.5 - ₹7.0 LPA'),
      current_tier: cleanStr(pkgSrc.current_tier, 120, 'Tech Services / Early Product'),
      current_rationale: cleanStr(pkgSrc.current_rationale, 450, 'Based on current project complexity and measurable evidence shown.'),
      potential_bracket: cleanStr(pkgSrc.potential_bracket, 80, '₹10.0 - ₹16.0 LPA'),
      potential_tier: cleanStr(pkgSrc.potential_tier, 120, 'Product Engineering / Growth Startups'),
      unlock_requirements: unlockReqs.length ? unlockReqs : ['Deploy projects publicly with benchmarks and tests.']
    },
    strong_points: strongPoints,
    weak_points: weakPoints,
    loopholes,
    improvement_areas: improvementAreas,
    word_analysis: {
      overused_buzzwords: overusedBuzzwords,
      power_replacements: powerReplacements,
      bullet_rewrites: bulletRewrites
    },
    market_comparison: marketComparison,
    action_checklist: actionChecklist,
    motivation_boost: cleanStr(
      r.motivation_boost,
      400,
      'Close one loophole and benchmark your top three project bullets today—consistent weekly iteration compounds fast.'
    )
  };
}
