// generate-roadmap: Server-side AI Learning Roadmap generator for students.
//
// Reads GROQ_API_KEY / GEMINI_API_KEY strictly from Edge Function secrets,
// enforces 5/day limit via public.claim_roadmap_generation(), optionally merges
// missing keywords from latest ATS Resume review, calls Groq/Gemini, packs
// deterministic concepts, archives prior active plan if replacing, and stores
// the roadmap via ctx.admin. Refunds failed claims automatically on error.

import { callAIJSON, json, requireAuth } from '../_shared/edge.ts';
import {
  buildRoadmapPrompt,
  normalizeRoadmapPlan,
  validateRoadmapPayload
} from '../_shared/roadmap.mjs';

Deno.serve(async (req) => {
  const ctx = await requireAuth(req);
  if (ctx instanceof Response) return ctx;

  if (ctx.profile.role !== 'student') {
    return json({ error: 'AI learning roadmaps are only available for student accounts.' }, 403);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Send JSON payload.' }, 400);
  }

  let payload;
  try {
    payload = validateRoadmapPayload(body);
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }

  if (!Deno.env.get('GROQ_API_KEY') && !Deno.env.get('GEMINI_API_KEY')) {
    return json({ error: 'AI service is not configured yet (missing GROQ_API_KEY or GEMINI_API_KEY secret).' }, 503);
  }

  // Pull missing keywords from student's latest ATS review when requested.
  if (payload.use_ats_gaps) {
    const { data: rev } = await ctx.admin
      .from('ai_resume_reviews')
      .select('review_data')
      .eq('student_id', ctx.user.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const missing = (rev as { review_data?: { audit?: { missing_keywords?: string[] } } } | null)
      ?.review_data?.audit?.missing_keywords;
    if (Array.isArray(missing) && missing.length) {
      payload.focus_gaps = Array.from(new Set([...payload.focus_gaps, ...missing])).slice(0, 12);
    }
  }

  const { error: claimErr } = await ctx.asCaller.rpc('claim_roadmap_generation');
  if (claimErr) {
    const status = /Daily limit reached/i.test(claimErr.message)
      ? 429
      : /only available for student/i.test(claimErr.message)
      ? 403
      : 400;
    return json({ error: claimErr.message }, status);
  }

  try {
    const { system, user } = buildRoadmapPrompt(payload, ctx.profile.full_name || '');
    const raw = await callAIJSON(system, user, { temperature: 0.25, maxTokens: 3800 });
    const plan = normalizeRoadmapPlan(raw, payload, ctx.profile.full_name || '');

    if (payload.replace_active) {
      await ctx.admin
        .from('ai_roadmaps')
        .update({ status: 'archived', updated_at: new Date().toISOString() })
        .eq('student_id', ctx.user.id)
        .in('status', ['active', 'paused']);
    }

    const scheduleConfig = {
      weekday_minutes: payload.weekday_minutes,
      weekend_minutes: payload.weekend_minutes,
      mode: 'normal',
      start_date: payload.start_date,
      day_overrides: {}
    };

    const avgDaily = Math.max(
      15,
      Math.min(600, Math.round((payload.weekday_minutes * 5 + payload.weekend_minutes * 2) / 7))
    );

    const { data: saved, error: insErr } = await ctx.admin
      .from('ai_roadmaps')
      .insert({
        student_id: ctx.user.id,
        career_goal: plan.career_goal,
        roadmap_data: plan,
        status: 'active',
        target_days: payload.total_days,
        daily_minutes: avgDaily,
        schedule_config: scheduleConfig,
        progress_state: { done: {}, notes: {}, completed_dates: [], minutes_logged: 0 },
        verified_proofs: {}
      })
      .select('id, student_id, career_goal, status, target_days, daily_minutes, schedule_config, progress_state, verified_proofs, roadmap_data, created_at, updated_at')
      .single();

    if (insErr) throw new Error(insErr.message);
    return json({ roadmap: saved });
  } catch (err) {
    try {
      await ctx.admin.rpc('release_failed_roadmap_claim', { p_student_id: ctx.user.id });
    } catch { /* keep original error */ }

    const errObj = err as Error & { status?: number };
    const msg = errObj instanceof Error ? errObj.message : String(err);
    const status = errObj?.status === 429 || /rate limit/i.test(msg) ? 429 : 500;
    const clientMsg = status === 429
      ? 'AI service is busy right now (rate limit). Please wait 20 seconds and try again.'
      : msg;
    return json({ error: clientMsg }, status);
  }
});
