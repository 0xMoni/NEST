// node --test supabase/functions/interview-session/interview.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeSpeechMetrics,
  buildAnswerTurnPrompt,
  buildCodeReviewPrompt,
  buildScorecardPrompt,
  buildStartInterviewPrompt,
  normalizeInterviewScorecard,
  pickCodingTaskForRole,
  validateStartInterviewPayload
} from '../_shared/interview.mjs';

test('validateStartInterviewPayload clamps question counts and defaults safely', () => {
  const p = validateStartInterviewPayload({
    round_type: 'technical',
    target_role: '  AI / ML Engineer ',
    question_count: 25,
    strict_mode: false
  });
  assert.equal(p.round_type, 'technical');
  assert.equal(p.target_role, 'AI / ML Engineer');
  assert.equal(p.question_count, 6);
  assert.equal(p.strict_mode, false);
  assert.equal(p.capture_mode, 'voice_only');

  const noCamSpoof = validateStartInterviewPayload({ capture_mode: 'text_only', strict_mode: true });
  assert.equal(noCamSpoof.capture_mode, 'text_only');
  assert.equal(noCamSpoof.strict_mode, false);
});

test('pickCodingTaskForRole matches domain tracks cleanly and includes runnable tests + hints', () => {
  const fsTask = pickCodingTaskForRole('Full Stack Developer');
  assert.equal(fsTask.id, 'rate-limiter-window');
  assert.equal(fsTask.hints.length, 2);
  assert.ok(fsTask.js_tests.length >= 2);

  const aiTask = pickCodingTaskForRole('AI / ML & Data Science Engineer');
  assert.equal(aiTask.id, 'cosine-top-k');
});

test('analyzeSpeechMetrics computes WPM, filler word hits, and STAR framework signals', () => {
  const sp = analyzeSpeechMetrics(
    'During my semester project when API latency spiked, my task was to cut DB load, so I implemented Redis caching which reduced p95 latency by 45% for 500 users, um basically it worked cleanly.',
    20,
    'hr'
  );
  assert.ok(sp.wpm > 80);
  assert.equal(sp.filler_count, 2);
  assert.equal(sp.star.situation, true);
  assert.equal(sp.star.task, true);
  assert.equal(sp.star.action, true);
  assert.equal(sp.star.result, true);
  assert.equal(sp.star_count, 4);
});

test('prompt builders ground in resume context, coding task transition, and oral defense', () => {
  const start = buildStartInterviewPrompt({ resume_title: 'Resume.pdf', bullet_claims: ['Built Redis rate limiter'] }, { target_role: 'Backend', round_type: 'full_panel' }, 'Praphul');
  assert.match(start.user, /Redis rate limiter/);

  const codingTurn = buildAnswerTurnPrompt({ target_role: 'Full Stack', round_type: 'full_panel', qa_history: [{ question: 'Q1?' }] }, 'I normalized tables.', { words: 3, star_count: 1, filler_count: 0 }, 4, true);
  assert.match(codingTurn.user, /Trigger Coding Drawer Next: true/);

  const codeRev = buildCodeReviewPrompt({ target_role: 'Backend', coding_task: { title: 'Rate Limiter', prompt: 'Allow' } }, 'function allow() { return true; }', 'javascript', '2/2 passed');
  assert.match(codeRev.user, /oral_followup_question/);

  const scPrompt = buildScorecardPrompt({ target_role: 'Backend', round_type: 'full_panel', integrity_score: 90, integrity_events: [], qa_history: [] });
  assert.match(scPrompt.user, /Integrity Score: 90\/100/);
});

test('normalizeInterviewScorecard enforces weighted calibration and blocks unearned scores', () => {
  const emptySess = {
    integrity_score: 100,
    round_type: 'full_panel',
    resume_context: { question_budget: 4 },
    qa_history: [{ question: 'Tell me about your project.', answer: null }]
  };
  const zeroSc = normalizeInterviewScorecard({ pillars: { technical: 85, coding: 90, resume_fit: 85, communication: 80 } }, emptySess);
  assert.equal(zeroSc.overall_score, 0);
  assert.match(zeroSc.verdict, /Incomplete/i);

  const session = {
    integrity_score: 88,
    round_type: 'full_panel',
    resume_context: { question_budget: 2 },
    code_submission: { code: 'function allowRequest(t, n, l, w) { return t.filter(x => x > n - w).length < l; }' },
    code_followup: { code_score: 80 },
    qa_history: [
      { answer: 'We used Redis read-through caching with composite indexing.', speech: { wpm: 130, filler_count: 1 }, evaluation: { score: 75 } },
      { answer: 'The loop scans O(n) and handles window boundaries safely.', speech: { wpm: 150, filler_count: 2 }, evaluation: { score: 85 } }
    ]
  };
  const sc = normalizeInterviewScorecard({
    pillars: { technical: 80, coding: 90, resume_fit: 70, communication: 80 },
    resume_consistency: [{ claim: 'Built React portal', status: 'Defended Well', note: 'Solid explanation' }],
    weak_topics: ['Caching']
  }, session);

  assert.equal(sc.pillars.coding, 84);
  assert.equal(sc.overall_score, 80);
  assert.equal(sc.verdict, 'Placement Ready');
  assert.equal(sc.speech_summary.avg_wpm, 140);
  assert.equal(sc.speech_summary.total_fillers, 3);
  assert.equal(sc.resume_consistency[0].status, 'Defended Well');
});
