import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from './db';
import { exerciseSessions } from './history';
import { suggestionFor } from './queries';
import type { Plan, Workout } from './schema';
import { seedIfEmpty } from './seed';
import { makeSet, makeWorkout } from '@/domain/testFactories';
import { newId } from '@/lib/ids';

const PLAN_ID = 'plan-block';

beforeEach(async () => {
  await db.open();
  await Promise.all(db.tables.map((table) => table.clear()));
  await seedIfEmpty();
  const plan: Plan = {
    id: PLAN_ID, name: 'Build muscle · Upper / Lower', goal: 'hypertrophy', days_per_week: 2, block_weeks: 5,
    current_week: 5, started_at: '2026-09-01T09:00:00.000Z', routine_ids: [], training_days: [1, 4],
    phase_name: 'Deload', deload_week: 5, completed_at: null,
    user_id: null, created_at: '2026-09-01T09:00:00.000Z', updated_at: '2026-09-01T09:00:00.000Z', deleted_at: null,
  };
  await db.plans.add(plan);
});

const bench = async () => (await db.exercises.toArray()).find((exercise) => exercise.equipment === 'barbell')!;

/** A finished session of one lift, on the September day given. */
async function trained(exerciseId: string, day: number, sets: Array<[number, number]>, workout: Partial<Workout> = {}) {
  const at = new Date(Date.UTC(2026, 8, day, 18)).toISOString();
  const workoutId = newId();
  await db.workouts.add(makeWorkout({ id: workoutId, started_at: at, finished_at: at, ...workout }));
  const workoutExerciseId = newId();
  await db.workout_exercises.add({
    id: workoutExerciseId, workout_id: workoutId, exercise_id: exerciseId, position: 0, superset_group: null,
    technique: 'straight', notes: null, rest_seconds: null, tempo: null,
    user_id: null, created_at: at, updated_at: at, deleted_at: null,
  });
  await db.sets.bulkAdd(
    sets.map(([weight, reps], index) =>
      makeSet({ id: newId(), workout_exercise_id: workoutExerciseId, set_index: index, weight_kg: weight, reps, completed_at: at }),
    ),
  );
  return workoutId;
}

describe('a lift’s history', () => {
  it('marks the session trained in a block’s deload week, and nothing else', async () => {
    const lift = await bench();
    const week4 = await trained(lift.id, 22, [[100, 8]], { plan_id: PLAN_ID, plan_week: 4, plan_session_index: 0 });
    const deload = await trained(lift.id, 29, [[90, 8]], { plan_id: PLAN_ID, plan_week: 5, plan_session_index: 0 });
    const freestyle = await trained(lift.id, 30, [[100, 8]]);

    const byWorkout = new Map((await exerciseSessions(lift.id)).map((session) => [session.workout_id, session]));
    expect(byWorkout.get(week4)?.deload).toBe(false);
    expect(byWorkout.get(deload)?.deload).toBe(true);
    expect(byWorkout.get(freestyle)?.deload).toBe(false);
  });

  it('lets the next block build on the week before the deload', async () => {
    const lift = await bench();
    await trained(lift.id, 22, [[100, 8], [100, 8], [100, 8]], { plan_id: PLAN_ID, plan_week: 4, plan_session_index: 0 });
    await trained(lift.id, 29, [[90, 8], [90, 8]], { plan_id: PLAN_ID, plan_week: 5, plan_session_index: 0 });

    // Freestyle, so the range is last time's: every set matched it at 100kg.
    const suggestion = await suggestionFor(makeWorkout({ id: 'next', finished_at: null }), lift.id);
    expect(suggestion).toMatchObject({ kind: 'add_weight', weight_kg: 102.5 });
  });

  it('says when a lift is stuck, across sessions', async () => {
    const lift = await bench();
    for (const day of [8, 11, 15]) await trained(lift.id, day, [[100, 8], [100, 8], [100, 7]]);

    const suggestion = await suggestionFor(makeWorkout({ id: 'next', finished_at: null }), lift.id);
    expect(suggestion?.kind).toBe('reset');
    expect(suggestion?.reason).toMatch(/^Stuck at 100kg × 8 for 3 sessions\./);
  });
});

/** Back after a long break, from any training (`src/domain/comeback.ts`). */
describe('a first session back', () => {
  it('is marked in a lift’s history, a fortnight or more after any training', async () => {
    const lift = await bench();
    const before = await trained(lift.id, 1, [[100, 8]]);
    const back = await trained(lift.id, 20, [[90, 8]]);
    const byWorkout = new Map((await exerciseSessions(lift.id)).map((session) => [session.workout_id, session]));
    expect(byWorkout.get(before)?.comeback).toBe(false);
    expect(byWorkout.get(back)?.comeback).toBe(true);
  });

  it('starts 10% lighter, and says why', async () => {
    const lift = await bench();
    await trained(lift.id, 4, [[100, 8], [100, 8], [100, 8]]);
    const startedAt = new Date(Date.UTC(2026, 8, 25, 18)).toISOString();
    const suggestion = await suggestionFor(makeWorkout({ id: 'next', started_at: startedAt, finished_at: null }), lift.id);
    // 102.5 would have been next; 10% off it, rounded down to the bar's 2.5kg steps.
    expect(suggestion).toMatchObject({ weight_kg: 90, scaled_down: true });
    expect(suggestion?.reason).toMatch(/Back after 21 days, so 10% lighter to ease back in\.$/);
  });
});
