import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from './db';
import {
  addExerciseToRoutine,
  addExerciseToWorkout,
  addSet,
  completeSetWith,
  createRoutine,
  finishWorkout,
  startFreestyleWorkout,
} from './mutations';
import { reminderPlanFor } from './reminders';
import type { Exercise, Plan } from './schema';
import { makeWorkout } from '@/domain/testFactories';
import { nowIso } from '@/lib/dates';

const BENCH = 'exercise-bench';
const ROW = 'exercise-row';

/** 5 October 2026 is a Monday. */
const MONDAY = '2026-10-05';
const local = (day: string, time: string) => new Date(`${day}T${time}:00`);

function exercise(id: string, name: string): Exercise {
  return {
    id,
    name,
    primary_muscle: 'chest',
    secondary_muscles: [],
    equipment: 'barbell',
    movement_pattern: 'horizontal_push',
    is_compound: true,
    is_unilateral: false,
    experience_level: 'beginner',
    fatigue_cost: 4,
    demo_url: null,
    default_rest_seconds: 150,
    setup_notes: null,
    is_custom: false,
    source_id: id,
    increment_kg: null,
    user_id: null,
    created_at: nowIso(),
    updated_at: nowIso(),
    deleted_at: null,
  };
}

beforeEach(async () => {
  await db.open();
  await Promise.all(db.tables.map((table) => table.clear()));
  await db.exercises.bulkAdd([exercise(BENCH, 'Barbell Bench Press'), exercise(ROW, 'Barbell Row')]);
});

/** Push A (two lifts) on Mondays and Pull A (one) on Thursdays, from 5 October. */
async function pushPull(): Promise<{ planId: string; push: string; pull: string }> {
  const push = await createRoutine('Push A');
  await addExerciseToRoutine(push, BENCH);
  await addExerciseToRoutine(push, ROW);
  const pull = await createRoutine('Pull A');
  await addExerciseToRoutine(pull, ROW);
  const plan: Plan = {
    id: 'plan-1',
    name: 'Build muscle · Push / Pull',
    goal: 'hypertrophy',
    days_per_week: 2,
    block_weeks: 5,
    current_week: 1,
    started_at: local(MONDAY, '07:00').toISOString(),
    routine_ids: [push, pull],
    training_days: [1, 4],
    phase_name: null,
    deload_week: 5,
    completed_at: null,
    user_id: null,
    created_at: nowIso(),
    updated_at: nowIso(),
    deleted_at: null,
  };
  await db.plans.add(plan);
  return { planId: plan.id, push, pull };
}

/** A freestyle bench session of three sets, moved to `day` at `time`; finished unless told otherwise. */
async function benchSession(day: string, time: string, finish = true): Promise<string> {
  const workoutId = await startFreestyleWorkout();
  const entry = await addExerciseToWorkout(workoutId, BENCH);
  for (let index = 0; index < 3; index += 1) {
    const setId = await addSet(entry, { weight_kg: 100, reps: 5 });
    await completeSetWith(setId, { weight_kg: 100, reps: 5 });
  }
  if (finish) await finishWorkout(workoutId);
  await db.workouts.update(workoutId, {
    started_at: local(day, time).toISOString(),
    finished_at: finish ? local(day, time).toISOString() : null,
  });
  return workoutId;
}

describe('the reminders read from the database', () => {
  it("name the session up next, with what its routine holds, and the one after for the watch's start", async () => {
    const { push } = await pushPull();
    const plan = await reminderPlanFor(local(MONDAY, '08:00'), { time: '12:00', streak: false });

    expect(plan.routineId).toBe(push);
    expect(plan.pending[0]).toMatchObject({ day: MONDAY, title: 'Push A today' });
    expect(plan.pending[0]!.body).toMatch(/^Week 1 of 5 · 2 exercises · about \d+ min$/);
    expect(plan.afterStart[0]).toMatchObject({ day: '2026-10-08', title: 'Pull A today' });
    expect(plan.afterStart[0]!.body).toMatch(/^Week 1 of 5 · 1 exercise · about \d+ min$/);
  });

  it("drop today's once its session is under way, and name that workout for native code", async () => {
    const { planId, pull } = await pushPull();
    const underWay = makeWorkout({
      plan_id: planId,
      plan_week: 1,
      plan_session_index: 0,
      started_at: local(MONDAY, '07:30').toISOString(),
      finished_at: null,
    });
    await db.workouts.add(underWay);
    // A freestyle session open alongside is no session of the block.
    await benchSession(MONDAY, '07:45', false);
    const plan = await reminderPlanFor(local(MONDAY, '08:00'), { time: '12:00', streak: false });

    expect(plan.routineId).toBe(pull);
    expect(plan.pending[0]).toMatchObject({ day: '2026-10-08', title: 'Pull A today' });
    expect(plan.underWay).toBe(underWay.id);
  });

  it('name nothing with no block running', async () => {
    const plan = await reminderPlanFor(local(MONDAY, '08:00'), { time: '12:00', streak: true });
    expect(plan).toEqual({ pending: [], afterStart: [], routineId: null, underWay: null });
  });
});

describe('the streak nudge read from the database', () => {
  /** Last week hit three sessions, so a one-week streak; this week has one so far. */
  async function aWeekHitAndOneMore(): Promise<void> {
    await benchSession('2026-09-28', '18:00');
    await benchSession('2026-09-30', '18:00');
    await benchSession('2026-10-02', '18:00');
    await benchSession(MONDAY, '06:00');
  }

  it('asks for what the week still needs', async () => {
    await aWeekHitAndOneMore();
    const plan = await reminderPlanFor(local(MONDAY, '08:00'), { time: '12:00', streak: true });
    expect(plan.pending).toMatchObject([
      { kind: 'streak', day: '2026-10-10', title: 'Keep your 1-week streak', body: 'Two more sessions this week do it.' },
    ]);
  });

  it('counts a session under way, as it will once finished', async () => {
    await aWeekHitAndOneMore();
    await benchSession(MONDAY, '07:30', false);
    const plan = await reminderPlanFor(local(MONDAY, '08:00'), { time: '12:00', streak: true });
    expect(plan.pending).toMatchObject([
      { kind: 'streak', day: '2026-10-11', body: 'One more session this week does it.' },
    ]);
  });

  it('is left out while switched off', async () => {
    await aWeekHitAndOneMore();
    const plan = await reminderPlanFor(local(MONDAY, '08:00'), { time: '12:00', streak: false });
    expect(plan.pending).toEqual([]);
  });
});
