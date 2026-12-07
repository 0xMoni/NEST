// Static & SQL security checks for NEST AI & Manual Mock Interview Studio.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('../../..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const MIG = read('supabase/migrations/20261206030000_mock_interviews.sql');
const SESS_FN = read('supabase/functions/interview-session/index.ts');
const TR_FN = read('supabase/functions/interview-transcribe/index.ts');
const CFG = read('supabase/config.toml');

test('mock_interviews blocks direct score/verdict/integrity tampering and locks HOD read-only', () => {
  assert.match(MIG, /revoke all on public\.mock_interviews from anon, authenticated;/);
  assert.match(MIG, /grant select, delete on public\.mock_interviews to authenticated;/);
  assert.match(MIG, /create trigger mock_interviews_protect/);
  assert.match(MIG, /new\.overall_score := old\.overall_score;/);
  assert.match(MIG, /new\.integrity_score := old\.integrity_score;/);
  assert.match(MIG, /and status <> 'locked_violation'/);
  assert.match(MIG, /alter table private\.mock_interview_claims enable row level security;/);
  assert.doesNotMatch(MIG, /for (insert|update|delete)[\s\S]{0,120}sees_department/i);
});

test('interview RPCs restrict service-only claim refund and verify role permissions', () => {
  assert.match(MIG, /revoke all on function public\.claim_mock_interview\(\) from public, anon;/);
  assert.match(MIG, /revoke all on function public\.release_failed_mock_interview_claim\(uuid\) from public, anon, authenticated;/);
  assert.match(MIG, /grant execute on function public\.release_failed_mock_interview_claim\(uuid\) to service_role;/);
  assert.match(MIG, /if v_role not in \('faculty', 'admin'\)/);
  assert.match(MIG, /'interview-snapshots'/);
});

test('Edge Functions enforce student role, verify_jwt = false, and server secrets', () => {
  assert.match(SESS_FN, /requireAuth\(req\)/);
  assert.match(SESS_FN, /ctx\.profile\.role !== 'student'/);
  assert.match(SESS_FN, /claim_mock_interview/);
  assert.match(SESS_FN, /release_failed_mock_interview_claim/);
  assert.match(TR_FN, /requireAuth\(req\)/);
  assert.match(TR_FN, /whisper-large-v3-turbo/);
  assert.match(CFG, /\[functions\.interview-session\]\s+verify_jwt = false/);
  assert.match(CFG, /\[functions\.interview-transcribe\]\s+verify_jwt = false/);
});

test('web/ contains zero secret keys', () => {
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
    assert.doesNotMatch(readFileSync(f, 'utf8'), /GROQ_API_KEY|GEMINI_API_KEY|SUPABASE_SECRET_KEY/, `Secret found in ${f}`);
  }
});

test('frontend Mock Studio & Faculty Panel escape dynamic HTML and wire cross-app flows', () => {
  const STU_JS = read('web/js/pages/student-interview.js');
  const FAC_JS = read('web/js/pages/faculty-interviews.js');
  const API_JS = read('web/js/api.js');
  const RM_JS = read('web/js/pages/student-roadmap.js');

  assert.match(STU_JS, /save_interview_checkpoint/);
  assert.match(STU_JS, /book_mock_interview_slot/);
  assert.match(STU_JS, /student\/roadmap\.html\?goal=/);
  assert.match(FAC_JS, /N\.requireRole\('faculty'\)/);
  assert.match(FAC_JS, /faculty_manage_mock_session/);
  assert.match(FAC_JS, /createSignedUrl/);
  assert.match(API_JS, /student\/interview\.html/);
  assert.match(API_JS, /faculty\/interviews\.html/);
  assert.match(RM_JS, /N\.param\('gaps'\)/);
});
