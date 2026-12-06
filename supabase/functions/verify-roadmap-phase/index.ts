// verify-roadmap-phase: Server-graded 3-question Phase Mastery Micro-Quiz.
//
// - mode: 'start'  -> generates 3 phase-specific questions, strips answers,
//                     returns encrypted quiz_token (AES-GCM keyed by server secret).
// - mode: 'submit' -> decrypts & validates quiz_token, grades answers server-side,
//                     and writes Proof-of-Work badge into verified_proofs if score >= 2/3.

import { callAIJSON, json, requireAuth } from '../_shared/edge.ts';
import {
  buildPhaseQuizPrompt,
  normalizePhaseQuiz,
  openQuizPayload,
  sealQuizPayload
} from '../_shared/roadmap.mjs';

function getSealSecret(): string {
  try {
    const k = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default;
    if (k) return k;
  } catch { /* ignore */ }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || Deno.env.get('GROQ_API_KEY') || 'nest-phase-secret';
}

Deno.serve(async (req) => {
  const ctx = await requireAuth(req);
  if (ctx instanceof Response) return ctx;

  if (ctx.profile.role !== 'student') {
    return json({ error: 'Only student accounts can verify roadmap phases.' }, 403);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Send JSON payload.' }, 400);
  }

  const mode = String(body.mode || 'start');
  const roadmapId = String(body.roadmap_id || '').trim();
  const phaseId = String(body.phase_id || '').trim();
  if (!roadmapId || !phaseId) {
    return json({ error: 'roadmap_id and phase_id are required.' }, 400);
  }

  const { data: row, error: rowErr } = await ctx.admin
    .from('ai_roadmaps')
    .select('id, student_id, career_goal, roadmap_data, verified_proofs')
    .eq('id', roadmapId)
    .eq('student_id', ctx.user.id)
    .maybeSingle();

  if (rowErr || !row) {
    return json({ error: 'Roadmap not found or access denied.' }, 404);
  }

  const phases = ((row as { roadmap_data?: { phases?: Array<Record<string, unknown>> } }).roadmap_data?.phases) || [];
  const phase = phases.find((p) => String(p.id) === phaseId);
  if (!phase) {
    return json({ error: 'Phase not found in this roadmap.' }, 404);
  }

  const secret = getSealSecret();

  if (mode === 'start') {
    if (!Deno.env.get('GROQ_API_KEY') && !Deno.env.get('GEMINI_API_KEY')) {
      return json({ error: 'AI service is not configured yet.' }, 503);
    }

    try {
      const { system, user } = buildPhaseQuizPrompt(row.career_goal, phase);
      const raw = await callAIJSON(system, user, { temperature: 0.3, maxTokens: 1600 });
      const questions = normalizePhaseQuiz(raw);
      const quizToken = await sealQuizPayload(secret, {
        uid: ctx.user.id,
        roadmap_id: roadmapId,
        phase_id: phaseId,
        exp: Date.now() + 30 * 60 * 1000,
        answers: questions.map((q) => q.correct_index),
        explanations: questions.map((q) => q.explanation)
      });

      return json({
        phase_id: phaseId,
        phase_title: phase.title,
        quiz_token: quizToken,
        questions: questions.map((q) => ({ prompt: q.prompt, options: q.options }))
      });
    } catch (err) {
      const errObj = err as Error & { status?: number };
      const msg = errObj instanceof Error ? errObj.message : String(err);
      return json({ error: msg }, errObj?.status === 429 ? 429 : 500);
    }
  }

  if (mode === 'submit') {
    const token = String(body.quiz_token || '');
    const answers = Array.isArray(body.answers) ? body.answers.map(Number) : [];
    if (!token || answers.length !== 3) {
      return json({ error: 'Submit answers to all 3 questions.' }, 400);
    }

    let sealed: { uid: string; roadmap_id: string; phase_id: string; exp: number; answers: number[]; explanations: string[] };
    try {
      sealed = await openQuizPayload(secret, token);
    } catch {
      return json({ error: 'Verification session expired or invalid. Restart the micro-quiz.' }, 400);
    }

    if (
      sealed.uid !== ctx.user.id ||
      sealed.roadmap_id !== roadmapId ||
      sealed.phase_id !== phaseId ||
      Date.now() > sealed.exp
    ) {
      return json({ error: 'Verification session expired. Start a fresh micro-quiz.' }, 400);
    }

    let score = 0;
    const feedback = sealed.answers.map((correctIdx, i) => {
      const isRight = answers[i] === correctIdx;
      if (isRight) score++;
      return {
        correct: isRight,
        correct_index: correctIdx,
        explanation: sealed.explanations[i] || ''
      };
    });

    const passed = score >= 2;
    let verifiedProofs = (row.verified_proofs && typeof row.verified_proofs === 'object' ? row.verified_proofs : {}) as Record<string, unknown>;

    if (passed) {
      verifiedProofs = {
        ...verifiedProofs,
        [phaseId]: {
          type: 'quiz',
          score,
          total: 3,
          verified_at: new Date().toISOString()
        }
      };
      const { error: updErr } = await ctx.admin
        .from('ai_roadmaps')
        .update({ verified_proofs: verifiedProofs, updated_at: new Date().toISOString() })
        .eq('id', roadmapId)
        .eq('student_id', ctx.user.id);
      if (updErr) return json({ error: updErr.message }, 500);
    }

    return json({ passed, score, total: 3, feedback, verified_proofs: verifiedProofs });
  }

  return json({ error: 'Invalid mode. Use start or submit.' }, 400);
});
