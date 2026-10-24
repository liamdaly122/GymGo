import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from './db';
import {
  addExerciseToRoutine,
  addExerciseToWorkout,
  addSet,
  completeSet,
  completeSetWith,
  createRoutine,
  createRoutinesFromPlan,
  discardWorkout,
  finishWorkout,
  planRoutineStart,
  removeExerciseFromWorkout,
  removeSet,
  startFreestyleWorkout,
  startWorkoutFromRoutine,
  swapRoutineExercise,
  updateRoutineExercise,
} from './mutations';
import { exerciseSessions, planScheduleFor, sessionPreview, setSuggestion, suggestionFor } from './queries';
import type { Plan, Workout, WorkoutExercise, WorkoutSet } from './schema';
import { seedIfEmpty } from './seed';
import {
  applyWatchEvent,
  applyWatchEvents,
  CLOSED_KEPT,
  watchContextFor,
  watchSnapshotFor,
  WATCH_EVENT_TTL_MS,
  type WatchEvent,
} from './watch';
import { buildPlan } from '@/domain/programmes/plan';
import { localIsoDate } from '@/domain/schedule';
import { parseStartLayout, type StartLayout } from '@/domain/startLayout';
import type { Equipment } from '@/domain/types';
import { snapshotForReadiness, type WatchSnapshot } from '@/domain/watch';
import type { WatchContext, WatchReady } from '@/domain/watchProtocol';
import { stationName, stationOutline } from '@/features/workout/outline';

const describeStation = (entries: Parameters<typeof stationName>[0]) => ({
  name: stationName(entries),
  outline: stationOutline(entries),
});

const OPTIONS = { phoneClaim: null, settings: { sound: true, vibrate: false } };
const context = (today = new Date()): Promise<WatchContext> => watchContextFor(today, describeStation, OPTIONS);

const COMMERCIAL: Equipment[] = [
  'barbell', 'dumbbell', 'kettlebell', 'cable', 'machine', 'bands',
  'bodyweight', 'ez_bar', 'exercise_ball', 'medicine_ball', 'other',
];

let exerciseIds: string[] = [];

beforeEach(async () => {
  await db.open();
  await Promise.all(db.tables.map((table) => table.clear()));
  await seedIfEmpty();
  const barbell = (await db.exercises.toArray()).filter((exercise) => exercise.equipment === 'barbell');
  exerciseIds = barbell.slice(0, 2).map((exercise) => exercise.id);
});

/**
 * A block that trains one day a week, today, so the session up next is
 * today's whatever day the suite runs. `weeks: 1` makes that week the deload.
 */
async function blockToday(options: { weeks?: number } = {}): Promise<{ plan: Plan; routineId: string }> {
  const exercises = await db.exercises.toArray();
  const generated = buildPlan({ goalId: 'build_muscle', splitId: 'push_pull_legs', days: 3 }, exercises, {
    equipment: COMMERCIAL,
  });
  const { planId, routineIds } = await createRoutinesFromPlan(generated);
  const start = new Date();
  start.setHours(12, 0, 0, 0);
  await db.plans.update(planId, {
    started_at: start.toISOString(),
    training_days: [start.getDay()],
    block_weeks: options.weeks ?? 5,
  });
  return { plan: (await db.plans.get(planId))!, routineId: routineIds[0]! };
}

async function readyNow(): Promise<WatchReady> {
  const ready = (await context()).home.ready;
  if (!ready) throw new Error('no session ready');
  return ready;
}

const layoutOf = (ready: WatchReady): StartLayout => parseStartLayout(JSON.parse(ready.layout))!;

const event = (overrides: Partial<WatchEvent>): WatchEvent => ({
  id: crypto.randomUUID(), kind: 'completeSet', workoutId: '', at: new Date().toISOString(), ...overrides,
});

const startOf = (ready: WatchReady, at = new Date().toISOString()): WatchEvent =>
  event({ kind: 'startWorkout', workoutId: ready.snapshot.workoutId, at, routineId: ready.routineId, layout: ready.layout });

const DAY = 24 * 60 * 60 * 1000;

/** A minute apart, oldest first, ending now. */
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

async function rowsOf(workoutId: string): Promise<{ workout: Workout; exercises: WorkoutExercise[]; sets: WorkoutSet[] }> {
  const workout = (await db.workouts.get(workoutId))!;
  const exercises = (await db.workout_exercises.where({ workout_id: workoutId }).toArray()).sort((a, b) => a.position - b.position);
  const sets = (await db.sets.where('workout_exercise_id').anyOf(exercises.map((we) => we.id)).toArray()).sort(
    (a, b) =>
      exercises.findIndex((we) => we.id === a.workout_exercise_id) - exercises.findIndex((we) => we.id === b.workout_exercise_id) ||
      a.set_index - b.set_index,
  );
  return { workout, exercises, sets };
}

/** The rows, with what differs between two starts of the same session taken out. */
async function shapeOf(workoutId: string) {
  const { workout, exercises, sets } = await rowsOf(workoutId);
  const strip = ({ id: _id, created_at: _c, updated_at: _u, ...rest }: { id: string; created_at: string; updated_at: string }) => rest;
  const { started_at: _started, ...header } = strip(workout) as Omit<Workout, 'id' | 'created_at' | 'updated_at'>;
  return {
    workout: header,
    exercises: exercises.map((we) => {
      const { workout_id: _w, ...rest } = strip(we) as Omit<WorkoutExercise, 'id' | 'created_at' | 'updated_at'>;
      return rest;
    }),
    sets: sets.map((set) => {
      const { workout_exercise_id: we, ...rest } = strip(set) as Omit<WorkoutSet, 'id' | 'created_at' | 'updated_at'>;
      return { ...rest, position: exercises.findIndex((row) => row.id === we) };
    }),
  };
}

/**
 * Presses Finish on the phone for a workout just after the `read`th row read
 * from now (counting the workouts, workout exercises and sets tables), as the
 * screen would: from outside whatever transaction made that read. `landed`
 * puts the reads back and says whether it was pressed, once that Finish is over.
 */
function finishOnRead(read: number, workoutId: string): { landed(): Promise<boolean> } {
  let reads = 0;
  let finishing: Promise<boolean> | null = null;
  const tables = [db.workouts, db.workout_exercises, db.sets] as unknown as { get(key: string): Promise<unknown> }[];
  const spies = tables.map((table) => {
    const get = table.get.bind(table);
    return vi.spyOn(table, 'get').mockImplementation(async (key: string) => {
      const row = await get(key);
      if (reads++ === read) finishing = Dexie.ignoreTransaction(() => finishWorkout(workoutId));
      return row;
    });
  });
  return {
    async landed() {
      for (const spy of spies) spy.mockRestore();
      if (!finishing) return false;
      await finishing;
      return true;
    },
  };
}

async function counts() {
  return Object.fromEntries(await Promise.all(db.tables.map(async (table) => [table.name, await table.count()])));
}

async function session() {
  const workoutId = await startFreestyleWorkout();
  const we = await addExerciseToWorkout(workoutId, exerciseIds[0]!);
  const sets = [await addSet(we), await addSet(we), await addSet(we)];
  return { workoutId, we, sets };
}

describe('the list the phone sends', () => {
  it('holds every set of the workout under way', async () => {
    const { workoutId, sets } = await session();
    const snapshot = (await watchSnapshotFor(workoutId, describeStation))!;
    expect(snapshot.workoutId).toBe(workoutId);
    expect(snapshot.sets.map((set) => set.id)).toEqual(sets);
    expect(snapshot.stations).toHaveLength(1);
    expect(Object.keys(snapshot.lifts)).toEqual([exerciseIds[0]]);
  });

  it('is nothing once the workout is finished', async () => {
    const { workoutId } = await session();
    await finishWorkout(workoutId);
    expect(await watchSnapshotFor(workoutId, describeStation)).toBeNull();
  });
});

describe('a set logged on the wrist', () => {
  it('lands as a tap would, stamped when it was done, and is queued for backup', async () => {
    const { workoutId, sets } = await session();
    await db.outbox.clear();
    const at = new Date(Date.now() - 60_000).toISOString();
    expect(await applyWatchEvent(event({ workoutId, setId: sets[0], weight: 100, reps: 5, at }))).toBe('applied');

    const set = (await db.sets.get(sets[0]!))!;
    expect(set).toMatchObject({ completed: true, weight_kg: 100, reps: 5, completed_at: at });
    // Stamped a minute ago, but changed now, so it syncs forward.
    expect(Date.parse(set.updated_at)).toBeGreaterThan(Date.parse(set.completed_at!));
    expect((await db.outbox.toArray()).map((entry) => entry.row_id)).toContain(sets[0]);
  });

  it('is skipped when the phone has deleted the set', async () => {
    const { workoutId, sets } = await session();
    await removeSet(sets[1]!);
    expect(await applyWatchEvent(event({ workoutId, setId: sets[1], weight: 100, reps: 5 }))).toBe('skipped');
  });

  it('is skipped once the workout is finished, which is immutable', async () => {
    const { workoutId, sets } = await session();
    await finishWorkout(workoutId);
    expect(await applyWatchEvent(event({ workoutId, setId: sets[0], weight: 100, reps: 5 }))).toBe('skipped');
  });

  it('loses to a later log of the same set on the phone', async () => {
    const { workoutId, sets } = await session();
    await applyWatchEvent(event({ workoutId, setId: sets[0], weight: 105, reps: 5, at: '2026-10-14T18:50:00.000Z' }));
    expect(await applyWatchEvent(event({ workoutId, setId: sets[0], weight: 100, reps: 5, at: '2026-10-14T18:42:00.000Z' }))).toBe('skipped');
    expect((await db.sets.get(sets[0]!))!.weight_kg).toBe(105);
  });

  /** The slow copy of an event, arriving after the phone fixed the set. */
  it('is skipped when the set was completed at exactly its time: it is the same event again', async () => {
    const { workoutId, sets } = await session();
    const logged = event({ workoutId, setId: sets[0], weight: 100, reps: 5, at: '2026-10-14T18:42:00Z' });
    expect(await applyWatchEvent(logged)).toBe('applied');
    await completeSetWith(sets[0]!, { weight_kg: 102.5, reps: 5 }, { completedAt: '2026-10-14T18:42:00Z' });
    expect(await applyWatchEvent({ ...logged, id: crypto.randomUUID() })).toBe('skipped');
    expect((await db.sets.get(sets[0]!))!.weight_kg).toBe(102.5);
  });

  /**
   * Logged on the wrist while the phone was out of range, and Finish pressed
   * on the phone before WatchConnectivity delivered it. Finish tidied the set
   * away as unticked; skipping it then, and acknowledging that, made the
   * watch forget it, so the set was lost on both.
   */
  describe('arriving after Finish on the phone', () => {
    it('goes back into the workout as the watch logged it, queued, and counts', async () => {
      const { workoutId, sets } = await session();
      await completeSetWith(sets[0]!, { weight_kg: 100, reps: 5 }, { completedAt: minutesAgo(6) });
      const late = event({ workoutId, setId: sets[1], weight: 100, reps: 4, at: minutesAgo(3) });
      await finishWorkout(workoutId);
      const finishedAt = (await db.workouts.get(workoutId))!.finished_at;
      await db.outbox.clear();
      const drained = Date.now();

      expect(await applyWatchEvents([late])).toEqual({ acknowledge: [late.id], keep: [], finished: [], revived: [workoutId] });

      const set = (await db.sets.get(sets[1]!))!;
      expect(set).toMatchObject({ completed: true, weight_kg: 100, reps: 4, completed_at: late.at, deleted_at: null });
      expect(Date.parse(set.updated_at)).toBeGreaterThanOrEqual(drained);
      expect((await db.outbox.toArray()).map((entry) => entry.row_id)).toEqual([sets[1]]);
      // Everything else stays as that Finish left it.
      expect((await db.sets.get(sets[2]!))!.deleted_at).toBe(finishedAt);
      expect((await db.workouts.get(workoutId))!.finished_at).toBe(finishedAt);
      // The lift's history has it, which is what records, last time and volume read.
      const history = (await exerciseSessions(exerciseIds[0]!)).find((entry) => entry.workout_id === workoutId)!;
      expect(history.sets.map((entry) => entry.id).sort()).toEqual([sets[0], sets[1]].sort());
    });

    it('brings its exercise back too, when Finish dropped it for having nothing logged', async () => {
      const { workoutId, sets } = await session();
      await completeSetWith(sets[0]!, { weight_kg: 100, reps: 5 }, { completedAt: minutesAgo(8) });
      const other = await addExerciseToWorkout(workoutId, exerciseIds[1]!);
      const otherSet = await addSet(other);
      const late = event({ workoutId, setId: otherSet, weight: 60, reps: 10, at: minutesAgo(2) });
      await finishWorkout(workoutId);
      expect((await db.workout_exercises.get(other))!.deleted_at).not.toBeNull();
      await db.outbox.clear();

      await applyWatchEvents([late]);

      expect((await db.workout_exercises.get(other))!.deleted_at).toBeNull();
      expect(await db.sets.get(otherSet)).toMatchObject({ completed: true, weight_kg: 60, reps: 10, deleted_at: null });
      const queued = (await db.outbox.toArray()).map((entry) => `${entry.table_name}:${entry.row_id}`);
      expect(queued.sort()).toEqual([`sets:${otherSet}`, `workout_exercises:${other}`].sort());
    });

    it('goes back from inside a late Finish from the watch, which finishes nothing again', async () => {
      const { workoutId, sets } = await session();
      const carried = event({ workoutId, setId: sets[0], weight: 100, reps: 5, at: minutesAgo(4) });
      await finishWorkout(workoutId);
      const finishedAt = (await db.workouts.get(workoutId))!.finished_at;
      const finish = event({ workoutId, kind: 'finish', at: minutesAgo(1), sets: [carried] });

      const result = await applyWatchEvents([finish]);

      expect(result.acknowledge.sort()).toEqual([finish.id, carried.id].sort());
      expect(result).toMatchObject({ keep: [], finished: [], revived: [workoutId] });
      expect(await db.sets.get(sets[0]!)).toMatchObject({ completed: true, reps: 5, deleted_at: null });
      expect((await db.workouts.get(workoutId))!.finished_at).toBe(finishedAt);
    });

    it('stays out when logged after that Finish, deleted by the lifter, or already logged on the phone', async () => {
      const { workoutId, sets } = await session();
      await completeSetWith(sets[0]!, { weight_kg: 102.5, reps: 5 }, { completedAt: minutesAgo(9) });
      await removeSet(sets[2]!);
      // Deleted by the lifter some minutes before the Finish.
      await db.sets.update(sets[2]!, { deleted_at: minutesAgo(5) });
      await finishWorkout(workoutId);
      const finishedAt = (await db.workouts.get(workoutId))!.finished_at!;
      const after = new Date(Date.parse(finishedAt) + 1000).toISOString();
      await db.outbox.clear();

      const result = await applyWatchEvents([
        event({ workoutId, setId: sets[1], weight: 100, reps: 5, at: after }),
        event({ workoutId, setId: sets[2], weight: 100, reps: 5, at: minutesAgo(4) }),
        event({ workoutId, setId: sets[0], weight: 100, reps: 5, at: minutesAgo(3) }),
      ]);

      expect(result).toMatchObject({ keep: [], revived: [] });
      expect(result.acknowledge).toHaveLength(3);
      expect((await db.sets.get(sets[1]!))!.deleted_at).toBe(finishedAt);
      expect((await db.sets.get(sets[2]!))!.deleted_at).not.toBeNull();
      expect((await db.sets.get(sets[0]!))!.weight_kg).toBe(102.5);
      expect(await db.outbox.count()).toBe(0);
    });

    /**
     * An inbox event starts a drain whenever it lands, so Finish on the phone
     * can be pressed while one is applying a late set. The drain read the
     * workout as open, Finish tidied the set, and the drain then ticked it:
     * ticked and deleted, acknowledged, and beyond `reviveTidiedSet`, which
     * leaves a ticked set alone. Wherever among the drain's reads the Finish
     * lands, the set ends up in the finished workout and in the backup.
     */
    it('ends up in the workout wherever a Finish on the phone lands while it is applied', async () => {
      let landings = 0;
      for (let read = 0; read < 30; read += 1) {
        const { workoutId, sets } = await session();
        await completeSetWith(sets[0]!, { weight_kg: 100, reps: 5 }, { completedAt: minutesAgo(6) });
        const late = event({ workoutId, setId: sets[1], weight: 100, reps: 4, at: minutesAgo(3) });
        const finish = finishOnRead(read, workoutId);

        const first = await applyWatchEvents([late]);
        if (!(await finish.landed())) break;
        landings += 1;
        // Held, it goes in on the next drain; never acknowledged and lost.
        const second = first.keep.includes(late.id) ? await applyWatchEvents([late]) : null;

        const where = `Finish pressed at read ${read}`;
        expect([...first.acknowledge, ...(second?.acknowledge ?? [])], where).toContain(late.id);
        expect((await db.workouts.get(workoutId))!.finished_at, where).not.toBeNull();
        expect(await db.sets.get(sets[1]!), where).toMatchObject({ completed: true, reps: 4, deleted_at: null });
        const queued = (await db.outbox.toArray()).filter((entry) => entry.row_id === sets[1]);
        expect(queued.at(-1), where).toMatchObject({ op: 'put', payload: { completed: true } });
      }
      // The drain reads the workout, the set and its exercise at the least.
      expect(landings).toBeGreaterThanOrEqual(3);
    });

    it('stays out of a workout thrown away', async () => {
      const { workoutId, sets } = await session();
      await discardWorkout(workoutId);
      expect(await applyWatchEvent(event({ workoutId, setId: sets[0], weight: 100, reps: 5, at: minutesAgo(1) }))).toBe('skipped');
      expect((await db.sets.get(sets[0]!))!.completed).toBe(false);
    });
  });

  it('stays off a set unticked on the phone and done again, which has an answer of its own', async () => {
    const { workoutId, sets } = await session();
    await applyWatchEvent(event({ workoutId, setId: sets[2], weight: 100, reps: 8, at: minutesAgo(10) }));
    await completeSet(sets[2]!, false);
    // Answered on the wrist for that first go, while the phone had it unticked: it waits.
    const first = rating({ workoutId, setId: sets[2], rir: 4, at: minutesAgo(9) });
    expect((await applyWatchEvents([first])).keep).toEqual([first.id]);

    // Done again on the wrist, and answered again; the first answer is still in the inbox.
    const again = event({ workoutId, setId: sets[2], weight: 100, reps: 5, at: minutesAgo(5) });
    const second = rating({ workoutId, setId: sets[2], rir: 0, at: minutesAgo(4) });
    // In order of when they happened, the first answer comes before the
    // second log, so it waits once more; the next drain lets it go.
    const result = await applyWatchEvents([first, again, second]);
    expect(result.keep).toEqual([first.id]);
    expect(result.acknowledge.sort()).toEqual([again.id, second.id].sort());
    expect(await db.sets.get(sets[2]!)).toMatchObject({ completed: true, reps: 5, rir: 0 });

    expect(await applyWatchEvents([first])).toMatchObject({ acknowledge: [first.id], keep: [] });
    expect((await db.sets.get(sets[2]!))!.rir).toBe(0);
  });

  it('waits an hour at most for a log that is not coming: the set was unticked on the phone', async () => {
    const { workoutId, sets } = await session();
    await applyWatchEvent(event({ workoutId, setId: sets[0], weight: 100, reps: 8, at: minutesAgo(80) }));
    await completeSet(sets[0]!, false);
    const recent = rating({ workoutId, setId: sets[0], rir: 2, at: minutesAgo(30) });
    const old = rating({ workoutId, setId: sets[0], rir: 2, at: minutesAgo(70) });

    expect(await applyWatchEvents([recent, old])).toMatchObject({ acknowledge: [old.id], keep: [recent.id] });
    expect((await db.sets.get(sets[0]!))!.rir).toBeNull();
  });

  it('waits for a workout the phone does not have yet', async () => {
    expect(await applyWatchEvent(event({ workoutId: crypto.randomUUID(), setId: crypto.randomUUID(), weight: 100, reps: 5 }))).toBe('deferred');
  });

  it('is skipped, not retried, when its numbers cannot be logged', async () => {
    const { workoutId, sets } = await session();
    const result = await applyWatchEvents([event({ workoutId, setId: sets[0], weight: -5, reps: 5 })]);
    expect(result.keep).toEqual([]);
    expect((await db.sets.get(sets[0]!))!.completed).toBe(false);
  });
});

/** How many reps were left, answered on the wrist after a lift's last set. */
const rating = (overrides: Partial<WatchEvent>): WatchEvent => event({ kind: 'rateSet', ...overrides });

/** The ratings the backup was told about, set by set. */
async function ratingsQueued(): Promise<Array<{ setId: string; rir: unknown }>> {
  return (await db.outbox.toArray()).flatMap((entry) =>
    entry.table_name === 'sets' && entry.payload && typeof entry.payload === 'object' && 'rir' in entry.payload
      ? [{ setId: entry.row_id, rir: (entry.payload as { rir: unknown }).rir }]
      : [],
  );
}

describe('a rating from the wrist', () => {
  it('lands on a set done in an open workout, logged on the wrist or the phone, and is queued for backup', async () => {
    const { workoutId, sets } = await session();
    await applyWatchEvent(event({ workoutId, setId: sets[0], weight: 100, reps: 8, at: minutesAgo(6) }));
    await completeSetWith(sets[1]!, { weight_kg: 100, reps: 8 }, { completedAt: minutesAgo(3) });
    await db.outbox.clear();
    const drained = Date.now();

    const result = await applyWatchEvents([
      rating({ workoutId, setId: sets[0], rir: 3, at: minutesAgo(5) }),
      rating({ workoutId, setId: sets[1], rir: 0, at: minutesAgo(2) }),
    ]);

    expect(result).toMatchObject({ keep: [], finished: [], revived: [] });
    expect(result.acknowledge).toHaveLength(2);
    expect(await db.sets.get(sets[0]!)).toMatchObject({ rir: 3, completed: true, weight_kg: 100, reps: 8 });
    expect(await db.sets.get(sets[1]!)).toMatchObject({ rir: 0, completed: true });
    // Changed now, so it syncs forward; the time it was done is the wrist's still.
    expect(Date.parse((await db.sets.get(sets[1]!))!.updated_at)).toBeGreaterThanOrEqual(drained);
    expect((await db.sets.get(sets[0]!))!.completed_at).not.toBe(null);
    expect(await ratingsQueued()).toEqual([
      { setId: sets[0], rir: 3 },
      { setId: sets[1], rir: 0 },
    ]);
  });

  it('is replaced by a later answer, in the order they were given whatever order they arrive in', async () => {
    const { workoutId, sets } = await session();
    await completeSetWith(sets[2]!, { weight_kg: 100, reps: 8 }, { completedAt: minutesAgo(9) });
    await applyWatchEvents([rating({ workoutId, setId: sets[2], rir: 4, at: minutesAgo(8) })]);
    expect((await db.sets.get(sets[2]!))!.rir).toBe(4);

    await applyWatchEvents([
      rating({ workoutId, setId: sets[2], rir: 1, at: minutesAgo(6) }),
      rating({ workoutId, setId: sets[2], rir: 2, at: minutesAgo(7) }),
    ]);
    expect((await db.sets.get(sets[2]!))!.rir).toBe(1);
  });

  it('waits for the log of its set, and lands once the log has', async () => {
    const { workoutId, sets } = await session();
    const answer = rating({ workoutId, setId: sets[0], rir: 2, at: minutesAgo(4) });

    expect(await applyWatchEvents([answer])).toEqual({ acknowledge: [], keep: [answer.id], finished: [], revived: [] });
    expect((await db.sets.get(sets[0]!))!.rir).toBeNull();

    // The log comes in, and the rating still waiting in the inbox goes with it.
    const log = event({ workoutId, setId: sets[0], weight: 100, reps: 8, at: minutesAgo(5) });
    const result = await applyWatchEvents([answer, log]);
    expect(result.acknowledge.sort()).toEqual([answer.id, log.id].sort());
    expect(result.keep).toEqual([]);
    expect(await db.sets.get(sets[0]!)).toMatchObject({ completed: true, reps: 8, rir: 2 });
  });

  it('waits for a workout the phone does not have yet', async () => {
    expect(await applyWatchEvent(rating({ workoutId: crypto.randomUUID(), setId: crypto.randomUUID(), rir: 2 }))).toBe('deferred');
  });

  it('is skipped, not retried, when it cannot be read', async () => {
    const { workoutId, sets } = await session();
    await completeSetWith(sets[0]!, { weight_kg: 100, reps: 8 });
    await db.outbox.clear();

    for (const bad of [
      { setId: null, rir: 2 },
      { setId: sets[0], rir: 5 },
      { setId: sets[0], rir: -1 },
      { setId: sets[0], rir: 2.5 },
      { setId: sets[0], rir: null },
      { setId: sets[0], rir: '3' as unknown as number },
      { setId: sets[0], rir: Number.NaN },
    ]) {
      expect(await applyWatchEvent(rating({ workoutId, ...bad })), JSON.stringify(bad)).toBe('skipped');
    }
    expect(await applyWatchEvent(rating({ workoutId, setId: sets[0], rir: 2, at: 'teatime' }))).toBe('skipped');
    const result = await applyWatchEvents([rating({ workoutId, setId: sets[0], rir: 7 })]);
    expect(result.keep).toEqual([]);
    expect(result.acknowledge).toHaveLength(1);
    expect((await db.sets.get(sets[0]!))!.rir).toBeNull();
    expect(await db.outbox.count()).toBe(0);
  });

  it('is skipped for a set the phone deleted, with its exercise or alone, or a set of another workout', async () => {
    const { workoutId, we, sets } = await session();
    await completeSetWith(sets[0]!, { weight_kg: 100, reps: 8 });
    await completeSetWith(sets[1]!, { weight_kg: 100, reps: 8 });
    await removeSet(sets[1]!);
    const other = await session();
    await completeSetWith(other.sets[0]!, { weight_kg: 100, reps: 8 });
    await db.outbox.clear();

    expect(await applyWatchEvent(rating({ workoutId, setId: sets[1], rir: 2 }))).toBe('skipped');
    expect(await applyWatchEvent(rating({ workoutId, setId: other.sets[0], rir: 2 }))).toBe('skipped');
    expect(await applyWatchEvent(rating({ workoutId, setId: crypto.randomUUID(), rir: 2 }))).toBe('skipped');
    await removeExerciseFromWorkout(we);
    await db.outbox.clear();
    expect(await applyWatchEvent(rating({ workoutId, setId: sets[0], rir: 2 }))).toBe('skipped');

    expect((await db.sets.get(sets[0]!))!.rir).toBeNull();
    expect((await db.sets.get(other.sets[0]!))!.rir).toBeNull();
    expect(await db.outbox.count()).toBe(0);
  });

  it('stays out of a workout thrown away', async () => {
    const { workoutId, sets } = await session();
    await completeSetWith(sets[0]!, { weight_kg: 100, reps: 8 });
    await discardWorkout(workoutId);
    expect(await applyWatchEvent(rating({ workoutId, setId: sets[0], rir: 2, at: minutesAgo(1) }))).toBe('skipped');
    expect((await db.sets.get(sets[0]!))!.rir).toBeNull();
  });

  /**
   * Answered on the wrist during the rest after a lift's last set, and Finish
   * pressed on the phone before the answer was delivered. It belongs to the
   * session as performed, so it lands: the one narrow write a finished
   * workout takes beside a tidied set put back.
   */
  describe('arriving after Finish on the phone', () => {
    it('lands when it was given before that Finish, queued, and has the snapshot written again', async () => {
      const { workoutId, sets } = await session();
      await completeSetWith(sets[0]!, { weight_kg: 100, reps: 8 }, { completedAt: minutesAgo(8) });
      await completeSetWith(sets[1]!, { weight_kg: 100, reps: 8 }, { completedAt: minutesAgo(5) });
      const late = rating({ workoutId, setId: sets[1], rir: 3, at: minutesAgo(4) });
      await finishWorkout(workoutId);
      const before = await rowsOf(workoutId);
      await db.outbox.clear();

      expect(await applyWatchEvents([late])).toEqual({ acknowledge: [late.id], keep: [], finished: [], revived: [workoutId] });

      expect(await db.sets.get(sets[1]!)).toMatchObject({ rir: 3, completed: true, weight_kg: 100, reps: 8, deleted_at: null });
      expect(await ratingsQueued()).toEqual([{ setId: sets[1], rir: 3 }]);
      expect(await db.outbox.count()).toBe(1);
      // Nothing else about the finished workout moves.
      const after = await rowsOf(workoutId);
      expect(after.workout).toEqual(before.workout);
      expect(after.exercises).toEqual(before.exercises);
      expect(after.sets.filter((set) => set.id !== sets[1])).toEqual(before.sets.filter((set) => set.id !== sets[1]));
      const { rir: _rir, updated_at: _updated, ...rest } = after.sets.find((set) => set.id === sets[1])!;
      const { rir: _was, updated_at: _then, ...was } = before.sets.find((set) => set.id === sets[1])!;
      expect(rest).toEqual(was);
    });

    it('stays out when given after that Finish, or on a set the lifter deleted', async () => {
      const { workoutId, sets } = await session();
      await completeSetWith(sets[0]!, { weight_kg: 100, reps: 8 }, { completedAt: minutesAgo(9) });
      await completeSetWith(sets[2]!, { weight_kg: 100, reps: 8 }, { completedAt: minutesAgo(7) });
      await removeSet(sets[2]!);
      await finishWorkout(workoutId);
      const finishedAt = (await db.workouts.get(workoutId))!.finished_at!;
      const after = new Date(Date.parse(finishedAt) + 1000).toISOString();
      await db.outbox.clear();

      const result = await applyWatchEvents([
        rating({ workoutId, setId: sets[0], rir: 2, at: after }),
        // Tidied away by that Finish, but answered after it.
        rating({ workoutId, setId: sets[1], rir: 2, at: after }),
        rating({ workoutId, setId: sets[2], rir: 2, at: minutesAgo(6) }),
      ]);

      expect(result).toMatchObject({ keep: [], revived: [] });
      expect(result.acknowledge).toHaveLength(3);
      for (const id of sets) expect((await db.sets.get(id))!.rir).toBeNull();
      expect(await db.outbox.count()).toBe(0);
    });

    it('waits for its set, tidied away by that Finish, to be put back by its late log first', async () => {
      const { workoutId, sets } = await session();
      await completeSetWith(sets[0]!, { weight_kg: 100, reps: 8 }, { completedAt: minutesAgo(9) });
      const log = event({ workoutId, setId: sets[1], weight: 100, reps: 7, at: minutesAgo(5) });
      const answer = rating({ workoutId, setId: sets[1], rir: 0, at: minutesAgo(4) });
      await finishWorkout(workoutId);

      expect(await applyWatchEvents([answer])).toEqual({ acknowledge: [], keep: [answer.id], finished: [], revived: [] });
      expect((await db.sets.get(sets[1]!))!.rir).toBeNull();

      const result = await applyWatchEvents([answer, log]);
      expect(result.acknowledge.sort()).toEqual([answer.id, log.id].sort());
      expect(result).toMatchObject({ keep: [], revived: [workoutId] });
      expect(await db.sets.get(sets[1]!)).toMatchObject({ completed: true, reps: 7, rir: 0, deleted_at: null });
    });

    /**
     * Finish pressed on the phone while a drain applies the answer. However
     * it interleaves, the answer was given before that Finish, so it is on
     * its set at the end and in the backup, never acknowledged and lost.
     */
    it('ends up on its set wherever a Finish on the phone lands while it is applied', async () => {
      let landings = 0;
      for (let read = 0; read < 10; read += 1) {
        const { workoutId, sets } = await session();
        await completeSetWith(sets[0]!, { weight_kg: 100, reps: 8 }, { completedAt: minutesAgo(6) });
        const answer = rating({ workoutId, setId: sets[0], rir: 1, at: minutesAgo(5) });
        const finish = finishOnRead(read, workoutId);

        const first = await applyWatchEvents([answer]);
        if (!(await finish.landed())) break;
        landings += 1;
        const second = first.keep.includes(answer.id) ? await applyWatchEvents([answer]) : null;

        const where = `Finish pressed at read ${read}`;
        expect([...first.acknowledge, ...(second?.acknowledge ?? [])], where).toContain(answer.id);
        expect((await db.workouts.get(workoutId))!.finished_at, where).not.toBeNull();
        expect((await db.sets.get(sets[0]!))!.rir, where).toBe(1);
        expect((await ratingsQueued()).filter((entry) => entry.setId === sets[0]).at(-1), where).toEqual({ setId: sets[0], rir: 1 });
      }
      // The rating reads the workout, the set and its exercise.
      expect(landings).toBeGreaterThanOrEqual(3);
    });
  });
});

describe('a batch from the watch', () => {
  it('applies every set before Finish, so Finish never tidies a wrist set away', async () => {
    const { workoutId, sets } = await session();
    const finish = event({ workoutId, kind: 'finish', at: '2026-10-14T18:40:00.000Z' });
    const logged = event({ workoutId, setId: sets[0], weight: 100, reps: 5, at: '2026-10-14T18:45:00.000Z' });
    const result = await applyWatchEvents([finish, logged]);

    expect(result.acknowledge.sort()).toEqual([finish.id, logged.id].sort());
    expect(result.keep).toEqual([]);
    expect(result.finished).toEqual([workoutId]);
    const workout = (await db.workouts.get(workoutId))!;
    expect(workout.finished_at).not.toBeNull();
    // Finish soft-deletes unticked sets; the wrist's set survived it.
    expect((await db.sets.get(sets[0]!))).toMatchObject({ completed: true, deleted_at: null });
    expect((await db.sets.get(sets[1]!))!.deleted_at).not.toBeNull();
  });

  it('saves the sets a Finish carries before it tidies, and lets the watch forget them', async () => {
    const { workoutId, sets } = await session();
    const carried = [
      event({ workoutId, setId: sets[0], weight: 100, reps: 5, at: minutesAgo(6) }),
      event({ workoutId, setId: sets[1], weight: 100, reps: 4, at: minutesAgo(3) }),
    ];
    const finish = event({ workoutId, kind: 'finish', at: minutesAgo(1), sets: carried });

    const result = await applyWatchEvents([finish]);

    expect(result.finished).toEqual([workoutId]);
    expect(result.acknowledge.sort()).toEqual([finish.id, ...carried.map((set) => set.id)].sort());
    expect(await db.sets.get(sets[0]!)).toMatchObject({ completed: true, reps: 5, completed_at: carried[0]!.at, deleted_at: null });
    expect(await db.sets.get(sets[1]!)).toMatchObject({ completed: true, reps: 4, deleted_at: null });
    expect((await db.sets.get(sets[2]!))!.deleted_at).not.toBeNull();
  });

  it('applies a set once when it arrives on its own and inside the Finish', async () => {
    const { workoutId, sets } = await session();
    const logged = event({ workoutId, setId: sets[0], weight: 100, reps: 5, at: minutesAgo(4) });
    const finish = event({ workoutId, kind: 'finish', at: minutesAgo(1), sets: [logged] });
    await db.outbox.clear();

    const result = await applyWatchEvents([finish, logged]);

    expect(result.acknowledge.sort()).toEqual([finish.id, logged.id].sort());
    const queued = (await db.outbox.toArray()).filter((entry) => entry.row_id === sets[0] && entry.table_name === 'sets');
    expect(queued).toHaveLength(1);
  });

  it('skips a rest without writing anything, and acknowledges it', async () => {
    const { workoutId } = await session();
    await db.outbox.clear();
    const skip = event({ workoutId, kind: 'skipRest' });
    expect(await applyWatchEvents([skip])).toEqual({ acknowledge: [skip.id], keep: [], finished: [], revived: [] });
    expect(await db.outbox.count()).toBe(0);
  });

  it('throws a workout away on Discard from the wrist', async () => {
    const { workoutId } = await session();
    const discard = event({ workoutId, kind: 'discard' });
    expect(await applyWatchEvents([discard])).toEqual({ acknowledge: [discard.id], keep: [], finished: [], revived: [] });
    expect((await db.workouts.get(workoutId))!.deleted_at).not.toBeNull();
  });

  it('never throws away sets the phone logged, whatever the wrist says', async () => {
    const { workoutId, sets } = await session();
    await completeSetWith(sets[0]!, { weight_kg: 100, reps: 5 });
    const result = await applyWatchEvents([event({ workoutId, kind: 'discard' })]);
    expect(result.keep).toEqual([]);
    expect((await db.workouts.get(workoutId))!.deleted_at).toBeNull();
  });

  it('drops an event still waiting after seven days', async () => {
    const stale = event({ workoutId: crypto.randomUUID(), setId: crypto.randomUUID(), weight: 100, reps: 5, at: '2026-10-01T10:00:00.000Z' });
    const fresh = event({ ...stale, id: crypto.randomUUID(), at: '2026-10-07T10:00:00.000Z' });
    const now = new Date(Date.parse('2026-10-01T10:00:00.000Z') + WATCH_EVENT_TTL_MS + 60_000);
    expect(await applyWatchEvents([stale, fresh], now)).toEqual({ acknowledge: [stale.id], keep: [fresh.id], finished: [], revived: [] });
  });

  it('acknowledges an event it cannot read, rather than keeping it for ever', async () => {
    const garbled = event({ workoutId: crypto.randomUUID(), at: 'yesterday-ish' });
    expect(await applyWatchEvents([garbled])).toEqual({ acknowledge: [garbled.id], keep: [], finished: [], revived: [] });
  });

  it('lands the rating a Finish carries after the log it rates, before the workout is finished', async () => {
    const { workoutId, sets } = await session();
    await db.outbox.clear();
    const carried = [
      event({ workoutId, setId: sets[0], weight: 100, reps: 8, at: minutesAgo(8) }),
      event({ workoutId, setId: sets[1], weight: 100, reps: 8, at: minutesAgo(5) }),
      rating({ workoutId, setId: sets[1], rir: 0, at: minutesAgo(4) }),
    ];
    const finish = event({ workoutId, kind: 'finish', at: minutesAgo(1), sets: carried });

    const result = await applyWatchEvents([finish]);

    expect(result.finished).toEqual([workoutId]);
    expect(result.revived).toEqual([]);
    expect(result.acknowledge.sort()).toEqual([finish.id, ...carried.map((entry) => entry.id)].sort());
    expect(await db.sets.get(sets[1]!)).toMatchObject({ completed: true, rir: 0, deleted_at: null });
    expect((await db.workouts.get(workoutId))!.finished_at).not.toBeNull();
    expect(await ratingsQueued()).toEqual([{ setId: sets[1], rir: 0 }]);
  });

  it('lands a rating once when it arrives on its own and inside the Finish', async () => {
    const { workoutId, sets } = await session();
    const log = event({ workoutId, setId: sets[0], weight: 100, reps: 8, at: minutesAgo(5) });
    const answer = rating({ workoutId, setId: sets[0], rir: 3, at: minutesAgo(4) });
    const finish = event({ workoutId, kind: 'finish', at: minutesAgo(1), sets: [log, answer] });
    await db.outbox.clear();

    const result = await applyWatchEvents([finish, answer, log]);

    expect(result.acknowledge.sort()).toEqual([finish.id, log.id, answer.id].sort());
    expect(await ratingsQueued()).toEqual([{ setId: sets[0], rir: 3 }]);
    expect((await db.sets.get(sets[0]!))!.rir).toBe(3);
  });

  it('lands a rating that waited on its own from inside the Finish, and lets the watch forget it', async () => {
    const { workoutId, sets } = await session();
    await db.outbox.clear();
    const log = event({ workoutId, setId: sets[0], weight: 100, reps: 8, at: minutesAgo(5) });
    const answer = rating({ workoutId, setId: sets[0], rir: 1, at: minutesAgo(4) });
    const finish = event({ workoutId, kind: 'finish', at: minutesAgo(1), sets: [log, answer] });

    // The log only in the Finish: on its own, the rating has no set done to land on yet.
    const result = await applyWatchEvents([answer, finish]);

    expect(result.keep).toEqual([]);
    expect(result.acknowledge.sort()).toEqual([finish.id, log.id, answer.id].sort());
    expect(await db.sets.get(sets[0]!)).toMatchObject({ completed: true, rir: 1, deleted_at: null });
    expect(await ratingsQueued()).toEqual([{ setId: sets[0], rir: 1 }]);
  });

  /** What a build 11 phone does with a rating, and this one with whatever a later watch sends. */
  it('acknowledges a kind it does not know, and carries on with the batch', async () => {
    const { workoutId, sets } = await session();
    const unknown = event({ workoutId, kind: 'pourProtein' as unknown as WatchEvent['kind'], setId: sets[0] });
    const log = event({ workoutId, setId: sets[0], weight: 100, reps: 8, at: minutesAgo(2) });
    const carriedUnknown = event({ workoutId, kind: 'pourProtein' as unknown as WatchEvent['kind'], at: minutesAgo(1) });
    const finish = event({ workoutId, kind: 'finish', at: new Date().toISOString(), sets: [carriedUnknown] });

    expect(await applyWatchEvent(unknown)).toBe('skipped');
    const result = await applyWatchEvents([unknown, log, finish]);

    expect(result.acknowledge.sort()).toEqual([unknown.id, log.id, finish.id, carriedUnknown.id].sort());
    expect(result).toMatchObject({ keep: [], finished: [workoutId] });
    expect(await db.sets.get(sets[0]!)).toMatchObject({ completed: true, reps: 8 });
  });
});

/**
 * The whole way round: three sets logged on the wrist at the top of the range,
 * the last one rated on its rest, finished on the wrist, and the next session's
 * suggestion. What the watch asks is read by the engine exactly as a tap on
 * the phone's set sheet would be.
 */
describe('what the engine makes of a rating from the wrist', () => {
  async function nextAfter(rir: number | null) {
    const routineId = await createRoutine('Squat day');
    await addExerciseToRoutine(routineId, exerciseIds[0]!, { target_sets: 3, rep_range_low: 5, rep_range_high: 8 });
    const workoutId = await startWorkoutFromRoutine(routineId);
    await db.workouts.update(workoutId, { started_at: minutesAgo(40) });
    const { sets } = await rowsOf(workoutId);
    expect(sets).toHaveLength(3);

    const logged = sets.map((set, index) => event({ workoutId, setId: set.id, weight: 100, reps: 8, at: minutesAgo(30 - index * 5) }));
    const rated = rir === null ? [] : [rating({ workoutId, setId: sets.at(-1)!.id, rir, at: minutesAgo(19) })];
    const result = await applyWatchEvents([...logged, ...rated, event({ workoutId, kind: 'finish', at: minutesAgo(15) })]);
    expect(result.keep).toEqual([]);
    expect(result.finished).toEqual([workoutId]);

    const next = await startWorkoutFromRoutine(routineId);
    return (await setSuggestion(next, exerciseIds[0]!))!;
  }

  it('makes a 3 on the last set, with every set at the top of the range, a double jump', async () => {
    const unrated = await nextAfter(null);
    await Promise.all(db.tables.map((table) => table.clear()));
    await seedIfEmpty();
    const rated = await nextAfter(3);

    expect(unrated).toMatchObject({ kind: 'add_weight' });
    expect(unrated.weight_kg).toBeGreaterThan(100);
    expect(unrated.reason).not.toMatch(/double jump/i);
    expect(rated.kind).toBe('add_weight');
    expect(rated.weight_kg).toBeGreaterThan(unrated.weight_kg);
    expect(rated.reason).toMatch(/3 left in the tank, so this is a double jump/i);
  });

  it('holds the weight on a 0', async () => {
    const rated = await nextAfter(0);
    expect(rated).toMatchObject({ kind: 'repeat', weight_kg: 100, reps: 8 });
    expect(rated.reason).toMatch(/went to failure/i);
  });
});

describe('a session laid out for the watch', () => {
  it('writes nothing: no rows, no outbox, not even the block week', async () => {
    const { plan, routineId } = await blockToday();
    // A stale week counter, which a tap start would refresh.
    await db.plans.update(plan.id, { current_week: 3 });
    const before = await counts();

    const layout = (await planRoutineStart(routineId))!;

    expect(await counts()).toEqual(before);
    expect((await db.plans.get(plan.id))!.current_week).toBe(3);
    expect(layout.slot).toEqual({ planId: plan.id, week: 1, sessionIndex: 0 });
    expect(await db.workouts.get(layout.workoutId)).toBeUndefined();
    // Every start is a new session: fresh IDs each time.
    expect((await planRoutineStart(routineId))!.workoutId).not.toBe(layout.workoutId);
  });

  it('is nothing for a routine that does not exist', async () => {
    expect(await planRoutineStart(crypto.randomUUID())).toBeNull();
  });

  it('starts on the wrist into the same rows a tap would write, apart from IDs and times', async () => {
    const { routineId } = await blockToday();
    const tapped = await startWorkoutFromRoutine(routineId);
    const byTap = await shapeOf(tapped);
    await discardWorkout(tapped);

    const ready = await readyNow();
    const result = await applyWatchEvents([startOf(ready)]);

    expect(result.keep).toEqual([]);
    expect(await shapeOf(ready.snapshot.workoutId)).toEqual(byTap);
  });

  it('shows the watch exactly the session the replayed workout becomes', async () => {
    // The deload week, and history on the first lift, so the week's lighter
    // load has to reach the ready session's suggestion for the two to match.
    const { routineId } = await blockToday({ weeks: 1 });
    const firstLift = (await db.routine_exercises.where({ routine_id: routineId }).toArray()).sort((a, b) => a.position - b.position)[0]!.exercise_id;
    const earlier = await startFreestyleWorkout();
    const we = await addExerciseToWorkout(earlier, firstLift);
    for (let index = 0; index < 3; index += 1) await completeSetWith(await addSet(we), { weight_kg: 100, reps: 10 });
    await finishWorkout(earlier);

    const ready = await readyNow();
    await applyWatchEvents([startOf(ready)]);
    const live = (await context()).live!;

    const without = (snapshot: typeof live) => ({ ...snapshot, sentAt: '', startedAt: '' });
    // Started with nothing picked: the offer's own day, its rough day left behind.
    expect(without(live)).toEqual(without(snapshotForReadiness(ready.snapshot, null)));
    expect(live.workoutId).toBe(ready.snapshot.workoutId);

    // And the deload really did reach it: off the block, the same lift would ask for more.
    const replayed = (await db.workouts.get(ready.snapshot.workoutId))!;
    const inBlock = (await setSuggestion(replayed.id, firstLift))!;
    const offBlock = (await suggestionFor({ ...replayed, plan_id: null, plan_week: null }, firstLift))!;
    expect(inBlock.weight_kg).toBeLessThan(offBlock.weight_kg);
    expect(ready.snapshot.sets[0]).toMatchObject({ weight: inBlock.weight_kg, source: 'suggestion' });
  });

  describe('with readiness picked on the wrist before Start', () => {
    /** Today's session, with history on its first lift so a rough day has a suggestion to make lighter. */
    async function readyWithHistory(): Promise<{ ready: WatchReady; firstLift: string }> {
      const { routineId } = await blockToday();
      const firstLift = (await db.routine_exercises.where({ routine_id: routineId }).toArray()).sort((a, b) => a.position - b.position)[0]!.exercise_id;
      const earlier = await startFreestyleWorkout();
      const we = await addExerciseToWorkout(earlier, firstLift);
      for (let index = 0; index < 3; index += 1) await completeSetWith(await addSet(we), { weight_kg: 100, reps: 10 });
      await finishWorkout(earlier);
      return { ready: await readyNow(), firstLift };
    }

    const without = (snapshot: WatchSnapshot) => ({
      ...snapshot,
      sentAt: '',
      startedAt: '',
      lifts: Object.fromEntries(Object.entries(snapshot.lifts).map(([id, { ladder: _ladder, ...lift }]) => [id, lift])),
    });

    it('offers a rough day: each suggested load 10% lighter, said so in the plan', async () => {
      const { ready, firstLift } = await readyWithHistory();
      const first = ready.snapshot.sets.find((set) => set.exerciseId === firstLift)!;
      expect(first.rough!.weight!).toBeLessThan(first.weight!);
      expect(first.rough!.weight!).toBeGreaterThanOrEqual(first.weight! * 0.9 - 2.5);
      expect(first.rough!.reps).toBe(first.reps);
      expect(ready.snapshot.lifts[firstLift]!.roughPlan!.reason).toMatch(/low readiness/);
      expect(ready.snapshot.lifts[firstLift]!.plan!.reason).not.toMatch(/low readiness/);
    });

    it('writes Rough, and the phone then shows exactly the rough day the watch started on', async () => {
      const { ready, firstLift } = await readyWithHistory();
      expect(await applyWatchEvent({ ...startOf(ready), readiness: 'low' })).toBe('applied');
      expect((await db.workouts.get(ready.snapshot.workoutId))!.readiness).toBe('low');

      const live = (await context()).live!;
      const started = snapshotForReadiness(ready.snapshot, 'low');
      expect(without(live)).toEqual(without(started));
      // The Crown's ladder is the plain day's, which holds every rung of the rough day's.
      for (const [id, lift] of Object.entries(live.lifts)) {
        expect(started.lifts[id]!.ladder.slice(0, lift.ladder.length), id).toEqual(lift.ladder);
      }
      expect(live.sets.find((set) => set.exerciseId === firstLift)!.weight).toBe(
        ready.snapshot.sets.find((set) => set.exerciseId === firstLift)!.rough!.weight,
      );
    });

    it('writes OK and Good as answered, and neither changes a number', async () => {
      for (const readiness of ['normal', 'high'] as const) {
        await Promise.all(db.tables.map((table) => table.clear()));
        await seedIfEmpty();
        const { ready } = await readyWithHistory();
        await applyWatchEvent({ ...startOf(ready), readiness });
        expect((await db.workouts.get(ready.snapshot.workoutId))!.readiness, readiness).toBe(readiness);
        expect(without((await context()).live!), readiness).toEqual(without(snapshotForReadiness(ready.snapshot, null)));
      }
    });

    it('reads anything else as no answer, and still starts', async () => {
      const { ready } = await readyWithHistory();
      const odd = { ...startOf(ready), readiness: 'shattered' } as unknown as WatchEvent;
      expect(await applyWatchEvent(odd)).toBe('applied');
      expect((await db.workouts.get(ready.snapshot.workoutId))!.readiness).toBeNull();
    });
  });

  it('writes the layout as it is: its IDs, the time Start was pressed, the slot it was offered, all queued', async () => {
    const { plan } = await blockToday();
    const ready = await readyNow();
    const layout = layoutOf(ready);
    await db.outbox.clear();
    const pressed = minutesAgo(25);

    expect(await applyWatchEvent(startOf(ready, pressed))).toBe('applied');

    const { workout, exercises, sets } = await rowsOf(layout.workoutId);
    expect(workout).toMatchObject({
      routine_id: ready.routineId,
      plan_id: plan.id,
      plan_week: 1,
      plan_session_index: 0,
      started_at: pressed,
      finished_at: null,
      readiness: null,
    });
    expect(exercises.map((we) => we.id)).toEqual(layout.exercises.map((entry) => entry.id));
    expect(sets.map((set) => set.id)).toEqual(layout.exercises.flatMap((entry) => entry.sets.map((set) => set.id)));

    const queued = new Set((await db.outbox.toArray()).map((entry) => entry.row_id));
    for (const id of [workout.id, ...exercises.map((we) => we.id), ...sets.map((set) => set.id)]) {
      expect(queued.has(id), id).toBe(true);
    }
    // Today's session is done once it finishes, under the block and week it was offered for.
    await finishWorkout(workout.id);
    const schedule = (await planScheduleFor(new Date()))!;
    expect(schedule.schedule.find((slot) => slot.week === 1 && slot.sessionIndex === 0)).toMatchObject({
      status: 'done',
      workoutId: workout.id,
    });
  });

  it('applies a whole session sent in reverse order', async () => {
    await blockToday();
    const ready = await readyNow();
    const layout = layoutOf(ready);
    const workoutId = layout.workoutId;
    const [first, second] = layout.exercises[0]!.sets;
    const start = startOf(ready, minutesAgo(30));
    const one = event({ workoutId, setId: first!.id, weight: 60, reps: 10, at: minutesAgo(20) });
    const two = event({ workoutId, setId: second!.id, weight: 60, reps: 9, at: minutesAgo(15) });
    const finish = event({ workoutId, kind: 'finish', at: minutesAgo(1) });

    const result = await applyWatchEvents([finish, two, one, start]);

    expect(result.acknowledge.sort()).toEqual([start.id, one.id, two.id, finish.id].sort());
    expect(result.keep).toEqual([]);
    expect(result.finished).toEqual([workoutId]);
    expect(await db.sets.get(first!.id)).toMatchObject({ completed: true, reps: 10, deleted_at: null });
    expect(await db.sets.get(second!.id)).toMatchObject({ completed: true, reps: 9, deleted_at: null });
    expect((await db.workouts.get(workoutId))!.finished_at).not.toBeNull();
  });

  /**
   * The phone stays locked while the watch runs the session, so its drain
   * comes long after the Finish. Stamped at the drain, a 55-minute session
   * read as two hours and ten, and one drained next morning fell on the next day.
   */
  it('finishes when Finish was pressed on the wrist, not when the phone drained it', async () => {
    await blockToday();
    const ready = await readyNow();
    const layout = layoutOf(ready);
    const workoutId = layout.workoutId;
    const t0 = Date.now() - 130 * 60_000;
    const at = (minutes: number) => new Date(t0 + minutes * 60_000).toISOString();
    const drained = Date.now();

    const result = await applyWatchEvents([
      startOf(ready, at(0)),
      event({ workoutId, setId: layout.exercises[0]!.sets[0]!.id, weight: 60, reps: 10, at: at(50) }),
      event({ workoutId, kind: 'finish', at: at(55) }),
    ]);

    expect(result.finished).toEqual([workoutId]);
    const { workout, sets } = await rowsOf(workoutId);
    expect(workout).toMatchObject({ started_at: at(0), finished_at: at(55) });
    expect(Date.parse(workout.updated_at)).toBeGreaterThanOrEqual(drained);
    const tidied = sets.filter((set) => set.deleted_at !== null);
    expect(tidied.length).toBeGreaterThan(0);
    expect(tidied.every((set) => set.deleted_at === at(55) && Date.parse(set.updated_at) >= drained)).toBe(true);
    expect((await context()).home.closed).toContainEqual({ workoutId, how: 'finished', at: at(55) });
  });

  it('discards when Discard was pressed on the wrist', async () => {
    await blockToday();
    const ready = await readyNow();
    const workoutId = ready.snapshot.workoutId;
    const pressed = minutesAgo(40);
    await applyWatchEvents([startOf(ready, minutesAgo(45)), event({ workoutId, kind: 'discard', at: pressed })]);
    expect((await db.workouts.get(workoutId))!.deleted_at).toBe(pressed);
    expect((await context()).home.closed).toContainEqual({ workoutId, how: 'discarded', at: pressed });
  });

  it('keeps a set that arrives before its start, and applies it once the start lands', async () => {
    await blockToday();
    const ready = await readyNow();
    const layout = layoutOf(ready);
    const setId = layout.exercises[0]!.sets[0]!.id;
    const logged = event({ workoutId: layout.workoutId, setId, weight: 60, reps: 10, at: minutesAgo(5) });

    expect(await applyWatchEvents([logged])).toEqual({ acknowledge: [], keep: [logged.id], finished: [], revived: [] });

    const start = startOf(ready, minutesAgo(10));
    expect(await applyWatchEvents([logged, start])).toEqual({ acknowledge: [start.id, logged.id], keep: [], finished: [], revived: [] });
    expect(await db.sets.get(setId)).toMatchObject({ completed: true, weight_kg: 60, reps: 10 });
  });

  it('starts once, however many times the start arrives', async () => {
    await blockToday();
    const ready = await readyNow();
    const start = startOf(ready);
    expect(await applyWatchEvent(start)).toBe('applied');
    const queued = await db.outbox.count();

    expect(await applyWatchEvent({ ...start, id: crypto.randomUUID() })).toBe('skipped');
    expect(await applyWatchEvents([start])).toEqual({ acknowledge: [start.id], keep: [], finished: [], revived: [] });
    expect((await db.workouts.toArray()).filter((workout) => workout.routine_id === ready.routineId)).toHaveLength(1);
    expect(await db.outbox.count()).toBe(queued);
  });

  it('never brings back a workout the phone discarded', async () => {
    await blockToday();
    const ready = await readyNow();
    await applyWatchEvent(startOf(ready));
    await discardWorkout(ready.snapshot.workoutId);

    expect(await applyWatchEvent(startOf(ready))).toBe('skipped');
    expect((await db.workouts.get(ready.snapshot.workoutId))!.deleted_at).not.toBeNull();
    const setId = layoutOf(ready).exercises[0]!.sets[0]!.id;
    expect(await applyWatchEvent(event({ workoutId: ready.snapshot.workoutId, setId, weight: 60, reps: 8 }))).toBe('skipped');
  });

  it('writes what the watch ran even after the routine was changed on the phone', async () => {
    const { routineId } = await blockToday();
    const ready = await readyNow();
    const layout = layoutOf(ready);
    const rows = (await db.routine_exercises.where({ routine_id: routineId }).toArray()).sort((a, b) => a.position - b.position);
    const other = (await db.exercises.toArray()).find((exercise) => !rows.some((row) => row.exercise_id === exercise.id))!;
    await swapRoutineExercise(rows[0]!.id, other.id);
    await updateRoutineExercise(rows[1]!.id, { target_sets: rows[1]!.target_sets + 3 });

    await applyWatchEvent(startOf(ready));

    const { exercises, sets } = await rowsOf(layout.workoutId);
    expect(exercises.map((we) => we.exercise_id)).toEqual(layout.exercises.map((entry) => entry.exerciseId));
    expect(sets).toHaveLength(layout.exercises.reduce((total, entry) => total + entry.sets.length, 0));
  });

  it('files without a slot once that slot was trained on the phone, and never takes next week', async () => {
    const { plan, routineId } = await blockToday();
    const ready = await readyNow();
    const tapped = await startWorkoutFromRoutine(routineId);
    const { sets: tappedSets } = await rowsOf(tapped);
    await completeSetWith(tappedSets[0]!.id, { weight_kg: 60, reps: 10 });
    await finishWorkout(tapped);

    expect(await applyWatchEvent(startOf(ready))).toBe('applied');

    expect(await db.workouts.get(ready.snapshot.workoutId)).toMatchObject({
      plan_id: plan.id,
      plan_week: null,
      plan_session_index: null,
    });
  });

  it('files under no block once the block has ended', async () => {
    const { plan } = await blockToday();
    const ready = await readyNow();
    await db.plans.update(plan.id, { completed_at: new Date().toISOString() });

    await applyWatchEvent(startOf(ready));

    expect(await db.workouts.get(ready.snapshot.workoutId)).toMatchObject({ plan_id: null, plan_week: null });
  });

  it('discards an empty workout left open on the phone, so the watch takes the slot', async () => {
    const { plan, routineId } = await blockToday();
    const ready = await readyNow();
    const empty = await startWorkoutFromRoutine(routineId);
    await db.outbox.clear();

    await applyWatchEvent(startOf(ready));

    expect((await db.workouts.get(empty))!.deleted_at).not.toBeNull();
    expect((await db.outbox.toArray()).some((entry) => entry.row_id === empty && entry.op === 'delete')).toBe(true);
    expect(await db.workouts.get(ready.snapshot.workoutId)).toMatchObject({ plan_id: plan.id, plan_week: 1, plan_session_index: 0 });
  });

  /**
   * Finish on the phone drains the inbox first. When that drain gives an empty
   * phone workout's place to the watch's, the phone's Finish must not then
   * finish it as well: the watch would be told it was finished, not discarded.
   */
  it('lets no Finish on the phone finish the empty workout a start from the watch discarded', async () => {
    const { routineId } = await blockToday();
    const ready = await readyNow();
    const empty = await startWorkoutFromRoutine(routineId);

    await applyWatchEvents([startOf(ready)]);

    expect(await finishWorkout(empty)).toBe(false);
    const workout = (await db.workouts.get(empty))!;
    expect(workout.finished_at).toBeNull();
    expect(workout.deleted_at).not.toBeNull();
    expect((await context()).home.closed.find((entry) => entry.workoutId === empty)).toMatchObject({ how: 'discarded' });
  });

  /**
   * Discard on the wrist frees the ready session, and the next context offers
   * it again with fresh IDs. Applied after the second start, the discard left
   * the first workout holding the slot while that start was filed, so the
   * session actually trained became an extra and the slot stayed to do.
   */
  describe('started again on the wrist after a Discard', () => {
    /**
     * With the phone locked, the watch cannot be offered new IDs, so it mints
     * its own (ios/GymGoKit/Sources/GymGoKit/FreshIds.swift): the workout's,
     * each exercise's and each set's ID becomes a fresh lowercase v4 UUID,
     * consistently in the layout and the snapshot, and nothing else changes.
     * JSONSerialization writes the layout out again with its keys in an order
     * of its own, here every object's reversed.
     */
    function mintedAgainOnTheWatch(ready: WatchReady): WatchReady {
      const fresh = new Map<string, string>();
      const renamed = (id: string) => fresh.get(id) ?? fresh.set(id, crypto.randomUUID()).get(id)!;
      const layout = JSON.parse(ready.layout) as { workoutId: string; exercises: { id: string; sets: { id: string }[] }[] };
      layout.workoutId = renamed(layout.workoutId);
      for (const exercise of layout.exercises) {
        exercise.id = renamed(exercise.id);
        for (const set of exercise.sets) set.id = renamed(set.id);
      }
      const reordered = (value: unknown): unknown =>
        Array.isArray(value)
          ? value.map(reordered)
          : typeof value === 'object' && value !== null
            ? Object.fromEntries(Object.entries(value).reverse().map(([key, inner]) => [key, reordered(inner)]))
            : value;
      return {
        ...ready,
        layout: JSON.stringify(reordered(layout)),
        snapshot: {
          ...ready.snapshot,
          workoutId: renamed(ready.snapshot.workoutId),
          sets: ready.snapshot.sets.map((set) => ({
            ...set,
            id: renamed(set.id),
            workoutExerciseId: renamed(set.workoutExerciseId),
            parentSetId: set.parentSetId === null ? null : renamed(set.parentSetId),
            scheme: set.scheme ? { ...set.scheme, topSetId: renamed(set.scheme.topSetId) } : null,
          })),
        },
      };
    }

    it('writes exactly the rows of a layout the watch minted again', async () => {
      const { plan } = await blockToday();
      const offered = await readyNow();
      const again = mintedAgainOnTheWatch(offered);
      const original = layoutOf(offered);
      const layout = parseStartLayout(JSON.parse(again.layout));

      // Read as the same session under new IDs, whatever order its keys come in.
      expect(layout).not.toBeNull();
      const ids = (of: StartLayout) => [of.workoutId, ...of.exercises.flatMap((entry) => [entry.id, ...entry.sets.map((set) => set.id)])];
      const withoutIds = (of: StartLayout) => ({
        ...of,
        workoutId: '',
        exercises: of.exercises.map((entry) => ({ ...entry, id: '', sets: entry.sets.map((set) => ({ ...set, id: '' })) })),
      });
      expect(withoutIds(layout!)).toEqual(withoutIds(original));
      expect(ids(layout!).some((id) => ids(original).includes(id))).toBe(false);
      expect(layout!.workoutId).toBe(again.snapshot.workoutId);

      await db.outbox.clear();
      expect(await applyWatchEvent(startOf(again, minutesAgo(5)))).toBe('applied');

      const { workout, exercises, sets } = await rowsOf(layout!.workoutId);
      expect(workout).toMatchObject({ routine_id: offered.routineId, plan_id: plan.id, plan_week: 1, plan_session_index: 0 });
      expect(exercises.map((we) => [we.id, we.exercise_id])).toEqual(layout!.exercises.map((entry) => [entry.id, entry.exerciseId]));
      expect(sets.map((set) => [set.id, set.type])).toEqual(
        layout!.exercises.flatMap((entry) => entry.sets.map((set) => [set.id, set.type])),
      );
      const queued = new Set((await db.outbox.toArray()).map((entry) => entry.row_id));
      expect(ids(layout!).every((id) => queued.has(id))).toBe(true);
      // Nothing under the IDs the phone offered.
      expect(await db.workouts.get(original.workoutId)).toBeUndefined();
    });

    it('files a session the watch minted again under the slot, all in one batch', async () => {
      const { plan } = await blockToday();
      const first = await readyNow();
      const second = mintedAgainOnTheWatch(first);
      const w1 = first.snapshot.workoutId;
      const w2 = second.snapshot.workoutId;
      const setId = layoutOf(second).exercises[0]!.sets[0]!.id;
      const logged = event({ workoutId: w2, setId, weight: 60, reps: 10, at: minutesAgo(20) });

      const result = await applyWatchEvents([
        startOf(first, minutesAgo(30)),
        event({ workoutId: w1, kind: 'discard', at: minutesAgo(29) }),
        startOf(second, minutesAgo(28)),
        logged,
        event({ workoutId: w2, kind: 'finish', at: minutesAgo(10) }),
      ]);

      expect(result).toMatchObject({ keep: [], finished: [w2] });
      expect(result.acknowledge).toHaveLength(5);
      expect((await db.workouts.get(w1))!.deleted_at).not.toBeNull();
      expect(await db.sets.get(setId)).toMatchObject({ completed: true, weight_kg: 60, reps: 10, deleted_at: null });
      await expectSlotTrainedBy(plan.id, w2);
    });

    async function twice() {
      const { plan } = await blockToday();
      const first = await readyNow();
      const second = await readyNow();
      expect(second.key).toBe(first.key);
      expect(second.snapshot.workoutId).not.toBe(first.snapshot.workoutId);
      const w1 = first.snapshot.workoutId;
      const w2 = second.snapshot.workoutId;
      const setId = layoutOf(second).exercises[0]!.sets[0]!.id;
      return {
        plan,
        w1,
        w2,
        startW1: startOf(first, minutesAgo(30)),
        discardW1: event({ workoutId: w1, kind: 'discard', at: minutesAgo(29) }),
        startW2: startOf(second, minutesAgo(28)),
        set: event({ workoutId: w2, setId, weight: 60, reps: 10, at: minutesAgo(20) }),
        finishW2: event({ workoutId: w2, kind: 'finish', at: minutesAgo(10) }),
      };
    }

    async function expectSlotTrainedBy(planId: string, workoutId: string) {
      expect(await db.workouts.get(workoutId)).toMatchObject({ plan_id: planId, plan_week: 1, plan_session_index: 0 });
      const schedule = (await planScheduleFor(new Date()))!;
      expect(schedule.schedule.find((slot) => slot.week === 1 && slot.sessionIndex === 0)).toMatchObject({
        status: 'done',
        workoutId,
      });
    }

    it('files the second under the slot when all of it arrives in one batch', async () => {
      const { plan, w1, w2, startW1, discardW1, startW2, set, finishW2 } = await twice();

      const result = await applyWatchEvents([startW1, discardW1, startW2, set, finishW2]);

      expect(result.keep).toEqual([]);
      expect((await db.workouts.get(w1))!.deleted_at).not.toBeNull();
      await expectSlotTrainedBy(plan.id, w2);
    });

    it('files the second under the slot when the first was applied in an earlier drain', async () => {
      const { plan, w1, w2, startW1, discardW1, startW2, set, finishW2 } = await twice();
      await applyWatchEvents([startW1]);

      const result = await applyWatchEvents([startW2, set, finishW2, discardW1]);

      expect(result.keep).toEqual([]);
      expect((await db.workouts.get(w1))!.deleted_at).not.toBeNull();
      await expectSlotTrainedBy(plan.id, w2);
    });
  });

  it('keeps a workout open on the phone with sets logged, and opens the watch one beside it', async () => {
    await blockToday();
    const ready = await readyNow();
    const { workoutId, sets } = await session();
    await completeSetWith(sets[0]!, { weight_kg: 80, reps: 5 });

    await applyWatchEvent(startOf(ready));

    const open = (await db.workouts.toArray()).filter((workout) => workout.deleted_at === null && workout.finished_at === null);
    expect(open.map((workout) => workout.id).sort()).toEqual([workoutId, ready.snapshot.workoutId].sort());
  });

  it('drops an exercise no longer in the library, with its sets', async () => {
    await blockToday();
    const ready = await readyNow();
    const layout = layoutOf(ready);
    const gone = { ...layout, exercises: layout.exercises.map((entry, index) => (index === 0 ? { ...entry, exerciseId: crypto.randomUUID() } : entry)) };

    expect(await applyWatchEvent({ ...startOf(ready), layout: JSON.stringify(gone) })).toBe('applied');

    const { exercises, sets } = await rowsOf(layout.workoutId);
    expect(exercises.map((we) => we.id)).toEqual(layout.exercises.slice(1).map((entry) => entry.id));
    expect(sets.some((set) => layout.exercises[0]!.sets.some((planned) => planned.id === set.id))).toBe(false);
  });

  it('skips a start whose layout does not match it', async () => {
    await blockToday();
    const ready = await readyNow();
    const result = await applyWatchEvents([{ ...startOf(ready), workoutId: crypto.randomUUID() }, { ...startOf(ready), layout: '{' }]);
    expect(result.keep).toEqual([]);
    expect(await db.workouts.get(ready.snapshot.workoutId)).toBeUndefined();
  });

  it('keeps a start that fails, and every event for its workout with it', async () => {
    await blockToday();
    const ready = await readyNow();
    const layout = layoutOf(ready);
    // A set ID the database already holds: the write fails part way, as a full disk would.
    const { sets: taken } = await session();
    const clash = {
      ...layout,
      exercises: layout.exercises.map((entry, index) =>
        index === 1 ? { ...entry, sets: entry.sets.map((set, at) => (at === 0 ? { ...set, id: taken[0]! } : set)) } : entry,
      ),
    };
    const start = { ...startOf(ready, minutesAgo(10)), layout: JSON.stringify(clash) };
    const logged = event({ workoutId: layout.workoutId, setId: layout.exercises[0]!.sets[0]!.id, weight: 60, reps: 10, at: minutesAgo(5) });
    const skip = event({ workoutId: layout.workoutId, kind: 'skipRest', at: minutesAgo(4) });
    const finish = event({ workoutId: layout.workoutId, kind: 'finish', at: minutesAgo(1) });

    const result = await applyWatchEvents([start, logged, skip, finish]);

    expect(result.acknowledge).toEqual([]);
    expect(result.keep.sort()).toEqual([start.id, logged.id, skip.id, finish.id].sort());
    expect(await db.workouts.get(layout.workoutId)).toBeUndefined();
    expect(await db.workout_exercises.get(layout.exercises[0]!.id)).toBeUndefined();
  });
});

describe('what the watch shows at home', () => {
  it('has no plan, and nothing to start, without a block', async () => {
    const { home, live } = await context();
    expect(live).toBeNull();
    expect(home).toMatchObject({ state: 'noPlan', ready: null, week: [], today: localIsoDate(new Date()) });
  });

  it('offers today\'s session, laid out, with the numbers Today shows', async () => {
    const { plan, routineId } = await blockToday();
    const sent = await context();
    const ready = sent.home.ready!;
    const current = (await planScheduleFor(new Date()))!.current!;
    const preview = await sessionPreview(routineId, current.modifier);

    expect(sent).toMatchObject({ v: 1, live: null, phoneClaim: null, settings: OPTIONS.settings });
    expect(sent.home.state).toBe('ready');
    expect(ready).toMatchObject({
      key: `${plan.id}:1:0`,
      routineId,
      name: current.name,
      date: localIsoDate(new Date()),
      status: 'today',
      movedFrom: null,
      week: { week: 1, totalWeeks: 5, label: 'Foundations' },
      minutes: preview.minutes,
    });
    expect(ready.exercises.map((line) => line.name)).toEqual(preview.items.map((item) => item.name));
    expect(ready.exercises[0]!.work).toBe(`${preview.items[0]!.sets} × ${preview.items[0]!.reps}`);
    expect(ready.exercises.every((line) => line.kit === null || /^[A-Z]/.test(line.kit))).toBe(true);
    // The snapshot is the layout's session.
    const layout = layoutOf(ready);
    expect(ready.snapshot.workoutId).toBe(layout.workoutId);
    expect(ready.snapshot.sets.map((set) => set.id).sort()).toEqual(
      layout.exercises.flatMap((entry) => entry.sets.map((set) => set.id)).sort(),
    );
    expect(ready.snapshot.title).toBe(current.name);
    // And laying it out wrote nothing.
    expect(await db.workouts.count()).toBe(0);
  });

  it('draws the week as the phone\'s calendar strip does', async () => {
    const { routineId } = await blockToday();
    const today = localIsoDate(new Date());
    const { week } = (await context()).home;
    expect(week).toHaveLength(7);
    expect(week[0]!.weekday).toBe('Mon');
    expect(week.filter((day) => day.state !== 'rest')).toEqual([
      { date: today, weekday: week.find((day) => day.date === today)!.weekday, state: 'today', name: expect.any(String) },
    ]);

    const done = await startWorkoutFromRoutine(routineId);
    await completeSet((await rowsOf(done)).sets[0]!.id);
    await finishWorkout(done);
    expect((await context()).home.week.find((day) => day.date === today)).toMatchObject({ state: 'done' });
  });

  it('offers the next session as upcoming once today\'s is trained, and lists what was done', async () => {
    const { plan, routineId } = await blockToday();
    const done = await startWorkoutFromRoutine(routineId);
    await completeSet((await rowsOf(done)).sets[0]!.id);
    await finishWorkout(done);

    const { home } = await context();

    expect(home.state).toBe('ready');
    expect(home.ready).toMatchObject({ key: `${plan.id}:2:0`, status: 'upcoming', week: { week: 2 } });
    expect(home.ready!.date > localIsoDate(new Date())).toBe(true);
    expect(home.doneToday).toEqual([{ workoutId: done, name: home.ready!.name }]);
  });

  it('runs the open workout and offers nothing to start while one is open', async () => {
    const { routineId } = await blockToday();
    const open = await startWorkoutFromRoutine(routineId);
    const { home, live } = await context();
    expect(home).toMatchObject({ state: 'running', ready: null });
    expect(live!.workoutId).toBe(open);
    expect(live!.title).toBe((await planScheduleFor(new Date()))!.current!.name);
  });

  it('says the block is done once every session is trained', async () => {
    const { routineId } = await blockToday({ weeks: 1 });
    const done = await startWorkoutFromRoutine(routineId);
    await completeSet((await rowsOf(done)).sets[0]!.id);
    await finishWorkout(done);
    const { home } = await context();
    expect(home).toMatchObject({ state: 'blockDone', ready: null });
    expect(home.week.some((day) => day.state === 'done')).toBe(true);
  });

  it('lists the workouts that ended on the phone, finished or thrown away, newest first', async () => {
    const finished = (await session()).workoutId;
    await completeSet((await rowsOf(finished)).sets[0]!.id);
    await finishWorkout(finished);
    const discarded = (await session()).workoutId;
    await discardWorkout(discarded);
    await db.workouts.update(discarded, { deleted_at: new Date(Date.now() - 3_600_000).toISOString() });
    const open = (await session()).workoutId;

    const { home } = await context();

    expect(home.closed.map(({ workoutId, how }) => ({ workoutId, how }))).toEqual([
      { workoutId: finished, how: 'finished' },
      { workoutId: discarded, how: 'discarded' },
    ]);
    expect(home.closed.some((entry) => entry.workoutId === open)).toBe(false);
    const stamped = (await db.workouts.get(finished))!.finished_at;
    expect(home.closed.find((entry) => entry.workoutId === finished)!.at).toBe(stamped);
  });

  /**
   * The watch ends a session only when its workout is listed. Listed for a
   * day only, a Finish on the phone never reached a watch that heard nothing
   * that day, and its session ran on, holding Start back for good.
   */
  it('lists them by count, not by age, so a watch out of touch for days still hears', async () => {
    const days = (count: number) => new Date(Date.now() - count * DAY).toISOString();
    const finishedLongAgo = (await session()).workoutId;
    await finishWorkout(finishedLongAgo);
    await db.workouts.update(finishedLongAgo, { finished_at: days(3) });
    const discardedLongAgo = (await session()).workoutId;
    await discardWorkout(discardedLongAgo);
    await db.workouts.update(discardedLongAgo, { deleted_at: days(4) });

    expect((await context()).home.closed.map(({ workoutId, how }) => ({ workoutId, how }))).toEqual([
      { workoutId: finishedLongAgo, how: 'finished' },
      { workoutId: discardedLongAgo, how: 'discarded' },
    ]);

    // The newest CLOSED_KEPT, however recent.
    const newer: string[] = [];
    for (let index = 0; index < CLOSED_KEPT; index += 1) {
      const workoutId = (await session()).workoutId;
      await finishWorkout(workoutId);
      await db.workouts.update(workoutId, { finished_at: new Date(Date.now() - (index + 1) * 60_000).toISOString() });
      newer.push(workoutId);
    }
    const { closed } = (await context()).home;
    expect(closed.map((entry) => entry.workoutId)).toEqual(newer);
  });

  it('carries the phone\'s claim and switches through untouched', async () => {
    const { workoutId } = await session();
    const claim = { workoutId, at: new Date().toISOString() };
    const sent = await watchContextFor(new Date(), describeStation, { phoneClaim: claim, settings: { sound: false, vibrate: true } });
    expect(sent.phoneClaim).toEqual(claim);
    expect(sent.settings).toEqual({ sound: false, vibrate: true });
  });
});
