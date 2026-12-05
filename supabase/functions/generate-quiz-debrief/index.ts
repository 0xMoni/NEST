// generate-quiz-debrief: 60-Second Next-Class Debrief Card for teachers and the office admin.
//
// Aggregates exact submitted quiz_answers + confidence levels + students < 40%
// server-side, asks the AI model for teaching diagnosis & re-teach tip, and
// caches the result in quiz_debriefs, which only staff can read (it names
// the students below 40%, so it can't live on quizzes, which students read).

import { callAIJSON, json, requireAuth, selectAll } from '../_shared/edge.ts';
import {
  aggregateDebriefInputs,
  buildDebriefPrompt,
  normalizeDebrief
} from '../_shared/quiz.mjs';

// The HOD reads a debrief but doesn't generate one: the HOD changes nothing.
const STAFF_ROLES = new Set(['faculty', 'admin']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type AttemptRow = {
  id: string;
  student_id: string;
  attempt_no: number;
  status: string;
  question_order: string[];
  score: number;
  max_score: number;
  correct_count: number;
  profiles?: { full_name: string | null; usn: string | null } | null;
};

type AnswerRow = {
  attempt_id: string;
  question_id: string;
  selected_index: number;
  confidence_level: string;
  is_correct: boolean;
};

Deno.serve(async (req) => {
  const ctx = await requireAuth(req);
  if (ctx instanceof Response) return ctx;

  if (!STAFF_ROLES.has(ctx.profile.role)) {
    return json({ error: 'Only the teacher or the office admin can generate a class debrief.' }, 403);
  }

  let body: { quiz_id?: string; force?: boolean };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Send {"quiz_id": "<uuid>"}.' }, 400);
  }

  const quizId = body.quiz_id ?? '';
  if (!UUID_RE.test(quizId)) {
    return json({ error: 'Send {"quiz_id": "<uuid>"}.' }, 400);
  }

  // Enforce quiz management / department visibility via caller's session + Postgres RPC.
  const { error: permErr } = await ctx.asCaller.rpc('quiz_question_analytics', { p_quiz_id: quizId });
  if (permErr) {
    return json({ error: permErr.message }, /Not permitted/i.test(permErr.message) ? 403 : 400);
  }

  const { data: quiz, error: qErr } = await ctx.admin
    .from('quizzes')
    .select('id, title, topic, status')
    .eq('id', quizId)
    .maybeSingle();

  if (qErr) return json({ error: qErr.message }, 500);
  if (!quiz) return json({ error: 'Quiz not found.' }, 404);

  const { data: saved } = await ctx.admin.from('quiz_debriefs').select('debrief').eq('quiz_id', quizId).maybeSingle();
  if (saved && !body.force) {
    return json({ debrief: saved.debrief, cached: true });
  }

  let questions, attempts: AttemptRow[], answers: AnswerRow[];
  try {
    [questions, attempts, answers] = await Promise.all([
      selectAll(() =>
        ctx.admin
          .from('quiz_questions')
          .select('id, prompt, options, correct_index, topic_tag, distractor_explanations')
          .eq('quiz_id', quizId)
          .order('position')
      ),
      selectAll<AttemptRow>(() =>
        ctx.admin
          .from('quiz_attempts')
          .select('id, student_id, attempt_no, status, question_order, score, max_score, correct_count, profiles!quiz_attempts_student_id_fkey(full_name, usn)')
          .eq('quiz_id', quizId)
          .eq('status', 'submitted')
          .order('id')
      ),
      selectAll<AnswerRow>(() =>
        ctx.admin
          .from('quiz_answers')
          .select('attempt_id, question_id, selected_index, confidence_level, is_correct, quiz_attempts!inner(quiz_id, status)')
          .eq('quiz_attempts.quiz_id', quizId)
          .eq('quiz_attempts.status', 'submitted')
          .order('id')
      )
    ]);
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : String(err) }, 500);
  }

  if (!attempts.length) {
    return json({ error: 'No submitted student attempts yet to build a debrief.' }, 400);
  }

  const profilesById = new Map<string, { full_name: string | null; usn: string | null }>();
  for (const a of attempts) {
    if (a.profiles) profilesById.set(a.student_id, a.profiles);
  }

  const stats = aggregateDebriefInputs({
    quiz,
    questions,
    attempts,
    answers,
    profilesById
  });

  try {
    const { system, user } = buildDebriefPrompt(stats);
    const raw = await callAIJSON(system, user, { temperature: 0.3, maxTokens: 4096 });
    const debrief = normalizeDebrief(raw, stats);

    const { error: saveErr } = await ctx.admin
      .from('quiz_debriefs')
      .upsert({ quiz_id: quizId, debrief, generated_by: ctx.user.id, generated_at: new Date().toISOString() });

    if (saveErr) return json({ error: saveErr.message }, 500);
    return json({ debrief, cached: false });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = /Missing GROQ_API_KEY/i.test(msg) ? 503 : 500;
    return json({ error: msg }, status);
  }
});
