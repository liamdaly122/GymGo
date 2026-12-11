import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from './db';
import {
  ImmutableWorkoutError,
  addChildSet,
  addExerciseToRoutine,
  addExerciseToWorkout,
  addSet,
  completeSet,
  completeSetWith,
  createRoutine,
  createRoutinesFromPlan,
  discardWorkout,
  finishWorkout,
  rateSetFromWatch,
  removeExerciseFromRoutine,
  removeExerciseFromWorkout,
  removeSet,
  reviveTidiedSet,
  startFreestyleWorkout,
  startWorkoutFromRoutine,
  updateRoutineExercise,
  updateSet,
} from './mutations';
import { seedIfEmpty } from './seed';
import { buildPlan } from '@/domain/programmes/plan';

const EXERCISE_A = 'exercise-a';
const EXERCISE_B = 'exercise-b';

beforeEach(async () => {
  await db.open();
  await Promise.all(db.tables.map((table) => table.clear()));
});

/**
 * The brief's central rule: "Editing a routine must never change a workout I
 * have already done." It is enforced structurally — starting a workout copies
 * the routine's exercises rather than referencing them — so these tests poke at
 * the structure, not just the happy path.
 */
describe('the routine prescription reaches the session', () => {
  it('copies rest and tempo onto the workout exercise', async () => {
    const routineId = await createRoutine('Strength A');
    const reId = await addExerciseToRoutine(routineId, EXERCISE_A);
    // A strength primary rests far longer than the exercise default.
    await updateRoutineExercise(reId, { rest_seconds: 210, tempo: '3-1-1-0' });

    const workoutId = await startWorkoutFromRoutine(routineId);

    const [copied] = await db.workout_exercises.where({ workout_id: workoutId }).toArray();
    expect(copied!.rest_seconds).toBe(210);
    expect(copied!.tempo).toBe('3-1-1-0');
  });

  it('but editing the routine afterwards cannot change what was performed', async () => {
    const routineId = await createRoutine('Strength A');
    const reId = await addExerciseToRoutine(routineId, EXERCISE_A);
    await updateRoutineExercise(reId, { rest_seconds: 210 });
    const workoutId = await startWorkoutFromRoutine(routineId);

    await updateRoutineExercise(reId, { rest_seconds: 60 });

    const [copied] = await db.workout_exercises.where({ workout_id: workoutId }).toArray();
    // Copied, not referenced — the same guarantee that protects the sets.
    expect(copied!.rest_seconds).toBe(210);
  });

  it('leaves rest null when the routine prescribes none, meaning use the default', async () => {
    const routineId = await createRoutine('Freestyle-ish');
    await addExerciseToRoutine(routineId, EXERCISE_A);

    const workoutId = await startWorkoutFromRoutine(routineId);

    const [copied] = await db.workout_exercises.where({ workout_id: workoutId }).toArray();
    expect(copied!.rest_seconds).toBeNull();
  });
});

describe('routine edits cannot reach finished workouts', () => {
  it('copies routine exercises into the workout instead of referencing them', async () => {
    const routineId = await createRoutine('Lower A');
    await addExerciseToRoutine(routineId, EXERCISE_A);
    const workoutId = await startWorkoutFromRoutine(routineId);

    const copied = await db.workout_exercises.where({ workout_id: workoutId }).toArray();
    expect(copied).toHaveLength(1);
    expect(copied[0]!.exercise_id).toBe(EXERCISE_A);
    // The copy is its own row, not the routine_exercise row.
    const routineExercises = await db.routine_exercises.toArray();
    expect(copied[0]!.id).not.toBe(routineExercises[0]!.id);
  });

  it('lays out the number of sets the routine plans for, unticked', async () => {
    const routineId = await createRoutine('Lower A');
    await addExerciseToRoutine(routineId, EXERCISE_A, { target_sets: 4 });
    const workoutId = await startWorkoutFromRoutine(routineId);

    const workoutExercises = await db.workout_exercises.where({ workout_id: workoutId }).toArray();
    const sets = await db.sets.where({ workout_exercise_id: workoutExercises[0]!.id }).toArray();

    expect(sets).toHaveLength(4);
    expect(sets.every((set) => !set.completed)).toBe(true);
    expect(sets.map((set) => set.set_index).sort()).toEqual([0, 1, 2, 3]);
  });

  it('discards planned sets that were never logged, so a plan is not fake history', async () => {
    const routineId = await createRoutine('Lower A');
    await addExerciseToRoutine(routineId, EXERCISE_A, { target_sets: 3 });
    const workoutId = await startWorkoutFromRoutine(routineId);
    const workoutExercises = await db.workout_exercises.where({ workout_id: workoutId }).toArray();
    const planned = (await db.sets.where({ workout_exercise_id: workoutExercises[0]!.id }).toArray())
      .sort((a, b) => a.set_index - b.set_index);

    await updateSet(planned[0]!.id, { weight_kg: 80, reps: 8 });
    await completeSet(planned[0]!.id);
    await finishWorkout(workoutId);

    const remaining = (await db.sets.where({ workout_exercise_id: workoutExercises[0]!.id }).toArray())
      .filter((set) => set.deleted_at === null);
    expect(remaining).toHaveLength(1);
    expect(remaining[0]!.weight_kg).toBe(80);
  });

  it('leaves a finished workout untouched when the routine is edited afterwards', async () => {
    const routineId = await createRoutine('Lower A');
    const routineExerciseId = await addExerciseToRoutine(routineId, EXERCISE_A, {
      target_sets: 3,
      rep_range_low: 5,
      rep_range_high: 8,
    });

    const workoutId = await startWorkoutFromRoutine(routineId);
    const workoutExercises = await db.workout_exercises.where({ workout_id: workoutId }).toArray();

    // Starting the routine laid out its planned sets; log the first one.
    const planned = (await db.sets.where({ workout_exercise_id: workoutExercises[0]!.id }).toArray())
      .sort((a, b) => a.set_index - b.set_index);
    await updateSet(planned[0]!.id, { weight_kg: 100, reps: 5 });
    await completeSet(planned[0]!.id);
    await finishWorkout(workoutId);

    // Now rewrite the routine completely.
    await updateRoutineExercise(routineExerciseId, {
      target_sets: 10,
      rep_range_low: 20,
      rep_range_high: 30,
    });
    await removeExerciseFromRoutine(routineExerciseId);
    await addExerciseToRoutine(routineId, EXERCISE_B);

    const afterEdit = await db.workout_exercises.where({ workout_id: workoutId }).toArray();
    expect(afterEdit).toHaveLength(1);
    expect(afterEdit[0]!.exercise_id).toBe(EXERCISE_A);

    const kept = (await db.sets.where({ workout_exercise_id: afterEdit[0]!.id }).toArray())
      .filter((set) => set.deleted_at === null);
    expect(kept).toHaveLength(1);
    expect(kept[0]!.weight_kg).toBe(100);
    expect(kept[0]!.reps).toBe(5);
  });
});

describe('finished workouts are immutable', () => {
  it('refuses to edit a set after the workout is finished', async () => {
    const workoutId = await startFreestyleWorkout();
    const workoutExerciseId = await addExerciseToWorkout(workoutId, EXERCISE_A);
    const setId = await addSet(workoutExerciseId, { weight_kg: 100, reps: 5 });
    await completeSet(setId);
    await finishWorkout(workoutId);

    await expect(updateSet(setId, { weight_kg: 200 })).rejects.toThrow(ImmutableWorkoutError);
    const stored = await db.sets.get(setId);
    expect(stored!.weight_kg).toBe(100);
  });

  it('refuses to add an exercise after the workout is finished', async () => {
    const workoutId = await startFreestyleWorkout();
    const workoutExerciseId = await addExerciseToWorkout(workoutId, EXERCISE_A);
    const setId = await addSet(workoutExerciseId, { weight_kg: 60, reps: 10 });
    await completeSet(setId);
    await finishWorkout(workoutId);

    await expect(addExerciseToWorkout(workoutId, EXERCISE_B)).rejects.toThrow(ImmutableWorkoutError);
  });

  it('refuses to finish a workout twice', async () => {
    const workoutId = await startFreestyleWorkout();
    const workoutExerciseId = await addExerciseToWorkout(workoutId, EXERCISE_A);
    await completeSet(await addSet(workoutExerciseId, { weight_kg: 60, reps: 10 }));
    await finishWorkout(workoutId);

    await expect(finishWorkout(workoutId)).rejects.toThrow(ImmutableWorkoutError);
  });
});

describe('finishing a workout', () => {
  it('discards sets that were never completed', async () => {
    const workoutId = await startFreestyleWorkout();
    const workoutExerciseId = await addExerciseToWorkout(workoutId, EXERCISE_A);
    const done = await addSet(workoutExerciseId, { weight_kg: 100, reps: 5 });
    const skipped = await addSet(workoutExerciseId, { weight_kg: 100, reps: 5 });
    await completeSet(done);

    await finishWorkout(workoutId);

    expect((await db.sets.get(done))!.deleted_at).toBeNull();
    // A set you did not do must not land in history as a set you did.
    expect((await db.sets.get(skipped))!.deleted_at).not.toBeNull();
  });

  it('drops exercises that were added but never logged against', async () => {
    const workoutId = await startFreestyleWorkout();
    const used = await addExerciseToWorkout(workoutId, EXERCISE_A);
    const unused = await addExerciseToWorkout(workoutId, EXERCISE_B);
    await completeSet(await addSet(used, { weight_kg: 80, reps: 8 }));

    await finishWorkout(workoutId);

    expect((await db.workout_exercises.get(used))!.deleted_at).toBeNull();
    expect((await db.workout_exercises.get(unused))!.deleted_at).not.toBeNull();
  });

  /** A Finish pressed on the watch, applied when the phone is next opened. */
  describe('at a time reported by the watch', () => {
    const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

    async function sessionStartedAt(startedAt: string) {
      const workoutId = await startFreestyleWorkout();
      await db.workouts.update(workoutId, { started_at: startedAt });
      const we = await addExerciseToWorkout(workoutId, EXERCISE_A);
      const done = await addSet(we, { weight_kg: 100, reps: 5 });
      const untouched = await addSet(we);
      const unused = await addExerciseToWorkout(workoutId, EXERCISE_B);
      return { workoutId, we, done, untouched, unused };
    }

    it('is stamped then, tidies at that time too, and changes every row now', async () => {
      const { workoutId, done, untouched, unused } = await sessionStartedAt(minutesAgo(130));
      await completeSetWith(done, { weight_kg: 100, reps: 5 }, { completedAt: minutesAgo(80) });
      const pressed = minutesAgo(75);
      const drained = Date.now();
      await db.outbox.clear();

      expect(await finishWorkout(workoutId, { finishedAt: pressed })).toBe(true);

      const workout = (await db.workouts.get(workoutId))!;
      expect(workout.finished_at).toBe(pressed);
      expect(Date.parse(workout.updated_at)).toBeGreaterThanOrEqual(drained);
      for (const row of [(await db.sets.get(untouched))!, (await db.workout_exercises.get(unused))!]) {
        expect(row.deleted_at).toBe(pressed);
        // Last write wins on updated_at: a stamp in the past would lose to the stored row.
        expect(Date.parse(row.updated_at)).toBeGreaterThanOrEqual(drained);
      }
      const queued = (await db.outbox.toArray()).map((entry) => entry.row_id);
      expect(queued).toEqual(expect.arrayContaining([workoutId, untouched, unused]));
    });

    it('is never before the session started or its last set, nor in the future', async () => {
      const early = await sessionStartedAt(minutesAgo(60));
      await finishWorkout(early.workoutId, { finishedAt: minutesAgo(90) });
      expect((await db.workouts.get(early.workoutId))!.finished_at).toBe((await db.workouts.get(early.workoutId))!.started_at);

      const overtaken = await sessionStartedAt(minutesAgo(60));
      const lastSet = minutesAgo(10);
      await completeSetWith(overtaken.done, { weight_kg: 100, reps: 5 }, { completedAt: lastSet });
      await finishWorkout(overtaken.workoutId, { finishedAt: minutesAgo(20) });
      expect((await db.workouts.get(overtaken.workoutId))!.finished_at).toBe(lastSet);

      const ahead = await sessionStartedAt(minutesAgo(60));
      const before = Date.now();
      await finishWorkout(ahead.workoutId, { finishedAt: new Date(Date.now() + 3_600_000).toISOString() });
      const stamped = Date.parse((await db.workouts.get(ahead.workoutId))!.finished_at!);
      expect(stamped).toBeGreaterThanOrEqual(before);
      expect(stamped).toBeLessThanOrEqual(Date.now());
    });

    it('refuses a time it cannot read, and writes nothing', async () => {
      const { workoutId } = await sessionStartedAt(minutesAgo(60));
      await expect(finishWorkout(workoutId, { finishedAt: 'after lunch' })).rejects.toThrow();
      expect((await db.workouts.get(workoutId))!.finished_at).toBeNull();
    });

    it('discards at the time Discard was pressed, changed now', async () => {
      const { workoutId } = await sessionStartedAt(minutesAgo(60));
      const pressed = minutesAgo(45);
      const drained = Date.now();
      await discardWorkout(workoutId, { deletedAt: pressed });
      const workout = (await db.workouts.get(workoutId))!;
      expect(workout.deleted_at).toBe(pressed);
      expect(Date.parse(workout.updated_at)).toBeGreaterThanOrEqual(drained);

      const early = await sessionStartedAt(minutesAgo(30));
      await discardWorkout(early.workoutId, { deletedAt: minutesAgo(90) });
      expect((await db.workouts.get(early.workoutId))!.deleted_at).toBe((await db.workouts.get(early.workoutId))!.started_at);
    });
  });

  /**
   * One of the two writes a finished workout takes: a set Finish itself
   * tidied away, done before that Finish (a late set from the watch).
   */
  it('takes back only a set its own Finish tidied away, done before it', async () => {
    const workoutId = await startFreestyleWorkout();
    const we = await addExerciseToWorkout(workoutId, EXERCISE_A);
    const done = await addSet(we, { weight_kg: 100, reps: 5 });
    const tidied = await addSet(we);
    const open = await addSet(we);
    const before = new Date(Date.now() - 60_000).toISOString();
    await completeSetWith(done, { weight_kg: 100, reps: 5 }, { completedAt: before });

    // Not finished yet: an ordinary set, for completeSetWith.
    expect(await reviveTidiedSet(open, { weight_kg: 100, reps: 5 }, before)).toBe(false);

    await finishWorkout(workoutId);
    const finishedAt = (await db.workouts.get(workoutId))!.finished_at!;
    const later = new Date(Date.parse(finishedAt) + 1000).toISOString();

    expect(await reviveTidiedSet(done, { weight_kg: 120, reps: 5 }, before)).toBe(false);
    expect(await reviveTidiedSet(tidied, { weight_kg: 100, reps: 5 }, later)).toBe(false);
    await expect(reviveTidiedSet(tidied, { weight_kg: -1, reps: 5 }, before)).rejects.toThrow();
    expect((await db.sets.get(done))!.weight_kg).toBe(100);
    expect((await db.sets.get(tidied))!.deleted_at).toBe(finishedAt);

    expect(await reviveTidiedSet(tidied, { weight_kg: 100, reps: 4 }, before)).toBe(true);
    expect(await db.sets.get(tidied)).toMatchObject({ completed: true, reps: 4, completed_at: before, deleted_at: null });
    // Once back, it is a finished set like any other.
    expect(await reviveTidiedSet(tidied, { weight_kg: 90, reps: 4 }, before)).toBe(false);
    await expect(updateSet(tidied, { weight_kg: 90 })).rejects.toThrow(ImmutableWorkoutError);
  });

  /**
   * The other write a finished workout takes: how many reps were left on a
   * set done and live, answered on the watch before that Finish. Only the
   * rating moves; nothing logged does.
   */
  it('takes a rating from the watch only on a set done and live, answered before that Finish', async () => {
    const workoutId = await startFreestyleWorkout();
    const we = await addExerciseToWorkout(workoutId, EXERCISE_A);
    const done = await addSet(we);
    const tidied = await addSet(we);
    const deleted = await addSet(we);
    const before = new Date(Date.now() - 60_000).toISOString();
    await completeSetWith(done, { weight_kg: 100, reps: 8 }, { completedAt: before });
    await completeSetWith(deleted, { weight_kg: 100, reps: 8 }, { completedAt: before });

    // Open: a set not done yet waits for its log.
    expect(await rateSetFromWatch(workoutId, tidied, 2, before)).toBe('deferred');
    expect(await rateSetFromWatch(workoutId, done, 4, before)).toBe('applied');
    await removeSet(deleted);
    expect(await rateSetFromWatch(workoutId, deleted, 2, before)).toBe('skipped');

    await finishWorkout(workoutId);
    const finished = (await db.sets.get(done))!;
    const finishedAt = (await db.workouts.get(workoutId))!.finished_at!;
    const later = new Date(Date.parse(finishedAt) + 1000).toISOString();

    expect(await rateSetFromWatch(workoutId, done, 3, later)).toBe('skipped');
    expect(await rateSetFromWatch(workoutId, deleted, 3, before)).toBe('skipped');
    expect(await rateSetFromWatch(workoutId, tidied, 3, later)).toBe('skipped');
    // Tidied by that Finish: its late log puts it back first.
    expect(await rateSetFromWatch(workoutId, tidied, 3, before)).toBe('deferred');
    expect(await rateSetFromWatch(crypto.randomUUID(), done, 3, before)).toBe('deferred');
    expect((await db.sets.get(done))!.rir).toBe(4);

    expect(await rateSetFromWatch(workoutId, done, 0, before)).toBe('revived');
    const { rir, updated_at: _updated, ...rest } = (await db.sets.get(done))!;
    const { rir: _was, updated_at: _then, ...was } = finished;
    expect(rir).toBe(0);
    expect(rest).toEqual(was);
    // A tap on a finished set is still refused.
    await expect(updateSet(done, { rir: 1 })).rejects.toThrow(ImmutableWorkoutError);
  });

  it('refuses a rating it cannot store, and writes nothing', async () => {
    const workoutId = await startFreestyleWorkout();
    const setId = await addSet(await addExerciseToWorkout(workoutId, EXERCISE_A));
    await completeSetWith(setId, { weight_kg: 100, reps: 8 });
    const now = new Date().toISOString();
    for (const rir of [5, -1, 2.5, Number.NaN]) await expect(rateSetFromWatch(workoutId, setId, rir, now)).rejects.toThrow();
    await expect(rateSetFromWatch(workoutId, setId, 2, 'after lunch')).rejects.toThrow();
    expect((await db.sets.get(setId))!.rir).toBeNull();
  });

  /**
   * An inbox drain can discard the very workout on screen (the watch's
   * Discard, or a start from the watch giving an empty one way) between a
   * check and the write. A discarded workout must not come out finished as
   * well, or the watch is told it was finished.
   */
  it('leaves a discarded workout as it is, and says so', async () => {
    const workoutId = await startFreestyleWorkout();
    const we = await addExerciseToWorkout(workoutId, EXERCISE_A);
    const untouched = await addSet(we);
    await discardWorkout(workoutId);
    await db.outbox.clear();

    expect(await finishWorkout(workoutId)).toBe(false);

    expect((await db.workouts.get(workoutId))!.finished_at).toBeNull();
    expect((await db.sets.get(untouched))!.deleted_at).toBeNull();
    expect((await db.workout_exercises.get(we))!.deleted_at).toBeNull();
    expect(await db.outbox.count()).toBe(0);
  });
});

describe('the outbox', () => {
  it('records every mutation in order for the sync layer to flush', async () => {
    const workoutId = await startFreestyleWorkout();
    const workoutExerciseId = await addExerciseToWorkout(workoutId, EXERCISE_A);
    await addSet(workoutExerciseId, { weight_kg: 100, reps: 5 });

    const entries = await db.outbox.orderBy('seq').toArray();
    expect(entries.map((entry) => entry.table_name)).toEqual([
      'workouts',
      'workout_exercises',
      'sets',
    ]);
    expect(entries.every((entry) => entry.op === 'put')).toBe(true);
  });

  /**
   * Backup uploads what the outbox names, so a write that skips it is a change
   * the backup never hears about. Finishing a session used to tidy away its
   * untouched sets without queueing it, and a restore brought them back as
   * empty sets in a finished workout.
   */
  it('queues every row a session changes, including what finishing tidies away', async () => {
    await seedIfEmpty();
    const plan = buildPlan(
      { goalId: 'build_muscle', splitId: 'upper_lower', days: 4 },
      await db.exercises.toArray(),
      {},
    );
    const { planId, routineIds } = await createRoutinesFromPlan(plan);
    // A stale week counter, as a crash or an import can leave one.
    await db.plans.update(planId, { current_week: 3 });
    await db.outbox.clear();

    const workoutId = await startWorkoutFromRoutine(routineIds[0]!);
    const queuedNow = async () =>
      new Set((await db.outbox.toArray()).map((entry) => `${entry.table_name}:${entry.row_id}`));
    expect((await queuedNow()).has(`plans:${planId}`), 'the refreshed week counter').toBe(true);

    const [first, second] = (await db.workout_exercises.where({ workout_id: workoutId }).toArray()).sort(
      (a, b) => a.position - b.position,
    );
    const sets = (await db.sets.where({ workout_exercise_id: first!.id }).toArray()).sort(
      (a, b) => a.set_index - b.set_index,
    );
    // Done a minute ago, so the answers below come after it, as they do on the wrist.
    await completeSetWith(sets[0]!.id, { weight_kg: 100, reps: 5 }, { completedAt: new Date(Date.now() - 60_000).toISOString() });
    await completeSetWith(sets[1]!.id, { weight_kg: 100, reps: 5 });
    await addChildSet(sets[1]!.id, 'drop');

    // A backup round mid-session, as the two-minute loop runs one: everything
    // so far is up, and only what changes from here is queued.
    await db.outbox.clear();
    await new Promise((resolve) => setTimeout(resolve, 5));
    const since = Date.now();

    await removeSet(sets[1]!.id);
    await removeExerciseFromWorkout(second!.id);
    // Rated on the wrist, once while the session is open and once arriving
    // after Finish on the phone, given before it.
    expect(await rateSetFromWatch(workoutId, sets[0]!.id, 2, new Date().toISOString())).toBe('applied');
    const answered = new Date(Date.now() - 1000).toISOString();
    await finishWorkout(workoutId);
    expect(await rateSetFromWatch(workoutId, sets[0]!.id, 1, answered)).toBe('revived');

    const queued = await queuedNow();
    const missed: string[] = [];
    for (const table of ['workouts', 'workout_exercises', 'sets'] as const) {
      for (const row of (await db.table(table).toArray()) as Array<{ id: string; updated_at: string }>) {
        if (Date.parse(row.updated_at) >= since && !queued.has(`${table}:${row.id}`)) missed.push(`${table}:${row.id}`);
      }
    }
    expect(missed, 'rows changed without telling the backup').toEqual([]);
  });
});

describe('deletes are soft', () => {
  it('marks rows deleted rather than removing them, so the delete can propagate', async () => {
    const routineId = await createRoutine('Scratch');
    const routineExerciseId = await addExerciseToRoutine(routineId, EXERCISE_A);

    await removeExerciseFromRoutine(routineExerciseId);

    const row = await db.routine_exercises.get(routineExerciseId);
    expect(row).toBeDefined();
    expect(row!.deleted_at).not.toBeNull();
  });
});

describe('logging the numbers on screen', () => {
  it('writes the values and the tick together', async () => {
    const workoutId = await startFreestyleWorkout();
    const workoutExerciseId = await addExerciseToWorkout(workoutId, EXERCISE_A);
    const setId = await addSet(workoutExerciseId);

    // Nothing typed: Done logs the suggestion, not 0kg × 0.
    await completeSetWith(setId, { weight_kg: 102.5, reps: 6 });

    const stored = await db.sets.get(setId);
    expect(stored).toMatchObject({ weight_kg: 102.5, reps: 6, completed: true });
    expect(stored!.completed_at).not.toBeNull();

    const queued = (await db.outbox.toArray()).filter((entry) => entry.row_id === setId);
    expect(queued.at(-1)!.payload).toMatchObject({ weight_kg: 102.5, reps: 6, completed: true });
  });

  it('keeps reps whole', async () => {
    const workoutId = await startFreestyleWorkout();
    const setId = await addSet(await addExerciseToWorkout(workoutId, EXERCISE_A));
    await completeSetWith(setId, { weight_kg: 40, reps: 7.6 });
    expect((await db.sets.get(setId))!.reps).toBe(8);
  });

  it('refuses a number that cannot be lifted', async () => {
    const workoutId = await startFreestyleWorkout();
    const setId = await addSet(await addExerciseToWorkout(workoutId, EXERCISE_A));
    await expect(completeSetWith(setId, { weight_kg: -5, reps: 5 })).rejects.toThrow();
    await expect(completeSetWith(setId, { weight_kg: 50, reps: Number.NaN })).rejects.toThrow();
    expect((await db.sets.get(setId))!.completed).toBe(false);
  });

  it('cannot touch a finished workout', async () => {
    const workoutId = await startFreestyleWorkout();
    const workoutExerciseId = await addExerciseToWorkout(workoutId, EXERCISE_A);
    const logged = await addSet(workoutExerciseId, { weight_kg: 100, reps: 5 });
    await completeSet(logged);
    await finishWorkout(workoutId);

    await expect(completeSetWith(logged, { weight_kg: 200, reps: 1 })).rejects.toThrow(
      ImmutableWorkoutError,
    );
    expect((await db.sets.get(logged))!.weight_kg).toBe(100);
  });

  /**
   * A drain applying a set from the watch while Finish is pressed on the
   * phone. Checked first and written after, a Finish landing in between left
   * the set ticked and deleted, which nothing could mend afterwards. Checked
   * and written in one step, the Finish comes wholly before or wholly after.
   */
  it('never ticks a set that a Finish tidied away after the check', async () => {
    const workoutId = await startFreestyleWorkout();
    const workoutExerciseId = await addExerciseToWorkout(workoutId, EXERCISE_A);
    await completeSetWith(await addSet(workoutExerciseId), { weight_kg: 100, reps: 5 });
    const setId = await addSet(workoutExerciseId);

    // Finish pressed on the screen, outside this write, the moment the workout has been read as open.
    const workouts = db.workouts as unknown as { get(key: string): Promise<unknown> };
    const read = workouts.get.bind(workouts);
    let finishing: Promise<boolean> | null = null;
    const spy = vi.spyOn(workouts, 'get').mockImplementation(async (key: string) => {
      const row = await read(key);
      finishing ??= Dexie.ignoreTransaction(() => finishWorkout(workoutId));
      return row;
    });
    const logged = await completeSetWith(setId, { weight_kg: 100, reps: 4 }).then(
      () => true,
      (cause: unknown) => {
        if (cause instanceof ImmutableWorkoutError) return false;
        throw cause;
      },
    );
    spy.mockRestore();
    expect(await finishing).toBe(true);

    const set = (await db.sets.get(setId))!;
    // Logged before the Finish, which keeps it; or refused, and tidied away untouched.
    expect(set).toMatchObject(
      logged ? { completed: true, reps: 4, deleted_at: null } : { completed: false, deleted_at: expect.any(String) },
    );
  });
});
