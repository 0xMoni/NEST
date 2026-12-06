// Static & SQL security checks for NEST AI Resume / ATS Scorer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('../../..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const MIG = read('supabase/migrations/20261206000000_ai_resumes.sql');
const REFUND_MIG = read('supabase/migrations/20261206010000_resume_claim_refund.sql');
const FN = read('supabase/functions/review-resume/index.ts');
const CFG = read('supabase/config.toml');

test('ai_resume_reviews prevents students from inserting or modifying scores via REST', () => {
  assert.match(MIG, /alter table public\.ai_resume_reviews enable row level security/);
  assert.match(MIG, /revoke all on public\.ai_resume_reviews from anon, authenticated;/);
  assert.match(MIG, /grant select, delete on public\.ai_resume_reviews to authenticated;/);
  assert.match(MIG, /grant update \(checklist_state, resume_title\) on public\.ai_resume_reviews to authenticated;/);
  assert.doesNotMatch(MIG, /grant[^;]*insert[^;]*on public\.ai_resume_reviews/);
  assert.match(MIG, /create trigger ai_resume_reviews_protect/);
});

test('ai_resume_reviews allows read-only mentor & department access without HOD writes', () => {
  assert.match(MIG, /public\.mentors\(student_id\)/);
  assert.match(MIG, /\(select public\.sees_department\(\)\)/);
  assert.doesNotMatch(MIG, /for (update|delete)[\s\S]{0,100}sees_department/i);
});

test('claim_resume_review enforces student role, advisory lock, search_path, and no anon execute', () => {
  const m = MIG.match(/create or replace function public\.claim_resume_review\(\)[\s\S]*?\$\$;/);
  assert.ok(m, 'claim_resume_review exists');
  assert.match(m[0], /set search_path = public/);
  assert.match(m[0], /v_role is distinct from 'student'/);
  assert.match(m[0], /pg_advisory_xact_lock/);
  assert.match(MIG, /revoke all on function public\.claim_resume_review\(\) from public, anon;/);
  assert.match(MIG, /grant execute on function public\.claim_resume_review\(\) to authenticated;/);
});

test('release_failed_resume_claim restricts execution strictly to service_role', () => {
  assert.match(REFUND_MIG, /create or replace function public\.release_failed_resume_claim\(p_student_id uuid\)/);
  assert.match(REFUND_MIG, /set search_path = public/);
  assert.match(REFUND_MIG, /revoke all on function public\.release_failed_resume_claim\(uuid\) from public, anon, authenticated;/);
  assert.match(REFUND_MIG, /grant execute on function public\.release_failed_resume_claim\(uuid\) to service_role;/);
  assert.match(FN, /ctx\.admin\.rpc\('release_failed_resume_claim'/);
});

test('review-resume Edge Function enforces student auth, server AI keys, and gateway config', () => {
  assert.match(FN, /requireAuth\(req\)/);
  assert.match(FN, /ctx\.profile\.role !== 'student'/);
  assert.match(FN, /claim_resume_review/);
  assert.match(FN, /ctx\.admin\s*\.\s*from\('ai_resume_reviews'\)/);
  assert.match(CFG, /\[functions\.review-resume\]\s+verify_jwt = false/);
});

test('web/ contains zero AI secret keys', () => {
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
    assert.doesNotMatch(txt, /GROQ_API_KEY|GEMINI_API_KEY|SUPABASE_SECRET_KEY/, `Secret key found in ${f}`);
  }

  const resumeJs = read('web/js/pages/student-resume.js');
  assert.doesNotMatch(resumeJs, /api\.groq\.com|generativelanguage\.googleapis\.com/i);
  assert.match(resumeJs, /functions\.invoke\('review-resume'/);

  const reportJs = read('web/js/pages/student-report.js');
  assert.match(reportJs, /ai_resume_reviews/);
  assert.doesNotMatch(reportJs, /from\('ai_resume_reviews'\)[\s\S]{0,120}\.(insert|update|delete)\(/);
});
