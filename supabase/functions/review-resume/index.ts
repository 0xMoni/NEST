// review-resume: Server-side ATS Resume Scorer for authenticated students.
//
// Reads GROQ_API_KEY (or GEMINI_API_KEY) strictly from Supabase Edge Function
// secrets, enforces the per-student daily limit via public.claim_resume_review(),
// evaluates the resume via callAIJSON(), normalizes the output, and stores the
// scored row in public.ai_resume_reviews using ctx.admin.

import { callAIJSON, json, requireAuth } from '../_shared/edge.ts';
import {
  analyzeResumeSignals,
  buildResumeReviewPrompt,
  normalizeResumeReview,
  validateResumePayload
} from '../_shared/resume.mjs';

Deno.serve(async (req) => {
  const ctx = await requireAuth(req);
  if (ctx instanceof Response) return ctx;

  if (ctx.profile.role !== 'student') {
    return json({ error: 'ATS resume reviews are only available for student accounts.' }, 403);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Send JSON payload.' }, 400);
  }

  let payload;
  try {
    payload = validateResumePayload(body);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return json({ error: msg }, 400);
  }

  if (!Deno.env.get('GROQ_API_KEY') && !Deno.env.get('GEMINI_API_KEY')) {
    return json({ error: 'AI service is not configured yet (missing GROQ_API_KEY or GEMINI_API_KEY secret).' }, 503);
  }

  const { error: claimErr } = await ctx.asCaller.rpc('claim_resume_review');
  if (claimErr) {
    const status = /Daily limit reached/i.test(claimErr.message)
      ? 429
      : /only available for student/i.test(claimErr.message)
      ? 403
      : 400;
    return json({ error: claimErr.message }, status);
  }

  try {
    const signals = analyzeResumeSignals(payload);
    const { system, user } = buildResumeReviewPrompt(payload, ctx.profile.full_name || '', signals);
    const raw = await callAIJSON(system, user, { temperature: 0.25, maxTokens: 4000 });
    const normalized = normalizeResumeReview(raw, payload, ctx.profile.full_name || '', signals);

    const { data: saved, error: insErr } = await ctx.admin
      .from('ai_resume_reviews')
      .insert({
        student_id: ctx.user.id,
        resume_title: payload.resume_title,
        target_role: normalized.target_role,
        overall_score: normalized.overall_score,
        score_badge: normalized.score_badge,
        review_data: normalized,
        checklist_state: {}
      })
      .select('id, student_id, resume_title, target_role, overall_score, score_badge, review_data, checklist_state, created_at')
      .single();

    if (insErr) throw new Error(insErr.message);
    return json({ review: saved });
  } catch (err) {
    // Release the claimed daily slot if AI evaluation or persistence failed.
    try {
      await ctx.admin.rpc('release_failed_resume_claim', { p_student_id: ctx.user.id });
    } catch { /* keep original error */ }

    const errObj = err as Error & { status?: number };
    const msg = errObj instanceof Error ? errObj.message : String(err);
    const status = errObj?.status === 429 || /rate limit/i.test(msg) ? 429 : 500;
    const clientMsg = status === 429
      ? 'AI evaluation rate limit reached right now. Please wait 20 seconds and try again.'
      : msg;
    return json({ error: clientMsg }, status);
  }
});
