// generate-weak-spot-drill: Student 1-click "Fix My Weak Spots" micro-drill.
//
// Reads the signed-in student's submitted weak areas via student_quiz_weak_areas(),
// prioritizing dangerous blind spots (high-confidence mistakes) and low accuracy,
// and generates 3-5 ungraded practice MCQs with distractor feedback.

import { callAIJSON, json, requireAuth } from '../_shared/edge.ts';
import {
  buildWeakSpotDrillPrompt,
  normalizeGeneratedQuestions,
  pickWeakTopics
} from '../_shared/quiz.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  const ctx = await requireAuth(req);
  if (ctx instanceof Response) return ctx;

  let body: { quiz_id?: string; count?: number };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Send {"quiz_id": "<uuid>"}.' }, 400);
  }

  const quizId = body.quiz_id ?? '';
  if (!UUID_RE.test(quizId)) {
    return json({ error: 'Send {"quiz_id": "<uuid>"}.' }, 400);
  }

  const count = Math.max(3, Math.min(5, Math.round(Number(body.count) || 4)));

  // Each call spends AI credit: students only, and a few per day (claim_quiz_drill, below).
  if (ctx.profile.role !== 'student') {
    return json({ error: 'Weak-spot drills are for students.' }, 403);
  }

  // Caller-scoped queries verify quiz visibility and enforce "submitted first".
  const [{ data: quiz, error: qErr }, { data: weakAreas, error: wErr }] = await Promise.all([
    ctx.asCaller.from('quizzes').select('id, title, topic').eq('id', quizId).maybeSingle(),
    ctx.asCaller.rpc('student_quiz_weak_areas', { p_quiz_id: quizId, p_student_id: ctx.user.id })
  ]);

  if (qErr) return json({ error: qErr.message }, 500);
  if (!quiz) return json({ error: 'Quiz not found.' }, 404);
  if (wErr) return json({ error: wErr.message }, /Complete and submit/i.test(wErr.message) ? 403 : 400);

  const { error: limitErr } = await ctx.asCaller.rpc('claim_quiz_drill', { p_quiz_id: quizId });
  if (limitErr) {
    return json({ error: limitErr.message }, /limit/i.test(limitErr.message) ? 429 : 400);
  }

  const weakTopics = pickWeakTopics(weakAreas || [], quiz.topic || quiz.title);

  try {
    const { system, user } = buildWeakSpotDrillPrompt(weakTopics, quiz.title, count);
    const raw = await callAIJSON(system, user, { temperature: 0.4, maxTokens: 3500 });
    const questions = normalizeGeneratedQuestions(raw, count, weakTopics[0].topic_tag);
    return json({
      quiz_id: quizId,
      weak_topics: weakTopics,
      questions
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = /Missing GROQ_API_KEY/i.test(msg) ? 503 : 500;
    return json({ error: msg }, status);
  }
});
