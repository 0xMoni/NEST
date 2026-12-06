// node --test supabase/functions/generate-roadmap/roadmap.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDailySchedule,
  buildPhaseQuizPrompt,
  buildRoadmapPrompt,
  computeRebalancePlan,
  computeRoadmapMetrics,
  generateIcsCalendar,
  normalizePhaseQuiz,
  normalizeRoadmapPlan,
  openQuizPayload,
  sealQuizPayload,
  validateRoadmapPayload
} from '../_shared/roadmap.mjs';

test('validateRoadmapPayload clamps durations, weekday/weekend budgets, and focus gaps', () => {
  const p = validateRoadmapPayload({
    career_goal: '  Cloud & DevOps Engineer ',
    skill_level: 'INTERMEDIATE',
    total_days: 999,
    weekday_minutes: 5,
    weekend_minutes: 240,
    focus_gaps: ['Docker', '', 'Kubernetes', 'Terraform'],
    use_ats_gaps: true
  });

  assert.equal(p.career_goal, 'Cloud & DevOps Engineer');
  assert.equal(p.skill_level, 'intermediate');
  assert.equal(p.total_days, 180);
  assert.equal(p.weekday_minutes, 15);
  assert.equal(p.weekend_minutes, 240);
  assert.deepEqual(p.focus_gaps, ['Docker', 'Kubernetes', 'Terraform']);
  assert.equal(p.use_ats_gaps, true);
});

test('normalizeRoadmapPlan attaches curated free-first URLs and never invents watch URLs', () => {
  const payload = validateRoadmapPayload({
    career_goal: 'Full Stack Developer',
    total_days: 14,
    weekday_minutes: 60,
    weekend_minutes: 120,
    start_date: '2026-12-07'
  });

  const plan = normalizeRoadmapPlan({
    summary: 'Targeted full-stack sprint.',
    phases: [
      {
        id: 'phase-1',
        title: 'React & State Architecture',
        milestone_bullet: 'Built component library reducing re-renders by [X%].',
        ats_keywords: ['React', 'TypeScript'],
        concepts: [
          {
            id: 'c-1-1',
            title: 'React Hooks Lifecycle',
            topic_tag: 'react',
            est_minutes: 45,
            why_asked: ['Explains stale closures cleanly'],
            build_task: 'Build a debounced search hook in 25 mins.',
            recall_qa: [{ q: 'Why cleanup useEffect?', a: 'Prevents memory leaks and stale listeners.' }],
            ats_keywords: ['React']
          },
          {
            id: 'c-1-2',
            title: 'PostgreSQL Indexing',
            topic_tag: 'sql_postgres',
            est_minutes: 60,
            build_task: 'Add B-tree index and check EXPLAIN ANALYZE.',
            ats_keywords: ['PostgreSQL']
          }
        ]
      }
    ]
  }, payload, 'Midhum');

  assert.equal(plan.phases.length, 1);
  assert.equal(plan.phases[0].concepts[0].resources[0].url, 'https://react.dev/learn');
  assert.match(plan.phases[0].concepts[0].resources[2].url, /^https:\/\/www\.youtube\.com\/results\?search_query=/);
  assert.ok(plan.certifications.some((c) => /freeCodeCamp|NPTEL|Postman/i.test(c.provider)));
});

test('buildDailySchedule enforces weekday vs weekend caps and Exam Survival mode', () => {
  const phases = [
    {
      id: 'phase-1',
      title: 'Core',
      concepts: [
        { id: 'c1', title: 'C1', est_minutes: 50, build_task: 'Task 1' },
        { id: 'c2', title: 'C2', est_minutes: 50, build_task: 'Task 2' },
        { id: 'c3', title: 'C3', est_minutes: 50, build_task: 'Task 3' }
      ]
    }
  ];

  // 2026-12-07 is Monday (weekday = 60 min cap); C1(50) + C2(50) = 100 > 60*1.15 -> splits across days
  const normal = buildDailySchedule(phases, { weekday_minutes: 60, weekend_minutes: 180, mode: 'normal' }, '2026-12-07', 14, {});
  assert.equal(normal.days[0].items.length, 1);
  assert.equal(normal.days[0].planned_minutes, 50);
  assert.equal(normal.days[1].items.length, 1);

  const survival = buildDailySchedule(phases, { weekday_minutes: 60, weekend_minutes: 180, mode: 'exam_survival' }, '2026-12-07', 14, { c1: true });
  assert.equal(survival.days[0].mode, 'exam_survival');
  assert.equal(survival.days[0].planned_minutes, 15);
  assert.equal(survival.days[0].items[0].id, 'c2');
});

test('computeRebalancePlan recalculates remaining days and preserves completed concepts', () => {
  const roadmapData = {
    phases: [
      {
        id: 'p1',
        title: 'Phase 1',
        concepts: [
          { id: 'c1', title: 'Done Concept', est_minutes: 60 },
          { id: 'c2', title: 'Pending Concept A', est_minutes: 90 },
          { id: 'c3', title: 'Pending Concept B', est_minutes: 90 }
        ]
      }
    ]
  };
  const reb = computeRebalancePlan(roadmapData, { weekday_minutes: 45, weekend_minutes: 120 }, { c1: true }, 'weekend_boost');
  assert.equal(reb.remaining_minutes, 180);
  assert.equal(reb.schedule_config.weekend_minutes, 180);
  assert.equal(reb.schedule_config.mode, 'normal');
  assert.deepEqual(reb.schedule_config.skipped_ids, ['c1']);

  const packedAfter = buildDailySchedule(roadmapData.phases, reb.schedule_config, reb.schedule_config.start_date, reb.total_days, { c1: true });
  const scheduledIds = packedAfter.days.flatMap((d) => d.items.map((x) => x.id));
  assert.equal(scheduledIds.includes('c1'), false, 'Rebalanced schedule must skip pre-completed concepts');
  assert.equal(scheduledIds.includes('c2'), true);

  const exam = computeRebalancePlan(roadmapData, { weekday_minutes: 60, weekend_minutes: 180 }, { c1: true }, 'exam_survival');
  assert.equal(exam.schedule_config.mode, 'exam_survival');
});

test('computeRoadmapMetrics computes self vs verified % and unlocked ATS keywords', () => {
  const m = computeRoadmapMetrics({
    roadmap_data: {
      phases: [
        {
          id: 'phase-1',
          title: 'Backend APIs',
          milestone_bullet: 'Built REST APIs with PostgreSQL.',
          ats_keywords: ['PostgreSQL', 'REST API'],
          concepts: [{ id: 'c1' }, { id: 'c2' }]
        },
        {
          id: 'phase-2',
          title: 'Docker',
          milestone_bullet: 'Containerized service with Docker.',
          ats_keywords: ['Docker'],
          concepts: [{ id: 'c3' }, { id: 'c4' }]
        }
      ]
    },
    progress_state: { done: { c1: true, c2: true, c3: true } },
    verified_proofs: { 'phase-1': { type: 'quiz', score: 3, total: 3 } }
  });

  assert.equal(m.self_pct, 75);
  assert.equal(m.verified_pct, 50);
  assert.equal(m.phases_verified, 1);
  assert.deepEqual(m.unlocked_keywords, ['PostgreSQL', 'REST API']);
  assert.equal(m.ready_bullets.length, 1);
});

test('generateIcsCalendar exports valid VCALENDAR with next 7 scheduled study blocks', () => {
  const ics = generateIcsCalendar('Full Stack Developer', [
    { day_number: 1, date_iso: '2026-12-07', is_weekend: false, planned_minutes: 60, items: [{ title: 'React Hooks', build_task: 'Build counter' }] }
  ]);
  assert.match(ics, /BEGIN:VCALENDAR/);
  assert.match(ics, /BEGIN:VEVENT/);
  assert.match(ics, /SUMMARY:NEST Study Day 1: React Hooks/);
  assert.match(ics, /END:VCALENDAR/);
});

test('AES-GCM quiz token seals answers securely and normalizes 3-question micro-quiz', async () => {
  const { system, user } = buildPhaseQuizPrompt('Full Stack', { title: 'Phase 1', milestone_project: 'API', concepts: [{ title: 'REST', build_task: 'Router' }] });
  assert.match(system, /3-question/);
  assert.match(user, /REST/);

  const qs = normalizePhaseQuiz({
    questions: [
      { prompt: 'Q1?', options: ['A', 'B', 'C', 'D'], correct_index: 2, explanation: 'Because C' },
      { prompt: 'Q2?', options: ['A', 'B', 'C', 'D'], correct_index: 0, explanation: 'Because A' },
      { prompt: 'Q3?', options: ['A', 'B', 'C', 'D'], correct_index: 3, explanation: 'Because D' }
    ]
  });
  assert.equal(qs.length, 3);

  const token = await sealQuizPayload('test-secret-key', { uid: 'u1', answers: [2, 0, 3] });
  assert.doesNotMatch(token, /answers/);
  const opened = await openQuizPayload('test-secret-key', token);
  assert.deepEqual(opened.answers, [2, 0, 3]);
  await assert.rejects(() => openQuizPayload('wrong-key', token));
});
