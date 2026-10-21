/**
 * A lift's past sessions, as the progression engine and the screens read
 * them. A module of its own so the reads behind a block's end (`blocks.ts`)
 * can use it too: `queries.ts` already imports `blocks.ts`. Reads only.
 */
import { db } from './db';
import type { Plan, Workout } from './schema';
import type { ExerciseSession } from '@/domain/previousPerformance';
import { comebackWorkoutIds } from '@/domain/comeback';
import { isDeloadWeek } from '@/domain/programmes/block';

/**
 * Every past session in which an exercise was performed, in no set order: the
 * rules that care sort by `performed_at`.
 *
 * Only finished workouts count: a session still in progress is not yet history,
 * and including it would let the current session report itself as "last time".
 * Each carries its readiness, whether it was a block's deload week, and
 * whether it was a first session back after a long break, so the engine can
 * leave out what was lighter on purpose.
 */
export async function exerciseSessions(exerciseId: string): Promise<ExerciseSession[]> {
  const workoutExercises = (await db.workout_exercises.where({ exercise_id: exerciseId }).toArray()).filter(
    (we) => we.deleted_at === null,
  );
  if (workoutExercises.length === 0) return [];

  const workouts = await db.workouts.bulkGet([...new Set(workoutExercises.map((we) => we.workout_id))]);
  const workoutById = new Map(
    workouts
      .filter((w): w is Workout => Boolean(w) && w!.deleted_at === null && w!.finished_at !== null)
      .map((w) => [w.id, w]),
  );

  // A deleted plan still says how long its block ran.
  const planIds = [...new Set([...workoutById.values()].flatMap((w) => (w.plan_id ? [w.plan_id] : [])))];
  const planById = new Map(
    (await db.plans.bulkGet(planIds)).filter((plan): plan is Plan => Boolean(plan)).map((plan) => [plan.id, plan]),
  );

  // A break is from training, not from this lift, so it is read across every
  // finished workout.
  const comebacks = comebackWorkoutIds(
    (await db.workouts.toArray()).filter((w) => w.deleted_at === null && w.finished_at !== null),
  );

  const sets = (
    await db.sets.where('workout_exercise_id').anyOf(workoutExercises.map((we) => we.id)).toArray()
  ).filter((set) => set.deleted_at === null);

  const sessions: ExerciseSession[] = [];
  for (const we of workoutExercises) {
    const workout = workoutById.get(we.workout_id);
    if (!workout) continue;
    const plan = workout.plan_id ? planById.get(workout.plan_id) : undefined;
    sessions.push({
      workout_id: workout.id,
      performed_at: workout.finished_at ?? workout.started_at,
      sets: sets.filter((set) => set.workout_exercise_id === we.id),
      readiness: workout.readiness,
      deload: plan ? isDeloadWeek(workout.plan_week, plan.block_weeks) : false,
      comeback: comebacks.has(workout.id),
    });
  }
  return sessions;
}
