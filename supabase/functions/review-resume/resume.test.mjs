// node --test supabase/functions/review-resume/resume.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeResumeSignals,
  buildResumeReviewPrompt,
  normalizeResumeReview,
  validateResumePayload
} from '../_shared/resume.mjs';

test('validateResumePayload rejects short text and normalizes defaults/limits', () => {
  assert.throws(() => validateResumePayload({ resume_text: 'too short' }), /at least 50/);

  const longResume = 'Built distributed caching layer and React UI. '.repeat(600);
  const ok = validateResumePayload({
    resume_text: longResume,
    target_role: '   ',
    resume_title: '  Aarav_CV.pdf  ',
    job_description: '  Looking for React, Node.js, PostgreSQL experience.  '
  });

  assert.equal(ok.resume_text.length, 20000);
  assert.equal(ok.target_role, 'Full Stack Developer');
  assert.equal(ok.resume_title, 'Aarav_CV.pdf');
  assert.match(ok.job_description, /PostgreSQL/);
});

test('buildResumeReviewPrompt includes candidate, role, resume text, and optional JD', () => {
  const payload = validateResumePayload({
    resume_text: 'Aarav Sharma — B.E. CSE. Built full-stack attendance portal using PostgreSQL and Supabase.',
    target_role: 'Backend Engineer',
    job_description: 'Must know PostgreSQL row-level security and Node.js REST APIs.'
  });

  const { system, user } = buildResumeReviewPrompt(payload, 'Aarav Sharma');
  assert.match(system, /Principal Engineering Recruiter/);
  assert.match(user, /Backend Engineer/);
  assert.match(user, /TARGET JOB DESCRIPTION/);
  assert.match(user, /Supabase/);
});

test('normalizeResumeReview clamps out-of-range scores and fills safe defaults', () => {
  const payload = validateResumePayload({
    resume_text: 'Diya Reddy — Software Engineer Intern. Worked on React, Node.js, SQL, Docker projects with live deployments.',
    target_role: 'Frontend Engineer'
  });

  const norm = normalizeResumeReview({
    overall_score: 145,
    metrics: {
      ats_formatting: { score: -12, feedback: 'Avoid two-column tables.' },
      content_impact: { score: 'not-a-number' },
      keyword_depth: { score: 88, feedback: 'Strong React stack.' },
      quantified_results: { score: 40, feedback: 'Add metrics.' }
    },
    weak_points: [
      { title: 'No metrics', description: 'Add numbers.', impact_level: 'High' },
      { title: 'Invalid', impact_level: 'Extreme' }
    ],
    word_analysis: {
      overused_buzzwords: ['worked on', '', 'never_in_resume_phrase'],
      bullet_rewrites: [
        { original_bullet: 'Worked on app', rewritten_bullet: 'Engineered app reducing load time by [X% / ms]' },
        { original_bullet: 'Incomplete without rewrite' }
      ]
    },
    action_checklist: []
  }, payload, 'Diya Reddy');

  assert.equal(norm.metrics.ats_formatting.score >= 0 && norm.metrics.ats_formatting.score <= 100, true);
  assert.equal(norm.metrics.content_impact.score, 60);
  // Zero quantified metrics in text must keep quantified_results capped (<= 40) even if AI guesses high.
  assert.equal(norm.metrics.quantified_results.score <= 40, true);
  // Overall score matches exact calibrated weighted formula: 25/30/25/20.
  const expectedOverall = Math.round(
    norm.metrics.ats_formatting.score * 0.25 +
    norm.metrics.content_impact.score * 0.30 +
    norm.metrics.keyword_depth.score * 0.25 +
    norm.metrics.quantified_results.score * 0.20
  );
  assert.equal(norm.overall_score, expectedOverall);
  assert.equal(norm.weak_points[1].impact_level, 'Medium');
  assert.deepEqual(norm.word_analysis.overused_buzzwords, ['worked on']);
  assert.equal(norm.word_analysis.bullet_rewrites.length, 1);
  assert.ok(norm.action_checklist.length >= 3);
  assert.ok(norm.audit && Array.isArray(norm.audit.matched_keywords));
  assert.equal(norm.candidate_name, 'Diya Reddy');
  assert.equal(norm.target_role, 'Frontend Engineer');
});

test('analyzeResumeSignals detects links, quantified metrics, passive phrases, and JD/track keywords', () => {
  const payload = validateResumePayload({
    resume_text: [
      'AARAV SHARMA | aarav@gmail.com | +91 9876543210 | github.com/aarav | linkedin.com/in/aarav',
      'EDUCATION: B.E. CSE (2023 - 2027), CGPA 8.4/10',
      'SKILLS: React, TypeScript, Node.js, PostgreSQL, Docker, Git',
      'PROJECTS: NEST Portal (nest.vercel.app)',
      '- Engineered PostgreSQL indexing reducing query latency by 62% for 500+ students.',
      '- Worked on an attendance dashboard in React and TypeScript.'
    ].join('\n'),
    target_role: 'Full Stack Developer',
    job_description: 'Looking for React, TypeScript, PostgreSQL, and Redis experience.'
  });

  const sig = analyzeResumeSignals(payload);
  assert.equal(sig.links.email, true);
  assert.equal(sig.links.github, true);
  assert.equal(sig.links.linkedin, true);
  assert.equal(sig.links.live_demo, true);
  assert.equal(sig.bullets_total, 2);
  assert.equal(sig.bullets_quantified, 1);
  assert.equal(sig.quantified_pct, 50);
  assert.ok(sig.detected_buzzwords.includes('worked on'));
  assert.ok(sig.matched_keywords.includes('react'));
  assert.ok(sig.matched_keywords.includes('postgresql'));
  assert.ok(sig.missing_keywords.includes('redis'));
  assert.equal(sig.jd_mode, true);
});

test('analyzeResumeSignals and validateResumePayload handle inline PDF bullets, req/s metrics, ligatures, and PUA glyphs', () => {
  const payload = validateResumePayload({
    resume_text: 'PRAPHUL \uF09B \uFB01rst draft • Built distributed service with React and Node.js handling 50 req/s cleanly. • Improved database cache throughput by 40% across 500 users.\u0000\uD800',
    resume_title: 'Test\u0000PDF'
  });

  assert.equal(payload.resume_title, 'Test PDF');
  assert.doesNotMatch(payload.resume_title, /\u0000/);
  assert.match(payload.resume_text, /first draft/);
  assert.doesNotMatch(payload.resume_text, /[\u0000\uF09B\uD800]/);

  const sig = analyzeResumeSignals(payload);
  assert.equal(sig.bullets_total, 2);
  assert.equal(sig.bullets_quantified, 2);
  assert.equal(sig.quantified_pct, 100);

  const norm = normalizeResumeReview({
    word_analysis: { overused_buzzwords: ['Built', 'worked on'] }
  }, payload, 'Praphul', sig);
  // Strong engineering verbs must never be echoed back as passive buzzwords.
  assert.deepEqual(norm.word_analysis.overused_buzzwords, []);
});
