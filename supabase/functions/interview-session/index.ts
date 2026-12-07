// interview-session: Server-side orchestrator for AI Mock Interviews.
//
// Actions:
//   - start:           Loads ATS resume context, claims 5/day quota, creates session + Q1
//   - answer:          Computes speech/STAR metrics, evaluates answer, advances Q&A or triggers Coding Drawer
//   - clarify:         Rephrases current question cleanly without burning turns
//   - submit_code:     Reviews submitted code + closes Coding Drawer + generates oral defense question
//   - finish:          Builds weighted 5-axis Scorecard + Resume Consistency Matrix + Roadmap weak topics
//   - retry_answer:    Lets student practice a better response on any past Q from completed scorecard
//   - log_proctor_event: Logs anti-cheat event server-side, updates integrity_score & strict lock

import { callAIJSON, json, requireAuth } from '../_shared/edge.ts';
import {
  analyzeSpeechMetrics,
  buildAnswerTurnPrompt,
  buildCodeReviewPrompt,
  buildScorecardPrompt,
  buildStartInterviewPrompt,
  cleanText,
  normalizeInterviewScorecard,
  pickCodingTaskForRole,
  validateStartInterviewPayload
} from '../_shared/interview.mjs';

async function loadOwnedSession(admin: any, interviewId: string, studentId: string) {
  const { data, error } = await admin
    .from('mock_interviews')
    .select('*')
    .eq('id', interviewId)
    .eq('student_id', studentId)
    .maybeSingle();
  if (error || !data) return null;
  return data;
}

Deno.serve(async (req) => {
  const ctx = await requireAuth(req);
  if (ctx instanceof Response) return ctx;

  if (ctx.profile.role !== 'student') {
    return json({ error: 'AI mock interviews are only available for student accounts.' }, 403);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Send JSON payload.' }, 400);
  }

  const action = String(body.action || 'start');

  if (!Deno.env.get('GROQ_API_KEY') && !Deno.env.get('GEMINI_API_KEY')) {
    return json({ error: 'AI service is not configured yet (missing GROQ_API_KEY or GEMINI_API_KEY).' }, 503);
  }

  // ---------------------------------------------------------------- START
  if (action === 'start') {
    const payload = validateStartInterviewPayload(body);

    const { data: ats } = await ctx.admin
      .from('ai_resume_reviews')
      .select('resume_title, target_role, overall_score, review_data')
      .eq('student_id', ctx.user.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const rd = (ats as { review_data?: Record<string, unknown> } | null)?.review_data || {};
    const resumeContext: Record<string, unknown> = {
      resume_title: (ats as { resume_title?: string } | null)?.resume_title || 'Student Resume',
      ats_score: (ats as { overall_score?: number } | null)?.overall_score ?? null,
      summary_critique: rd.summary_critique || '',
      strong_points: Array.isArray(rd.strong_points) ? rd.strong_points.slice(0, 4) : [],
      loopholes: Array.isArray(rd.loopholes) ? rd.loopholes.slice(0, 3) : [],
      bullet_claims: Array.isArray((rd.word_analysis as { bullet_rewrites?: unknown[] })?.bullet_rewrites)
        ? (rd.word_analysis as { bullet_rewrites: Array<{ original_bullet?: string }> }).bullet_rewrites.map((b) => b.original_bullet).filter(Boolean).slice(0, 4)
        : [],
      matched_keywords: (rd.audit as { matched_keywords?: string[] } | undefined)?.matched_keywords || [],
      missing_keywords: (rd.audit as { missing_keywords?: string[] } | undefined)?.missing_keywords || [],
      extra_resume_text: payload.resume_text || ''
    };

    const { error: claimErr } = await ctx.asCaller.rpc('claim_mock_interview');
    if (claimErr) {
      const status = /Daily limit/i.test(claimErr.message) ? 429 : /only available for student/i.test(claimErr.message) ? 403 : 400;
      return json({ error: claimErr.message }, status);
    }

    try {
      const startCodingDirectly = payload.round_type === 'coding';
      const { system, user } = buildStartInterviewPrompt(resumeContext, payload, ctx.profile.full_name || '');
      const raw = (await callAIJSON(system, user, { temperature: 0.3, maxTokens: 1200 })) as Record<string, unknown>;

      resumeContext.claims_to_probe = Array.isArray(raw.claims_to_probe)
        ? raw.claims_to_probe.map((x) => cleanText(x, 160)).filter(Boolean).slice(0, 4)
        : [];
      resumeContext.question_budget = payload.question_count;
      resumeContext.capture_mode = payload.capture_mode;

      const q1 = {
        index: 1,
        stage: 'qa',
        question: cleanText(raw.question, 400, `Walk me through your strongest engineering project for ${payload.target_role}.`),
        greeting: cleanText(raw.greeting, 240, `Welcome ${ctx.profile.full_name || ''}! Let's begin.`),
        focus_area: cleanText(raw.focus_area, 80, 'Role & Project Fit'),
        resume_claim: cleanText(raw.resume_claim, 160, 'Core Resume Background'),
        answer: null
      };

      const initialTask = startCodingDirectly ? { ...pickCodingTaskForRole(payload.target_role), closed: false } : null;

      const { data: saved, error: insErr } = await ctx.admin
        .from('mock_interviews')
        .insert({
          student_id: ctx.user.id,
          mode: 'ai',
          round_type: payload.round_type,
          target_role: payload.target_role,
          strict_mode: payload.strict_mode,
          status: 'in_progress',
          current_stage: startCodingDirectly ? 'coding' : 'qa',
          current_q_index: 1,
          resume_context: resumeContext,
          qa_history: startCodingDirectly ? [] : [q1],
          coding_task: initialTask,
          integrity_score: 100,
          integrity_events: []
        })
        .select('*')
        .single();

      if (insErr) throw new Error(insErr.message);
      return json({ session: saved });
    } catch (err) {
      try {
        await ctx.admin.rpc('release_failed_mock_interview_claim', { p_student_id: ctx.user.id });
      } catch { /* keep original error */ }
      const errObj = err as Error & { status?: number };
      return json({ error: errObj instanceof Error ? errObj.message : String(err) }, errObj?.status === 429 ? 429 : 500);
    }
  }

  const interviewId = String(body.interview_id || '').trim();
  if (!interviewId) return json({ error: 'interview_id is required.' }, 400);

  const session = await loadOwnedSession(ctx.admin, interviewId, ctx.user.id);
  if (!session) return json({ error: 'Interview session not found.' }, 404);

  // ---------------------------------------------------------------- PROCTOR EVENT
  if (action === 'log_proctor_event') {
    if (session.status !== 'in_progress') {
      return json({ session });
    }
    const tier = Math.max(1, Math.min(3, Math.round(Number(body.tier || 2))));
    const pen = tier === 1 ? 3 : tier === 2 ? 12 : 25;
    const events = Array.isArray(session.integrity_events) ? [...session.integrity_events] : [];
    events.push({
      type: cleanText(body.type, 50, 'focus_loss'),
      tier,
      detail: cleanText(body.detail, 200, 'Integrity event detected'),
      snapshot_path: body.snapshot_path ? cleanText(body.snapshot_path, 240) : null,
      at: new Date().toISOString()
    });
    const newScore = Math.max(0, Number(session.integrity_score ?? 100) - pen);
    const tier2Count = events.filter((e: { tier?: number }) => Number(e.tier) >= 2).length;
    const shouldLock = Boolean(session.strict_mode) && (tier === 3 || tier2Count >= 3);

    const { data: updated, error: uErr } = await ctx.admin
      .from('mock_interviews')
      .update({
        integrity_score: newScore,
        integrity_events: events,
        status: shouldLock ? 'locked_violation' : session.status,
        updated_at: new Date().toISOString()
      })
      .eq('id', interviewId)
      .select('*')
      .single();

    if (uErr) return json({ error: uErr.message }, 500);
    return json({ session: updated, locked: shouldLock });
  }

  if (session.status === 'locked_violation') {
    return json({ error: 'This interview is locked due to integrity violations. Request mentor approval or start a Practice interview.' }, 403);
  }

  // ---------------------------------------------------------------- CLARIFY
  if (action === 'clarify') {
    const qaList = Array.isArray(session.qa_history) ? session.qa_history : [];
    const current = qaList[qaList.length - 1] || { question: session.coding_task?.prompt || 'Explain your approach cleanly.' };
    try {
      const raw = (await callAIJSON(
        'You are a helpful interviewer clarifying constraints briefly without giving away the answer. Return JSON {"clarification":"..."}.',
        `Question: ${cleanText(current.question || session.coding_task?.prompt, 500)}\nStudent asks: ${cleanText(body.prompt || 'Please clarify constraints or expected output.', 250)}`,
        { temperature: 0.3, maxTokens: 400 }
      )) as { clarification?: string };
      return json({ clarification: cleanText(raw.clarification, 400, 'Focus on core time/space trade-offs and edge cases.') });
    } catch (err) {
      return json({ error: err instanceof Error ? err.message : String(err) }, 500);
    }
  }

  // ---------------------------------------------------------------- ANSWER TURN
  if (action === 'answer') {
    if (session.status !== 'in_progress') return json({ error: 'Session is not active.' }, 400);
    const answerText = cleanText(body.answer_text, 4000, '');
    if (!answerText && !body.skipped) {
      return json({ error: 'Speak or type your answer before submitting.' }, 400);
    }

    const qaList = Array.isArray(session.qa_history) ? [...session.qa_history] : [];
    const curIdx = qaList.length - 1;
    if (curIdx < 0) return json({ error: 'No active question to answer.' }, 400);

    const effectiveAnswer = body.skipped ? '[Candidate skipped this question]' : answerText;
    const speech = analyzeSpeechMetrics(effectiveAnswer, Number(body.duration_sec || 0), session.round_type);
    const budget = Number((session.resume_context as { question_budget?: number })?.question_budget || 4);
    const isCodeDefense = session.current_stage === 'code_followup';
    const shouldTriggerCoding = !isCodeDefense && session.round_type !== 'hr' && !session.coding_task && qaList.length >= budget;

    try {
      const { system, user } = buildAnswerTurnPrompt(
        { ...session, qa_history: [...qaList.slice(0, curIdx), { ...qaList[curIdx], answer: effectiveAnswer }] },
        effectiveAnswer,
        speech,
        qaList.length + 1,
        shouldTriggerCoding
      );
      const raw = (await callAIJSON(system, user, { temperature: 0.3, maxTokens: 1300 })) as Record<string, unknown>;
      const evSrc = (raw.turn_evaluation && typeof raw.turn_evaluation === 'object' ? raw.turn_evaluation : {}) as Record<string, unknown>;

      qaList[curIdx] = {
        ...qaList[curIdx],
        answer: effectiveAnswer,
        speech,
        evaluation: {
          score: body.skipped ? 0 : Math.max(0, Math.min(100, Math.round(Number(evSrc.score || 65)))),
          defended_claim: cleanText(evSrc.defended_claim, 40, 'Shallow'),
          brief_note: cleanText(evSrc.brief_note, 260, 'Expand with concrete architecture details.'),
          ideal_answer: cleanText(evSrc.ideal_answer, 500, 'Connect implementation decisions directly to measurable bottlenecks.')
        }
      };

      let nextStage = session.current_stage;
      let codingTask = session.coding_task;
      let spokenTransition = '';

      if (isCodeDefense) {
        nextStage = 'done';
      } else if (shouldTriggerCoding) {
        nextStage = 'coding';
        codingTask = { ...pickCodingTaskForRole(session.target_role), closed: false };
        spokenTransition = cleanText(raw.spoken_transition, 260, 'Great discussion. Now let us move to the live coding task opening on your right.');
      } else if (session.round_type === 'hr' && qaList.length >= budget) {
        nextStage = 'done';
      } else {
        nextStage = 'qa';
        qaList.push({
          index: qaList.length + 1,
          stage: 'qa',
          question: cleanText(raw.next_question, 400, 'Tell me about a challenging technical bug you resolved recently.'),
          focus_area: cleanText(raw.focus_area, 80, 'Engineering Depth'),
          resume_claim: cleanText(raw.resume_claim, 160, 'Project Execution'),
          answer: null
        });
      }

      const { data: updated, error: uErr } = await ctx.admin
        .from('mock_interviews')
        .update({
          qa_history: qaList,
          current_stage: nextStage,
          current_q_index: qaList.length,
          coding_task: codingTask,
          updated_at: new Date().toISOString()
        })
        .eq('id', interviewId)
        .select('*')
        .single();

      if (uErr) throw new Error(uErr.message);
      return json({
        session: updated,
        spoken_ack: cleanText(raw.spoken_ack, 220, ''),
        transition: spokenTransition
      });
    } catch (err) {
      const errObj = err as Error & { status?: number };
      return json({ error: errObj instanceof Error ? errObj.message : String(err) }, errObj?.status === 429 ? 429 : 500);
    }
  }

  // ---------------------------------------------------------------- SUBMIT CODE -> CLOSE DRAWER + ORAL DEFENSE
  if (action === 'submit_code') {
    if (session.status !== 'in_progress') return json({ error: 'Session is not active.' }, 400);
    const code = String(body.code || '').slice(0, 12000);
    const language = cleanText(body.language, 30, 'javascript');
    const testSummary = cleanText(body.test_summary, 400, '');
    if (code.trim().length < 15) return json({ error: 'Write your code solution before submitting.' }, 400);

    try {
      const { system, user } = buildCodeReviewPrompt(session, code, language, testSummary);
      const raw = (await callAIJSON(system, user, { temperature: 0.25, maxTokens: 1000 })) as Record<string, unknown>;

      const codeFollowup = {
        code_score: Math.max(0, Math.min(100, Math.round(Number(raw.code_score || 70)))),
        complexity_found: cleanText(raw.complexity_found, 120, 'Analyzed'),
        strengths: cleanText(raw.strengths, 260, 'Clean attempt at the core problem.'),
        bugs_or_edge_cases: cleanText(raw.bugs_or_edge_cases, 300, 'None major.'),
        oral_followup_question: cleanText(raw.oral_followup_question, 360, 'Walk me through the time and space complexity of your solution and any boundary edge cases.')
      };

      const qaList = Array.isArray(session.qa_history) ? [...session.qa_history] : [];
      qaList.push({
        index: qaList.length + 1,
        stage: 'code_followup',
        question: codeFollowup.oral_followup_question,
        focus_area: 'Code Defense',
        resume_claim: session.coding_task?.title || 'Coding Task',
        answer: null
      });

      const closedTask = session.coding_task ? { ...session.coding_task, closed: true } : null;

      const { data: updated, error: uErr } = await ctx.admin
        .from('mock_interviews')
        .update({
          coding_task: closedTask,
          code_submission: { language, code, test_summary: testSummary, submitted_at: new Date().toISOString() },
          code_followup: codeFollowup,
          current_stage: 'code_followup',
          current_q_index: qaList.length,
          qa_history: qaList,
          updated_at: new Date().toISOString()
        })
        .eq('id', interviewId)
        .select('*')
        .single();

      if (uErr) throw new Error(uErr.message);
      return json({ session: updated });
    } catch (err) {
      const errObj = err as Error & { status?: number };
      return json({ error: errObj instanceof Error ? errObj.message : String(err) }, errObj?.status === 429 ? 429 : 500);
    }
  }

  // ---------------------------------------------------------------- FINISH -> FINAL SCORECARD
  if (action === 'finish') {
    const qaList = Array.isArray(session.qa_history) ? session.qa_history : [];
    const realAnswers = qaList.filter((q: { answer?: string }) => {
      const a = String(q?.answer || '').trim();
      return Boolean(a && a !== '[Candidate skipped this question]' && a.length >= 12);
    }).length;
    const hasCode = Boolean(session.code_submission && String((session.code_submission as { code?: string }).code || '').trim().length >= 25);

    if (realAnswers === 0 && !hasCode && !body.force_incomplete) {
      return json({
        error: 'Answer at least 1 question (by speaking or typing) or submit code before grading — or click Save & Pause to continue later.'
      }, 400);
    }

    try {
      const { system, user } = buildScorecardPrompt(session);
      const raw = await callAIJSON(system, user, { temperature: 0.25, maxTokens: 1600 });
      const scorecard = normalizeInterviewScorecard(raw, session);

      const { data: updated, error: uErr } = await ctx.admin
        .from('mock_interviews')
        .update({
          status: 'completed',
          current_stage: 'done',
          scorecard,
          overall_score: scorecard.overall_score,
          verdict: scorecard.verdict,
          completed_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        })
        .eq('id', interviewId)
        .select('*')
        .single();

      if (uErr) throw new Error(uErr.message);
      return json({ session: updated });
    } catch (err) {
      const errObj = err as Error & { status?: number };
      return json({ error: errObj instanceof Error ? errObj.message : String(err) }, errObj?.status === 429 ? 429 : 500);
    }
  }

  // ---------------------------------------------------------------- PRACTICE RETRY ON COMPLETED Q
  if (action === 'retry_answer') {
    if (session.status !== 'completed') return json({ error: 'Practice retries unlock after completing the interview.' }, 400);
    const qIndex = Number(body.q_index || 0);
    const qaList = Array.isArray(session.qa_history) ? session.qa_history : [];
    const targetQ = qaList.find((x: { index?: number }) => Number(x.index) === qIndex);
    if (!targetQ) return json({ error: 'Question not found.' }, 404);

    const answerText = cleanText(body.answer_text, 3000, '');
    if (!answerText) return json({ error: 'Record or type a practice answer first.' }, 400);
    const speech = analyzeSpeechMetrics(answerText, Number(body.duration_sec || 0), session.round_type);

    try {
      const raw = (await callAIJSON(
        'Compare the candidate new practice answer against the ideal standard. Return JSON {"score":0-100,"improvement":"...","feedback":"..."}.',
        `Question: ${targetQ.question}\nNew Practice Answer: ${answerText}\nIdeal Standard: ${targetQ.evaluation?.ideal_answer || ''}\nSpeech: WPM=${speech.wpm}, Fillers=${speech.filler_count}, STAR=${speech.star_count}/4`,
        { temperature: 0.3, maxTokens: 600 }
      )) as Record<string, unknown>;

      const retryFeedback = {
        q_index: qIndex,
        answer: answerText,
        speech,
        score: Math.max(0, Math.min(100, Math.round(Number(raw.score || 75)))),
        improvement: cleanText(raw.improvement, 240, 'Stronger clarity.'),
        feedback: cleanText(raw.feedback, 320, 'Good practice iteration.')
      };

      const sc = session.scorecard && typeof session.scorecard === 'object' ? { ...session.scorecard } : {};
      const retries = Array.isArray(sc.practice_retries) ? [...sc.practice_retries] : [];
      retries.push(retryFeedback);
      sc.practice_retries = retries.slice(-10);

      await ctx.admin.from('mock_interviews').update({ scorecard: sc, updated_at: new Date().toISOString() }).eq('id', interviewId);
      return json({ retry: retryFeedback });
    } catch (err) {
      return json({ error: err instanceof Error ? err.message : String(err) }, 500);
    }
  }

  return json({ error: 'Unsupported action.' }, 400);
});
