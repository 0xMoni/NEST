// Pure JavaScript helpers for the AI Quiz Edge Functions.
// Kept free of Deno-specific APIs so `node --test` can verify every
// validation, aggregation, and normalization rule locally.

export const ALLOWED_GEN_MODES = ['topic', 'notes', 'remix'];
export const ALLOWED_DIFFICULTIES = ['Easy', 'Medium', 'Hard'];

export function extractJSON(raw) {
  if (raw && typeof raw === 'object') return raw;
  const text = String(raw ?? '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();
  if (!text) throw new Error('Empty response from AI model.');

  try {
    return JSON.parse(text);
  } catch {
    // Strip ```json ... ``` fences or leading prose if the model included any.
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) return JSON.parse(fenced[1].trim());
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) return JSON.parse(text.slice(start, end + 1));
    throw new Error('AI response was not valid JSON.');
  }
}

function clampInt(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function cleanStr(val, maxLen = 2000) {
  return String(val ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

// ------------------------------------------------------------
// 1. generate-quiz-questions
// ------------------------------------------------------------

export function validateGeneratePayload(body) {
  const b = body && typeof body === 'object' ? body : {};
  const mode = ALLOWED_GEN_MODES.includes(b.mode) ? b.mode : 'topic';
  const difficulty = ALLOWED_DIFFICULTIES.includes(b.difficulty) ? b.difficulty : 'Medium';
  const count = clampInt(b.count, 1, 25, 5);
  const topic = cleanStr(b.topic, 200);
  const notes = String(b.subtopics_or_notes ?? '').trim().slice(0, 18000);
  const existing = Array.isArray(b.existing_questions) ? b.existing_questions.slice(0, 30) : [];

  if (mode === 'topic' && !topic && !notes) {
    throw new Error('Provide a topic or subtopics to generate questions.');
  }
  if (mode === 'notes' && notes.length < 40) {
    throw new Error('Paste at least 40 characters of lecture notes or extracted document text.');
  }
  if (mode === 'remix' && existing.length === 0) {
    throw new Error('Provide existing_questions to remix.');
  }

  return { mode, difficulty, count, topic, subtopics_or_notes: notes, existing_questions: existing };
}

export function buildGenerateQuestionsPrompt(input) {
  const system = [
    'You are an expert computer science and engineering university professor creating rigorous multiple-choice quiz questions.',
    'Return ONLY a valid JSON object matching the schema below—no markdown fences or extra commentary.',
    'Every question must have 4 distinct, plausible options, exactly 1 unambiguously correct answer (correct_index 0..3), a concise topic_tag (2-4 words), a clear explanation, and distractor_explanations (an array of 4 concise 1-sentence strings explaining why each option is right or why that specific distractor is a common misconception/trap).'
  ].join('\n');

  let context = '';
  if (input.mode === 'topic') {
    context = `Mode: TOPIC GENERATION\nTopic: ${input.topic}\n${input.subtopics_or_notes ? `Focus / Subtopics:\n${input.subtopics_or_notes}` : ''}`;
  } else if (input.mode === 'notes') {
    context = `Mode: LECTURE NOTES / DOCUMENT EXTRACTION\nTopic Label: ${input.topic || 'Course Material'}\nGenerate questions strictly grounded in these notes:\n"""\n${input.subtopics_or_notes}\n"""`;
  } else {
    const sample = input.existing_questions.map((q, i) => ({
      prompt: cleanStr(q.prompt, 400),
      topic_tag: cleanStr(q.topic_tag, 80),
      options: Array.isArray(q.options) ? q.options.slice(0, 4).map((o) => cleanStr(o, 180)) : []
    }));
    context = `Mode: ISOMORPHIC REMIX\nTopic: ${input.topic || 'Same as existing quiz'}\nCreate BRAND-NEW isomorphic questions testing the EXACT same topic_tags and difficulty, using fresh scenarios/numbers/wording (do NOT copy or lightly paraphrase the original prompts):\n${JSON.stringify(sample)}`;
  }

  const user = `${context}

Difficulty: ${input.difficulty}
Number of questions: ${input.count}

Return JSON with this exact shape:
{
  "questions": [
    {
      "prompt": "Question text?",
      "options": ["Option A", "Option B", "Option C", "Option D"],
      "correct_index": 0,
      "topic_tag": "Concise Concept Tag",
      "explanation": "Why the correct option is right.",
      "distractor_explanations": [
        "Why option A is right (or wrong).",
        "Why option B is a trap / wrong.",
        "Why option C is a trap / wrong.",
        "Why option D is a trap / wrong."
      ]
    }
  ]
}`;

  return { system, user };
}

export function normalizeGeneratedQuestions(raw, expectedCount = 5, fallbackTopic = 'General') {
  const parsed = extractJSON(raw);
  const list = Array.isArray(parsed) ? parsed : parsed?.questions;
  if (!Array.isArray(list) || list.length === 0) {
    throw new Error('AI did not return any questions.');
  }

  const out = [];
  for (const item of list.slice(0, expectedCount)) {
    const prompt = cleanStr(item?.prompt, 2000);
    const opts = Array.isArray(item?.options) ? item.options.slice(0, 4).map((o) => cleanStr(o, 500)) : [];
    const idx = Number(item?.correct_index);
    if (!prompt || opts.length !== 4 || opts.some((o) => !o) || !Number.isInteger(idx) || idx < 0 || idx > 3) {
      continue;
    }

    const topicTag = cleanStr(item?.topic_tag, 120) || cleanStr(fallbackTopic, 120) || 'General';
    const explanation = cleanStr(item?.explanation, 1500) || `Option ${String.fromCharCode(65 + idx)} is correct.`;
    const rawDistractors = Array.isArray(item?.distractor_explanations) ? item.distractor_explanations : [];
    const distractorExplanations = [0, 1, 2, 3].map((i) => {
      const txt = cleanStr(rawDistractors[i], 500);
      if (txt) return txt;
      return i === idx ? explanation : 'This option is incorrect for the given scenario.';
    });

    out.push({
      prompt,
      options: opts,
      correct_index: idx,
      topic_tag: topicTag,
      explanation,
      distractor_explanations: distractorExplanations,
      points: clampInt(item?.points, 1, 1000, 100)
    });
  }

  if (out.length === 0) {
    throw new Error('AI questions failed format validation (each needs prompt, 4 options, and correct_index 0-3).');
  }
  return out;
}

// ------------------------------------------------------------
// 2. generate-quiz-debrief
// ------------------------------------------------------------

export function aggregateDebriefInputs({ quiz, questions, attempts, answers, profilesById }) {
  // Use latest submitted attempt per student.
  const latestByStudent = new Map();
  for (const a of attempts || []) {
    if (a.status !== 'submitted') continue;
    const prev = latestByStudent.get(a.student_id);
    if (!prev || a.attempt_no > prev.attempt_no) {
      latestByStudent.set(a.student_id, a);
    }
  }
  const submitted = [...latestByStudent.values()];
  const validAttemptIds = new Set(submitted.map((a) => a.id));
  const validAnswers = (answers || []).filter((ans) => validAttemptIds.has(ans.attempt_id));

  const qById = new Map((questions || []).map((q) => [q.id, q]));
  const topicStats = new Map();
  const distractorStats = new Map();

  for (const ans of validAnswers) {
    const q = qById.get(ans.question_id);
    if (!q) continue;

    // Topic stats (for #1 Misconception to re-teach)
    const t = topicStats.get(q.topic_tag) || {
      topic_tag: q.topic_tag,
      total: 0,
      wrong: 0,
      sure_wrong: 0
    };
    t.total += 1;
    if (!ans.is_correct) {
      t.wrong += 1;
      if (ans.confidence_level === 'sure') t.sure_wrong += 1;

      const key = `${q.id}:${ans.selected_index}`;
      const d = distractorStats.get(key) || {
        question_id: q.id,
        question_prompt: q.prompt,
        topic_tag: q.topic_tag,
        wrong_option: q.options?.[ans.selected_index] ?? `Option ${ans.selected_index + 1}`,
        correct_option: q.options?.[q.correct_index] ?? `Option ${q.correct_index + 1}`,
        wrong_index: ans.selected_index,
        pick_count: 0,
        sure_wrong_count: 0,
        question_total_responses: 0,
        distractor_hint: q.distractor_explanations?.[ans.selected_index] || ''
      };
      d.pick_count += 1;
      if (ans.confidence_level === 'sure') d.sure_wrong_count += 1;
      distractorStats.set(key, d);
    }
    topicStats.set(q.topic_tag, t);
  }

  // Compute total responses per question for accurate distractor %.
  const responsesPerQ = new Map();
  for (const ans of validAnswers) {
    responsesPerQ.set(ans.question_id, (responsesPerQ.get(ans.question_id) || 0) + 1);
  }
  for (const d of distractorStats.values()) {
    const tot = responsesPerQ.get(d.question_id) || 1;
    d.question_total_responses = tot;
    d.pick_pct = Math.round((1000 * d.pick_count) / tot) / 10;
  }

  const rankedTopics = [...topicStats.values()]
    .map((t) => ({
      ...t,
      wrong_pct: t.total ? Math.round((1000 * t.wrong) / t.total) / 10 : 0
    }))
    .sort((a, b) => (b.sure_wrong - a.sure_wrong) || (b.wrong_pct - a.wrong_pct) || (b.wrong - a.wrong));

  const rankedDistractors = [...distractorStats.values()]
    .sort((a, b) => (b.pick_count - a.pick_count) || (b.sure_wrong_count - a.sure_wrong_count));

  // Weakest topic per student for those scoring < 40%.
  const ansByAttempt = new Map();
  for (const ans of validAnswers) {
    const list = ansByAttempt.get(ans.attempt_id) || [];
    list.push(ans);
    ansByAttempt.set(ans.attempt_id, list);
  }

  const below40 = [];
  for (const att of submitted) {
    const totalServed = Array.isArray(att.question_order) && att.question_order.length
      ? att.question_order.length
      : (questions?.length || 0);
    const accPct = totalServed > 0 ? Math.round((1000 * (att.correct_count || 0)) / totalServed) / 10 : 0;
    const scorePct = Number(att.max_score) > 0
      ? Math.round((1000 * Number(att.score || 0)) / Number(att.max_score)) / 10
      : accPct;

    if (accPct < 40) {
      const stu = profilesById?.get(att.student_id) || {};
      const myTopicWrong = new Map();
      for (const a of ansByAttempt.get(att.id) || []) {
        if (!a.is_correct) {
          const q = qById.get(a.question_id);
          if (q) myTopicWrong.set(q.topic_tag, (myTopicWrong.get(q.topic_tag) || 0) + 1);
        }
      }
      const weakest = [...myTopicWrong.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || rankedTopics[0]?.topic_tag || 'General';
      below40.push({
        student_id: att.student_id,
        full_name: stu.full_name || 'Student',
        usn: stu.usn || '',
        accuracy_pct: accPct,
        score_pct: scorePct,
        weakest_topic: weakest
      });
    }
  }
  below40.sort((a, b) => a.accuracy_pct - b.accuracy_pct || (a.usn || '').localeCompare(b.usn || ''));

  const avgAccuracy = submitted.length
    ? Math.round((1000 * submitted.reduce((s, a) => {
        const n = Array.isArray(a.question_order) && a.question_order.length ? a.question_order.length : 1;
        return s + (a.correct_count || 0) / n;
      }, 0)) / submitted.length) / 10
    : 0;

  return {
    quiz_title: quiz?.title || 'Quiz',
    topic: quiz?.topic || '',
    submitted_count: submitted.length,
    avg_accuracy_pct: avgAccuracy,
    top_misconception: rankedTopics[0] || null,
    most_picked_wrong_distractor: rankedDistractors[0] || null,
    ranked_topics: rankedTopics.slice(0, 5),
    students_below_40: below40
  };
}

export function buildDebriefPrompt(stats) {
  const system = [
    'You are an instructional coach helping a college professor run a 60-second next-class debrief based on exact quiz data.',
    'Do not invent any student names, counts, or percentages—use only the exact numbers provided.',
    'Return ONLY valid JSON matching the requested schema.'
  ].join('\n');

  const user = `Quiz analytics summary:
${JSON.stringify({
    quiz_title: stats.quiz_title,
    topic: stats.topic,
    submitted_count: stats.submitted_count,
    avg_accuracy_pct: stats.avg_accuracy_pct,
    top_misconception: stats.top_misconception,
    most_picked_wrong_distractor: stats.most_picked_wrong_distractor,
    ranked_topics: stats.ranked_topics,
    students_below_40_count: stats.students_below_40.length
  }, null, 2)}

Return JSON with this exact shape:
{
  "overall_summary": "1-2 sentence class performance takeaway.",
  "top_misconception_headline": "Short headline of the #1 misconception to re-teach",
  "why_students_missed": "Concise diagnosis of why students got it wrong (especially high-confidence traps).",
  "re_teach_tip": "Concrete 60-second blackboard/live example to fix it in the next class.",
  "trap_explanation": "1-2 sentences explaining why the most-picked wrong distractor tempted students and how to refute it.",
  "suggested_5min_plan": "Bullet-free 2-sentence action plan for opening the next lecture."
}`;

  return { system, user };
}

export function normalizeDebrief(raw, stats) {
  const parsed = extractJSON(raw);
  const top = stats.top_misconception;
  const dist = stats.most_picked_wrong_distractor;

  return {
    generated_at: new Date().toISOString(),
    submitted_count: stats.submitted_count,
    avg_accuracy_pct: stats.avg_accuracy_pct,
    overall_summary: cleanStr(parsed?.overall_summary, 600) ||
      `${stats.submitted_count} student(s) completed ${stats.quiz_title} with ${stats.avg_accuracy_pct}% average accuracy.`,
    top_misconception: top ? {
      topic_tag: top.topic_tag,
      wrong_pct: top.wrong_pct,
      high_confidence_wrong_count: top.sure_wrong,
      headline: cleanStr(parsed?.top_misconception_headline, 240) || `Re-teach: ${top.topic_tag}`,
      why_students_missed: cleanStr(parsed?.why_students_missed, 600) || `${top.wrong} of ${top.total} responses missed this topic (${top.sure_wrong} marked 100% sure).`,
      re_teach_tip: cleanStr(parsed?.re_teach_tip, 600) || `Walk through a concrete counter-example on ${top.topic_tag} at the start of next class.`
    } : null,
    most_picked_wrong_distractor: dist ? {
      question_prompt: dist.question_prompt,
      topic_tag: dist.topic_tag,
      wrong_option: dist.wrong_option,
      correct_option: dist.correct_option,
      pick_count: dist.pick_count,
      pick_pct: dist.pick_pct,
      sure_wrong_count: dist.sure_wrong_count,
      trap_explanation: cleanStr(parsed?.trap_explanation, 600) || dist.distractor_hint || 'Students confused this distractor with the core rule.'
    } : null,
    students_below_40: stats.students_below_40,
    suggested_5min_plan: cleanStr(parsed?.suggested_5min_plan, 600) || 'Open class with the top misconception above and run a 1-question check before moving on.'
  };
}

// ------------------------------------------------------------
// 3. generate-weak-spot-drill
// ------------------------------------------------------------

export function pickWeakTopics(weakAreas, fallbackTopic = 'General') {
  const list = Array.isArray(weakAreas) ? weakAreas : [];
  const scored = [...list]
    .map((w) => ({
      topic_tag: cleanStr(w.topic_tag, 120),
      accuracy_pct: Number(w.accuracy_pct ?? 100),
      dangerous_blind_spots: Number(w.dangerous_blind_spots ?? 0),
      lucky_guesses: Number(w.lucky_guesses ?? 0),
      needs_review: Number(w.needs_review ?? 0)
    }))
    .filter((w) => w.topic_tag)
    .sort((a, b) =>
      (b.dangerous_blind_spots - a.dangerous_blind_spots) ||
      (a.accuracy_pct - b.accuracy_pct) ||
      ((b.needs_review + b.lucky_guesses) - (a.needs_review + a.lucky_guesses))
    );

  const focused = scored.filter((w) =>
    w.dangerous_blind_spots > 0 || w.accuracy_pct < 75 || w.lucky_guesses > 0 || w.needs_review > 0
  );
  const picked = (focused.length ? focused : scored).slice(0, 4);
  if (picked.length === 0) {
    return [{ topic_tag: cleanStr(fallbackTopic, 120) || 'General', accuracy_pct: 100, dangerous_blind_spots: 0, lucky_guesses: 0, needs_review: 0 }];
  }
  return picked;
}

export function buildWeakSpotDrillPrompt(weakTopics, quizTitle, count = 4) {
  const n = clampInt(count, 3, 5, 4);
  const system = [
    'You are an adaptive tutor generating a targeted 3-5 question practice micro-drill to fix a student\'s weak topics.',
    'Prioritize topics with dangerous blind spots (high-confidence mistakes) and low accuracy.',
    'Return ONLY valid JSON matching the requested schema.'
  ].join('\n');

  const user = `Quiz: ${cleanStr(quizTitle, 200)}
Student weak topics to target (ranked by urgency):
${JSON.stringify(weakTopics, null, 2)}

Generate ${n} fresh practice MCQs targeting these weak concepts with clear, supportive distractor explanations.
Return JSON with this exact shape:
{
  "questions": [
    {
      "prompt": "Practice question?",
      "options": ["Option A", "Option B", "Option C", "Option D"],
      "correct_index": 0,
      "topic_tag": "Target Concept Tag",
      "explanation": "Clear explanation of the core concept.",
      "distractor_explanations": [
        "Feedback for option A.",
        "Feedback for option B.",
        "Feedback for option C.",
        "Feedback for option D."
      ]
    }
  ]
}`;

  return { system, user };
}
