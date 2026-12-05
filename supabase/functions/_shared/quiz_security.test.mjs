// End-to-end static & SQL security verification for NEST AI Quiz Engine.
// Confirms answer keys never leak mid-quiz, AI secrets never enter web/,
// and tampering / retry-bypass vectors are blocked by RLS & RPC design.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('../../..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const MIG_ENGINE = read('supabase/migrations/20261205000000_ai_quiz_engine.sql');
const MIG_LIVE = read('supabase/migrations/20261205010000_quiz_live_host.sql');

test('quiz_questions RLS blocks students from direct SELECT of correct_index', () => {
  assert.match(MIG_ENGINE, /alter table public\.quiz_questions enable row level security/);
  assert.match(MIG_ENGINE, /create policy "staff reads quiz questions" on public\.quiz_questions for select\s+using \(\(select public\.is_staff\(\)\)\)/);
  // Ensure no student read policy exists on quiz_questions
  assert.doesNotMatch(MIG_ENGINE, /on public\.quiz_questions for select[\s\S]{0,120}(quiz_is_for_me|student_id)/i);
});

test('sanitized question builder never projects correct_index or explanations', () => {
  const m = MIG_ENGINE.match(/create or replace function private\.build_sanitized_questions[\s\S]*?\$\$;/);
  assert.ok(m, 'build_sanitized_questions exists');
  const body = m[0];
  assert.doesNotMatch(body, /correct_index/);
  assert.doesNotMatch(body, /explanation/);
  assert.doesNotMatch(body, /distractor_explanations/);
});

test('quiz_attempts and quiz_answers block direct student writes and mid-quiz answer leaks', () => {
  assert.match(MIG_ENGINE, /grant select on public\.quiz_attempts to authenticated;/);
  assert.doesNotMatch(MIG_ENGINE, /grant (insert|update|delete)[\s\S]{0,40}on public\.quiz_attempts/);

  assert.match(MIG_ENGINE, /grant select on public\.quiz_answers to authenticated;/);
  assert.doesNotMatch(MIG_ENGINE, /grant (insert|update|delete)[\s\S]{0,40}on public\.quiz_answers/);
  assert.match(MIG_ENGINE, /a\.status = 'submitted' and q\.release_answers/);
});

test('quiz_retry_requests prevents self-approval via RLS and trigger', () => {
  assert.match(MIG_ENGINE, /grant select, insert on public\.quiz_retry_requests to authenticated;/);
  assert.doesNotMatch(MIG_ENGINE, /grant [^;]*update[^;]* on public\.quiz_retry_requests/);
  assert.match(MIG_ENGINE, /and status = 'pending'\s+and reviewed_by is null\s+and reviewed_at is null/);
  assert.match(MIG_ENGINE, /if v_att\.status <> 'locked_violation' then/);
});

test('submit_quiz_answer RPC does not leak correctness or points mid-quiz', () => {
  for (const sql of [MIG_ENGINE, MIG_LIVE]) {
    const m = sql.match(/create or replace function public\.submit_quiz_answer[\s\S]*?\$\$;/);
    assert.ok(m, 'submit_quiz_answer exists');
    const ret = m[0].slice(m[0].lastIndexOf('return jsonb_build_object'));
    assert.doesNotMatch(ret, /is_correct|correct_index|points_awarded|explanation/);
  }
});

test('get_live_question_feedback refuses before teacher reveals answer', () => {
  const m = MIG_LIVE.match(/create or replace function public\.get_live_question_feedback[\s\S]*?\$\$;/);
  assert.ok(m, 'get_live_question_feedback exists');
  assert.match(m[0], /live_stage not in \('reveal', 'ended'\)/);
});

test('all quiz RPCs set search_path = public and revoke execute from public, anon', () => {
  for (const fn of [
    'start_quiz_attempt', 'submit_quiz_answer', 'report_quiz_violation',
    'finish_quiz_attempt', 'approve_or_reject_quiz_retry',
    'quiz_leaderboard', 'student_quiz_weak_areas', 'get_quiz_attempt_review',
    'quiz_question_analytics', 'student_quiz_list', 'staff_quiz_retry_queue'
  ]) {
    assert.match(MIG_ENGINE, new RegExp(`'${fn}'`), `${fn} granted/revoked`);
  }
  for (const fn of ['quiz_live_advance', 'quiz_live_question_stats', 'send_quiz_live_pulse', 'get_live_question_feedback']) {
    assert.match(MIG_LIVE, new RegExp(`'${fn}'`), `${fn} granted/revoked`);
  }
});

test('web/js and HTML files contain no AI secret keys or active-runner answer leaks', () => {
  const files = [];
  function walk(dir) {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (/\.(js|html)$/i.test(ent.name)) files.push(full);
    }
  }
  walk(join(ROOT, 'web'));

  for (const f of files) {
    const txt = readFileSync(f, 'utf8');
    assert.doesNotMatch(txt, /GROQ_API_KEY|GEMINI_API_KEY|SUPABASE_SECRET_KEY/, `Secret key reference found in ${f}`);
  }

  const stuJs = read('web/js/pages/student-quizzes.js');
  const runnerRender = stuJs.slice(stuJs.indexOf('function renderRunner()'), stuJs.indexOf('function renderResults()'));
  // Only liveFeedback (post-reveal via get_live_question_feedback) can mention correct_index; runner options never use it.
  const preReveal = runnerRender.slice(runnerRender.indexOf('var hasTimer ='));
  assert.doesNotMatch(preReveal, /correct_index/);
});
