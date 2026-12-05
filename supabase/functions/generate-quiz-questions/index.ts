// generate-quiz-questions: AI question generator for faculty and the office admin.
//
// Supports three modes:
//   - topic: generate MCQs from a topic & optional subtopics
//   - notes: generate MCQs strictly from pasted lecture notes / extracted PDF/PPTX text
//   - remix: generate fresh isomorphic questions on the same topic_tags as existing_questions
//
// Keys (GROQ_API_KEY / GEMINI_API_KEY) live only in Edge Function secrets.

import { callAIJSON, json, requireAuth } from '../_shared/edge.ts';
import {
  buildGenerateQuestionsPrompt,
  normalizeGeneratedQuestions,
  validateGeneratePayload
} from '../_shared/quiz.mjs';

// The HOD sees quizzes but doesn't make them.
const STAFF_ROLES = new Set(['faculty', 'admin']);

Deno.serve(async (req) => {
  const ctx = await requireAuth(req);
  if (ctx instanceof Response) return ctx;

  if (!STAFF_ROLES.has(ctx.profile.role)) {
    return json({ error: 'Only a teacher or the office admin can generate quiz questions.' }, 403);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Send JSON payload.' }, 400);
  }

  try {
    const payload = validateGeneratePayload(body);
    const { system, user } = buildGenerateQuestionsPrompt(payload);
    const raw = await callAIJSON(system, user, {
      temperature: payload.mode === 'notes' ? 0.25 : 0.4,
      maxTokens: 6000
    });
    const questions = normalizeGeneratedQuestions(raw, payload.count, payload.topic || 'General');
    return json({ mode: payload.mode, questions });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = /Provide |Paste |Send /i.test(msg) ? 400 : /Missing GROQ_API_KEY/i.test(msg) ? 503 : 500;
    return json({ error: msg }, status);
  }
});
