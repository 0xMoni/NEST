// node --test supabase/functions/_shared/quiz.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateDebriefInputs,
  buildDebriefPrompt,
  buildGenerateQuestionsPrompt,
  buildWeakSpotDrillPrompt,
  extractJSON,
  normalizeDebrief,
  normalizeGeneratedQuestions,
  pickWeakTopics,
  validateGeneratePayload
} from './quiz.mjs';

test('extractJSON handles fenced markdown and surrounding text', () => {
  const obj = extractJSON('Here you go:\n```json\n{"questions":[{"prompt":"Q?"}]}\n```');
  assert.equal(obj.questions[0].prompt, 'Q?');
});

test('validateGeneratePayload enforces mode inputs and clamps count', () => {
  assert.throws(() => validateGeneratePayload({ mode: 'topic', topic: '' }), /Provide a topic/);
  assert.throws(() => validateGeneratePayload({ mode: 'notes', subtopics_or_notes: 'too short' }), /at least 40/);
  assert.throws(() => validateGeneratePayload({ mode: 'remix', existing_questions: [] }), /existing_questions/);

  const ok = validateGeneratePayload({ mode: 'topic', topic: 'Deadlocks', count: 99, difficulty: 'Hard' });
  assert.deepEqual([ok.mode, ok.count, ok.difficulty], ['topic', 25, 'Hard']);
});

test('normalizeGeneratedQuestions keeps valid 4-option questions and pads distractor explanations', () => {
  const qs = normalizeGeneratedQuestions({
    questions: [
      {
        prompt: 'What causes a deadlock?',
        options: ['Mutual exclusion only', 'Circular wait + all 4 Coffman conditions', 'Paging', 'Caching'],
        correct_index: 1,
        topic_tag: 'Deadlocks',
        explanation: 'All four Coffman conditions must hold simultaneously.',
        distractor_explanations: ['Missing the other 3 conditions.']
      },
      {
        prompt: 'Broken question with 2 options',
        options: ['A', 'B'],
        correct_index: 0
      }
    ]
  }, 5);

  assert.equal(qs.length, 1);
  assert.equal(qs[0].correct_index, 1);
  assert.equal(qs[0].distractor_explanations.length, 4);
  assert.equal(qs[0].distractor_explanations[0], 'Missing the other 3 conditions.');
  assert.match(qs[0].distractor_explanations[1], /Coffman conditions/);
});

test('buildGenerateQuestionsPrompt supports remix mode without leaking answers as prompts', () => {
  const p = validateGeneratePayload({
    mode: 'remix',
    topic: 'OS',
    count: 3,
    existing_questions: [{ prompt: 'Old Q', topic_tag: 'Scheduling', options: ['1', '2', '3', '4'] }]
  });
  const built = buildGenerateQuestionsPrompt(p);
  assert.match(built.user, /ISOMORPHIC REMIX/);
  assert.match(built.user, /Scheduling/);
});

test('aggregateDebriefInputs picks latest submitted attempt, top misconception, distractor trap, and <40% students', () => {
  const quiz = { title: 'OS Quiz 1', topic: 'Operating Systems' };
  const questions = [
    {
      id: 'q1',
      prompt: 'Which condition breaks circular wait?',
      options: ['Resource ordering', 'Spinlocks', 'LRU', 'Belady'],
      correct_index: 0,
      topic_tag: 'Deadlocks',
      distractor_explanations: ['Right', 'Spinlocks busy-wait', 'Page replacement', 'Anomaly']
    },
    {
      id: 'q2',
      prompt: 'What is thrashing?',
      options: ['Excessive paging', 'Fast CPU', 'Zero swap', 'Deadlock'],
      correct_index: 0,
      topic_tag: 'Virtual Memory',
      distractor_explanations: ['Right', '', '', '']
    }
  ];
  const attempts = [
    // Student 1 locked then retried and scored 100%
    { id: 'a1_old', student_id: 's1', attempt_no: 1, status: 'locked_violation', question_order: ['q1', 'q2'], score: 0, max_score: 200, correct_count: 0 },
    { id: 'a1_new', student_id: 's1', attempt_no: 2, status: 'submitted', question_order: ['q1', 'q2'], score: 200, max_score: 200, correct_count: 2 },
    // Student 2 scored 0% (<40%) with high-confidence trap on q1 option 1
    { id: 'a2', student_id: 's2', attempt_no: 1, status: 'submitted', question_order: ['q1', 'q2'], score: 0, max_score: 200, correct_count: 0 },
    // Student 3 scored 0% (<40%) and also picked q1 option 1
    { id: 'a3', student_id: 's3', attempt_no: 1, status: 'submitted', question_order: ['q1', 'q2'], score: 0, max_score: 200, correct_count: 0 }
  ];
  const answers = [
    { attempt_id: 'a1_old', question_id: 'q1', selected_index: 2, confidence_level: 'sure', is_correct: false },
    { attempt_id: 'a1_new', question_id: 'q1', selected_index: 0, confidence_level: 'sure', is_correct: true },
    { attempt_id: 'a1_new', question_id: 'q2', selected_index: 0, confidence_level: 'sure', is_correct: true },
    { attempt_id: 'a2', question_id: 'q1', selected_index: 1, confidence_level: 'sure', is_correct: false },
    { attempt_id: 'a2', question_id: 'q2', selected_index: 2, confidence_level: 'unsure', is_correct: false },
    { attempt_id: 'a3', question_id: 'q1', selected_index: 1, confidence_level: 'guessing', is_correct: false },
    { attempt_id: 'a3', question_id: 'q2', selected_index: 0, confidence_level: 'unsure', is_correct: false }
  ];
  const profilesById = new Map([
    ['s1', { full_name: 'Aarav', usn: '1EP23CS001' }],
    ['s2', { full_name: 'Diya', usn: '1EP23CS002' }],
    ['s3', { full_name: 'Rohan', usn: '1EP23CS003' }]
  ]);

  const stats = aggregateDebriefInputs({ quiz, questions, attempts, answers, profilesById });
  assert.equal(stats.submitted_count, 3);
  assert.equal(stats.top_misconception.topic_tag, 'Deadlocks');
  assert.equal(stats.top_misconception.sure_wrong, 1);
  assert.equal(stats.most_picked_wrong_distractor.wrong_option, 'Spinlocks');
  assert.equal(stats.most_picked_wrong_distractor.pick_count, 2);
  assert.equal(stats.students_below_40.length, 2);
  assert.deepEqual(stats.students_below_40.map((s) => s.usn), ['1EP23CS002', '1EP23CS003']);

  const prompt = buildDebriefPrompt(stats);
  assert.match(prompt.user, /Spinlocks/);
  const debrief = normalizeDebrief({
    overall_summary: 'Review Deadlocks next lecture.',
    top_misconception_headline: 'Coffman vs Spinlocks',
    why_students_missed: 'Confused synchronization with deadlock prevention.',
    re_teach_tip: 'Draw wait-for graph ordering.',
    trap_explanation: 'Spinlocks do not impose resource ordering.',
    suggested_5min_plan: 'Start with a 2-minute ordering demo.'
  }, stats);
  assert.equal(debrief.students_below_40.length, 2);
  assert.equal(debrief.top_misconception.high_confidence_wrong_count, 1);
});

test('pickWeakTopics prioritizes dangerous blind spots and builds drill prompt', () => {
  const picked = pickWeakTopics([
    { topic_tag: 'Paging', accuracy_pct: 50, dangerous_blind_spots: 0, lucky_guesses: 1, needs_review: 1 },
    { topic_tag: 'Deadlocks', accuracy_pct: 60, dangerous_blind_spots: 2, lucky_guesses: 0, needs_review: 0 },
    { topic_tag: 'CPU Scheduling', accuracy_pct: 100, dangerous_blind_spots: 0, lucky_guesses: 0, needs_review: 0 }
  ], 'OS');

  assert.equal(picked[0].topic_tag, 'Deadlocks');
  assert.equal(picked.length, 2);
  const { user } = buildWeakSpotDrillPrompt(picked, 'OS Quiz 1', 4);
  assert.match(user, /Generate 4 fresh practice MCQs/);
});
