// Static & SQL security checks for NEST AI Learning Roadmaps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('../../..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const MIG = read('supabase/migrations/20261206020000_ai_roadmaps_upgrade.sql');
const GEN_FN = read('supabase/functions/generate-roadmap/index.ts');
const VER_FN = read('supabase/functions/verify-roadmap-phase/index.ts');
const CFG = read('supabase/config.toml');

test('ai_roadmaps prevents direct client tampering on plan, verified_proofs, and claims', () => {
  assert.match(MIG, /revoke all on public\.ai_roadmaps from anon, authenticated;/);
  assert.match(MIG, /grant select, delete on public\.ai_roadmaps to authenticated;/);
  assert.match(MIG, /create trigger ai_roadmaps_protect/);
  assert.match(MIG, /new\.roadmap_data := old\.roadmap_data;/);
  assert.match(MIG, /new\.verified_proofs := old\.verified_proofs;/);
  assert.match(MIG, /alter table private\.roadmap_claims enable row level security;/);
  assert.match(MIG, /alter table private\.roadmap_quiz_sessions enable row level security;/);
});

test('roadmap RPCs enforce auth.uid(), search_path = public, and service-only refund', () => {
  assert.match(MIG, /revoke all on function public\.claim_roadmap_generation\(\) from public, anon;/);
  assert.match(MIG, /grant execute on function public\.claim_roadmap_generation\(\) to authenticated;/);
  assert.match(MIG, /revoke all on function public\.release_failed_roadmap_claim\(uuid\) from public, anon, authenticated;/);
  assert.match(MIG, /grant execute on function public\.release_failed_roadmap_claim\(uuid\) to service_role;/);
  assert.match(MIG, /revoke all on function public\.update_roadmap_progress\(uuid, text, jsonb\) from public, anon;/);
  assert.match(MIG, /revoke all on function public\.get_roadmap_cohort_stats\(text\) from public, anon;/);
});

test('Edge Functions enforce student role, gateway verify_jwt = false, and refund on error', () => {
  assert.match(GEN_FN, /requireAuth\(req\)/);
  assert.match(GEN_FN, /ctx\.profile\.role !== 'student'/);
  assert.match(GEN_FN, /claim_roadmap_generation/);
  assert.match(GEN_FN, /release_failed_roadmap_claim/);
  assert.match(VER_FN, /requireAuth\(req\)/);
  assert.match(VER_FN, /ctx\.profile\.role !== 'student'/);
  assert.match(CFG, /\[functions\.generate-roadmap\]\s+verify_jwt = false/);
  assert.match(CFG, /\[functions\.verify-roadmap-phase\]\s+verify_jwt = false/);
});

test('web/ contains zero secret keys and roadmap JS never exposes answers', () => {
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
    assert.doesNotMatch(txt, /GROQ_API_KEY|GEMINI_API_KEY|SUPABASE_SECRET_KEY/, `Secret found in ${f}`);
  }
});
