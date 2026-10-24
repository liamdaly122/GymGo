/**
 * The ONLY module that writes to Dexie.
 *
 * Everything funnels through here so that three things are true without any
 * component having to remember them:
 *
 *  1. `updated_at` is always stamped, so last-write-wins conflict resolution works.
 *  2. Deletes are always soft, so they can propagate to Supabase later.
 *  3. Every mutation is queued in the outbox, so sync has an ordered log to flush.
 *
 * Components call these functions. They never call `db.table.put` directly.
 */
import { db } from './db';
import {
  SETTINGS_ID,
  type BodyMetric,
  type Exercise,
  type Gym,
  type Plan,
  type Routine,
  type RoutineExercise,
  type Settings,
  type SyncFields,
  type Workout,
  type WorkoutExercise,
  type WorkoutSet,
} from './schema';
import { newId } from '@/lib/ids';
import { storedHolidays } from '@/lib/holidays';
import { nowIso } from '@/lib/dates';
import type { BodyMetricKind, Goal, Readiness, SetType, Technique } from '@/domain/types';
import type { GeneratedPlan } from '@/domain/programmes/plan';
import { roleForPrescription, wasGeneratedRest } from '@/domain/programmes/prescribe';
import { DEFAULT_BLOCK_WEEKS, weekModifier } from '@/domain/programmes/block';
import { buildSchedule, currentWeek, runningPlan, slotForRoutine } from '@/domain/schedule';
import { loadableWeight, loadingProfileFor, nextLoadableBelow, type LoadingProfile } from '@/domain/plates';
import { warmupRamp } from '@/domain/warmup';
import { planSwapTargets } from '@/domain/search';
import { schemeSetTypes } from '@/domain/schemes';
import { RIR_VALUES } from '@/domain/rir';
import { layoutFromRoutine, rowsFromLayout, type StartFiling, type StartLayout } from '@/domain/startLayout';
import { baseBlockName, defaultGym, nextBlockNumber, nextBlockRotation } from './blocks';

/** Thrown when something tries to edit a workout that has already been finished. */
export class ImmutableWorkoutError extends Error {
  constructor(workoutId: string) {
    super(
      `Workout ${workoutId} is finished and cannot be changed. ` +
        'Finished sets are immutable — history must stay exactly as it was performed.',
    );
    this.name = 'ImmutableWorkoutError';
  }
}

function freshSyncFields(): SyncFields {
  const now = nowIso();
  return { user_id: null, created_at: now, updated_at: now, deleted_at: null };
}

/**
 * Queues a mutation for the sync layer. A no-op as far as the UI is concerned —
 * it is never awaited on a user's critical path beyond the local write itself.
 */
async function enqueue(table: string, rowId: string, op: 'put' | 'delete', payload: unknown) {
  await db.outbox.add({
    table_name: table,
    row_id: rowId,
    op,
    payload,
    queued_at: nowIso(),
  });
}

/**
 * A finished workout is frozen. This is the guard behind the brief's central
 * rule: every chart, PR and progression suggestion reads from the workout
 * tables, so if history can drift, all of it becomes worthless.
 */
async function assertWorkoutEditable(workoutId: string): Promise<void> {
  const workout = await db.workouts.get(workoutId);
  if (!workout) throw new Error(`Workout ${workoutId} not found`);
  if (workout.finished_at !== null) throw new ImmutableWorkoutError(workoutId);
}

async function assertSetEditable(setId: string): Promise<void> {
  const set = await db.sets.get(setId);
  if (!set) throw new Error(`Set ${setId} not found`);
  const workoutExercise = await db.workout_exercises.get(set.workout_exercise_id);
  if (!workoutExercise) throw new Error(`Workout exercise ${set.workout_exercise_id} not found`);
  await assertWorkoutEditable(workoutExercise.workout_id);
}

// ---------------------------------------------------------------------------
// Workouts
// ---------------------------------------------------------------------------

export async function startFreestyleWorkout(options: {
  gymId?: string | null;
  readiness?: Readiness | null;
} = {}): Promise<string> {
  const workout: Workout = {
    id: newId(),
    routine_id: null,
    plan_id: null,
    plan_week: null,
    plan_session_index: null,
    // Recorded so weight suggestions round to the plates that were actually
    // there, rather than whichever gym happens to be default when you look back.
    gym_id: options.gymId ?? (await defaultGymId()),
    started_at: nowIso(),
    finished_at: null,
    bodyweight_kg: null,
    readiness: options.readiness ?? null,
    notes: null,
    ...freshSyncFields(),
  };
  await db.workouts.add(workout);
  await enqueue('workouts', workout.id, 'put', workout);
  return workout.id;
}

/**
 * Which slot of the block a workout started from this routine would fill, and
 * which week the block is in. Reads only.
 *
 * The slot is the earliest session still to do for the routine, wherever it
 * has rolled to. Reading the week off "where the block is up to" instead could
 * name a week whose session for this routine was already trained, and the new
 * workout would overwrite it. Null when every session for the routine is done,
 * so an extra workout never steals a slot.
 *
 * This used to write `current_week` as a side effect, which is why it is split
 * from `refreshCurrentWeek`: the watch's ready session is laid out from it
 * without writing anything.
 */
async function planSlot(
  plan: Plan,
  routineId: string,
  today?: Date,
): Promise<{ slot: { week: number; sessionIndex: number } | null; week: number }> {
  const routines = await db.routines.bulkGet(plan.routine_ids);
  const routineNames = new Map(
    routines.filter(Boolean).map((routine) => [routine!.id, routine!.name]),
  );
  const workouts = (await db.workouts.where({ plan_id: plan.id }).toArray()).filter(
    (workout) => workout.deleted_at === null,
  );

  const schedule = buildSchedule({ plan, routineNames, workouts, today, holidays: storedHolidays() });
  const week = schedule.length > 0 ? currentWeek(schedule) : plan.current_week;
  const slot = slotForRoutine(schedule, routineId);
  return { slot: slot ? { week: slot.week, sessionIndex: slot.sessionIndex } : null, week };
}

/**
 * `current_week` is kept as a cache for display, refreshed whenever a session
 * starts, derived from what has been trained rather than read from the
 * counter, so one that was never bumped (a crash, an import) cannot hold the
 * block at week 1.
 */
async function refreshCurrentWeek(plan: Plan, week: number): Promise<void> {
  if (week === plan.current_week) return;
  const patch = {
    current_week: week,
    phase_name: weekModifier(week, plan.block_weeks).label,
    updated_at: nowIso(),
  };
  await db.plans.update(plan.id, patch);
  await enqueue('plans', plan.id, 'put', patch);
}

/**
 * The block a routine is being trained in. A routine whose block has ended
 * belongs to no block: training it is just training it.
 */
async function runningPlanFor(routineId: string): Promise<Plan | undefined> {
  return runningPlan(await db.plans.toArray(), routineId) ?? undefined;
}

/** A routine's start, laid out, with what writing it needs to know. */
interface PlannedStart {
  layout: StartLayout;
  plan: Plan | undefined;
  /** The week the block is in now, for `refreshCurrentWeek`. */
  week: number | null;
}

async function prepareStart(routineId: string, today?: Date): Promise<PlannedStart | null> {
  const routine = await db.routines.get(routineId);
  if (!routine) return null;

  const rows = (await db.routine_exercises.where({ routine_id: routineId }).toArray())
    .filter((re) => re.deleted_at === null)
    .sort((a, b) => a.position - b.position);

  // If this routine is part of a running block, record which week and which day
  // of the rotation, so the calendar can mark it done and the progression engine
  // knows which week's targets applied.
  const plan = await runningPlanFor(routineId);
  const placed = plan ? await planSlot(plan, routineId, today) : null;
  const slot = plan && placed?.slot ? { planId: plan.id, ...placed.slot } : null;

  // A block week reshapes the session: week 3 adds two sets to every exercise,
  // the deload halves them. Without this the block would be five identical weeks.
  const modifier = plan && slot ? weekModifier(slot.week, plan.block_weeks) : null;

  const layout = layoutFromRoutine(rows, { routineId, gymId: await defaultGymId(), slot }, modifier, newId);
  return { layout, plan, week: placed?.week ?? null };
}

/**
 * A routine's session laid out as it would start now, with fresh IDs, and
 * nothing written: no rows, no outbox entry, no `current_week`. What the
 * watch is sent as its ready session. Null when the routine does not exist.
 */
export async function planRoutineStart(
  routineId: string,
  options: { today?: Date } = {},
): Promise<StartLayout | null> {
  return (await prepareStart(routineId, options.today))?.layout ?? null;
}

/**
 * Writes a laid-out start: the workout, its exercises and its sets, in one
 * transaction with every row queued for backup, then refreshes the block's
 * week.
 */
async function persistStart(
  layout: StartLayout,
  filing: StartFiling,
  options: { startedAt: string; readiness: Readiness | null; refresh: { plan: Plan; week: number } | null },
): Promise<string> {
  const { workout, workoutExercises, sets } = rowsFromLayout(layout, filing, {
    startedAt: options.startedAt,
    now: nowIso(),
    readiness: options.readiness,
  });

  await db.transaction('rw', db.workouts, db.workout_exercises, db.sets, db.outbox, async () => {
    await db.workouts.add(workout);
    if (workoutExercises.length > 0) await db.workout_exercises.bulkAdd(workoutExercises);
    if (sets.length > 0) await db.sets.bulkAdd(sets);
    await enqueue('workouts', workout.id, 'put', workout);
    for (const we of workoutExercises) await enqueue('workout_exercises', we.id, 'put', we);
    for (const set of sets) await enqueue('sets', set.id, 'put', set);
  });

  if (options.refresh) await refreshCurrentWeek(options.refresh.plan, options.refresh.week);
  return workout.id;
}

/**
 * Starts a workout from a routine by COPYING the routine's exercises into
 * workout_exercises.
 *
 * This copy is the whole point. The workout holds a snapshot, never a live
 * reference, which is what makes editing a routine afterwards unable to change
 * a session already performed. Do not "optimise" this into a join. The copy
 * itself is `layoutFromRoutine` (src/domain/startLayout.ts), shared with a
 * start made on the watch.
 */
export async function startWorkoutFromRoutine(
  routineId: string,
  options: { gymId?: string | null; readiness?: Readiness | null } = {},
): Promise<string> {
  const planned = await prepareStart(routineId);
  if (!planned) throw new Error(`Routine ${routineId} not found`);
  const { layout, plan, week } = planned;

  return persistStart(
    { ...layout, gymId: options.gymId ?? layout.gymId },
    { planId: plan?.id ?? null, week: layout.slot?.week ?? null, sessionIndex: layout.slot?.sessionIndex ?? null },
    { startedAt: nowIso(), readiness: options.readiness ?? null, refresh: plan && week !== null ? { plan, week } : null },
  );
}

/**
 * Writes a session the watch started from its ready session, as the phone
 * laid it out (`planRoutineStart`), with `started_at` the moment Start was
 * pressed on the wrist. Applied once: anything that would make it wrong is
 * settled here rather than refused.
 *
 * - Skipped if a workout with that ID exists already, even a deleted one: a
 *   start applied twice is harmless, and a workout the phone discarded never
 *   comes back.
 * - Exercises no longer in the library are dropped with their sets, or the
 *   backup's foreign key would refuse the upload.
 * - An empty workout open on the phone is discarded first, so the watch's
 *   takes its slot. One with sets logged is kept, and both stay open.
 * - Filed under the slot it was offered for only if that is still the slot
 *   `planSlot` gives now. Otherwise (the slot was trained meanwhile, the
 *   block moved on or ended) it is filed with the plan but no week or session,
 *   as an extra workout is, and never takes another week's slot.
 * - The gym it was laid out for, if that gym still exists, else the default.
 * - The readiness picked on the watch before Start, as the phone's own
 *   question would write it: `low` is the rough day the watch started from.
 */
export async function replayWatchStart(
  layout: StartLayout,
  at: string,
  options: {
    /**
     * Open workouts that must not be discarded as empty, whatever they hold
     * now: the watch's own, whose sets are still on their way in the same
     * inbox drain.
     */
    keepOpen?: ReadonlySet<string>;
    /** Rough, OK or Good on the watch's Today page; null when nothing was picked. */
    readiness?: Readiness | null;
  } = {},
): Promise<'applied' | 'skipped'> {
  if (Number.isNaN(Date.parse(at))) throw new Error(`Cannot start a workout at ${at}`);
  if (await db.workouts.get(layout.workoutId)) return 'skipped';

  const known = await db.exercises.bulkGet([...new Set(layout.exercises.map((entry) => entry.exerciseId))]);
  const inLibrary = new Set(known.filter(Boolean).map((exercise) => exercise!.id));
  const exercises = layout.exercises.filter((entry) => inLibrary.has(entry.exerciseId));

  // An empty workout open on the phone gives way, so its slot is free again.
  const open = (await db.workouts.toArray()).filter(
    (workout) => workout.deleted_at === null && workout.finished_at === null && !options.keepOpen?.has(workout.id),
  );
  for (const workout of open) {
    const rows = await db.workout_exercises.where({ workout_id: workout.id }).toArray();
    const sets = rows.length > 0 ? await db.sets.where('workout_exercise_id').anyOf(rows.map((row) => row.id)).toArray() : [];
    if (!sets.some((set) => set.completed && set.deleted_at === null)) await discardWorkout(workout.id);
  }

  const plan = await runningPlanFor(layout.routineId);
  const placed = plan ? await planSlot(plan, layout.routineId) : null;
  const offered = layout.slot;
  const now = placed?.slot ?? null;
  const filed =
    plan && offered && now && offered.planId === plan.id && offered.week === now.week && offered.sessionIndex === now.sessionIndex
      ? offered
      : null;

  const gym = layout.gymId ? await db.gyms.get(layout.gymId) : undefined;
  const gymId = gym && gym.deleted_at === null ? gym.id : await defaultGymId();

  await persistStart(
    { ...layout, gymId, exercises },
    {
      planId: plan?.id ?? null,
      week: filed?.week ?? null,
      sessionIndex: filed?.sessionIndex ?? null,
    },
    {
      startedAt: new Date(at).toISOString(),
      readiness: options.readiness ?? null,
      refresh: plan && placed ? { plan, week: placed.week } : null,
    },
  );
  return 'applied';
}

export async function updateWorkout(
  workoutId: string,
  changes: Partial<Pick<Workout, 'gym_id' | 'bodyweight_kg' | 'readiness' | 'notes'>>,
): Promise<void> {
  await assertWorkoutEditable(workoutId);
  const patch = { ...changes, updated_at: nowIso() };
  await db.workouts.update(workoutId, patch);
  await enqueue('workouts', workoutId, 'put', patch);
}

/**
 * When something happened, for a time reported by the watch and applied
 * later: what it says, kept no earlier than `earliest` and never later than
 * `now`, so two clocks that disagree cannot put a finish before the work it
 * ends, or in the future. Now itself when nothing was reported.
 */
function reportedTime(reported: string | undefined, earliest: readonly (string | null)[], now: string): string {
  if (reported === undefined) return now;
  const floor = Math.max(...earliest.map((iso) => (iso === null ? Number.NaN : Date.parse(iso))).filter(Number.isFinite));
  return new Date(Math.min(Date.parse(now), Math.max(floor, Date.parse(reported)))).toISOString();
}

/**
 * Finishes a workout. After this the session is immutable.
 *
 * Incomplete sets are discarded rather than saved as zeroes — a set you did not
 * do must not land in history as a set you did.
 *
 * `finishedAt` is when Finish was pressed, for a Finish on the watch applied
 * later: a session finished at 18:55 on the wrist is not stamped with the
 * moment the phone was next opened, or its duration and its day would be
 * wrong. It is kept between the session's start and its last set at the
 * earliest, and now at the latest. The tidied rows carry the same time, which
 * is how a set the watch logged before that Finish is told apart later
 * (`reviveTidiedSet`). `updated_at` is always now, so the change syncs
 * forward like any other.
 *
 * Read and written in one transaction, so nothing can slip in between the
 * check and the write: a workout already finished throws, and one discarded
 * meanwhile (an inbox drain can discard the very workout on screen) is left
 * as it is. True when this call finished it.
 */
export async function finishWorkout(workoutId: string, options: { finishedAt?: string } = {}): Promise<boolean> {
  if (options.finishedAt !== undefined && Number.isNaN(Date.parse(options.finishedAt))) {
    throw new Error(`Cannot finish a workout at ${options.finishedAt}`);
  }
  const now = nowIso();

  return db.transaction('rw', db.workouts, db.workout_exercises, db.sets, db.outbox, async () => {
    const workout = await db.workouts.get(workoutId);
    if (!workout) throw new Error(`Workout ${workoutId} not found`);
    if (workout.finished_at !== null) throw new ImmutableWorkoutError(workoutId);
    // Thrown away: a discarded workout is never finished as well.
    if (workout.deleted_at !== null) return false;

    const workoutExercises = await db.workout_exercises.where({ workout_id: workoutId }).toArray();
    const exerciseIds = workoutExercises.map((we) => we.id);
    const sets = await db.sets.where('workout_exercise_id').anyOf(exerciseIds).toArray();
    const finishedAt = reportedTime(
      options.finishedAt,
      [workout.started_at, ...sets.filter((set) => set.completed && set.deleted_at === null).map((set) => set.completed_at)],
      now,
    );

    // The tidying is queued too. Left out, the backup kept every untouched
    // planned set as a live row, and a restore brought them back as empty sets
    // in a finished workout.
    const abandoned = sets.filter((set) => !set.completed && set.deleted_at === null);
    for (const set of abandoned) {
      await db.sets.update(set.id, { deleted_at: finishedAt, updated_at: now });
      await enqueue('sets', set.id, 'delete', { deleted_at: finishedAt });
    }

    // Drop exercises left with nothing logged against them at all.
    for (const we of workoutExercises) {
      const kept = sets.some((set) => set.workout_exercise_id === we.id && set.completed);
      if (!kept && we.deleted_at === null) {
        await db.workout_exercises.update(we.id, { deleted_at: finishedAt, updated_at: now });
        await enqueue('workout_exercises', we.id, 'delete', { deleted_at: finishedAt });
      }
    }

    await db.workouts.update(workoutId, { finished_at: finishedAt, updated_at: now });
    await enqueue('workouts', workoutId, 'put', { finished_at: finishedAt });
    return true;
  });
}

/**
 * Soft-deletes an in-progress workout the user abandoned. `deletedAt` is
 * when Discard was pressed, for one pressed on the watch and applied later,
 * kept between the workout's start and now; `updated_at` is always now.
 */
export async function discardWorkout(workoutId: string, options: { deletedAt?: string } = {}): Promise<void> {
  if (options.deletedAt !== undefined && Number.isNaN(Date.parse(options.deletedAt))) {
    throw new Error(`Cannot discard a workout at ${options.deletedAt}`);
  }
  const now = nowIso();
  const workout = options.deletedAt === undefined ? undefined : await db.workouts.get(workoutId);
  const deletedAt = reportedTime(options.deletedAt, [workout?.started_at ?? null], now);
  await db.workouts.update(workoutId, { deleted_at: deletedAt, updated_at: now });
  await enqueue('workouts', workoutId, 'delete', { deleted_at: deletedAt });
}

// ---------------------------------------------------------------------------
// Workout exercises
// ---------------------------------------------------------------------------

export async function addExerciseToWorkout(
  workoutId: string,
  exerciseId: string,
  options: { technique?: Technique; supersetGroup?: string | null } = {},
): Promise<string> {
  await assertWorkoutEditable(workoutId);
  const siblings = await db.workout_exercises.where({ workout_id: workoutId }).toArray();
  const position = siblings.filter((we) => we.deleted_at === null).length;

  const row: WorkoutExercise = {
    id: newId(),
    workout_id: workoutId,
    exercise_id: exerciseId,
    position,
    superset_group: options.supersetGroup ?? null,
    // Added by hand mid-session, so there is no prescription to inherit.
    rest_seconds: null,
    tempo: null,
    technique: options.technique ?? 'straight',
    notes: null,
    ...freshSyncFields(),
  };
  await db.workout_exercises.add(row);
  await enqueue('workout_exercises', row.id, 'put', row);
  return row.id;
}

export async function updateWorkoutExercise(
  workoutExerciseId: string,
  changes: Partial<Pick<WorkoutExercise, 'technique' | 'notes' | 'position' | 'superset_group'>>,
): Promise<void> {
  const row = await db.workout_exercises.get(workoutExerciseId);
  if (!row) throw new Error(`Workout exercise ${workoutExerciseId} not found`);
  await assertWorkoutEditable(row.workout_id);
  const patch = { ...changes, updated_at: nowIso() };
  await db.workout_exercises.update(workoutExerciseId, patch);
  await enqueue('workout_exercises', workoutExerciseId, 'put', patch);
}

export async function removeExerciseFromWorkout(workoutExerciseId: string): Promise<void> {
  const row = await db.workout_exercises.get(workoutExerciseId);
  if (!row) return;
  await assertWorkoutEditable(row.workout_id);
  const now = nowIso();
  const removed: string[] = [];
  await db.transaction('rw', db.workout_exercises, db.sets, db.outbox, async () => {
    await db.workout_exercises.update(workoutExerciseId, { deleted_at: now, updated_at: now });
    const sets = await db.sets.where({ workout_exercise_id: workoutExerciseId }).toArray();
    for (const set of sets) {
      if (set.deleted_at !== null) continue;
      await db.sets.update(set.id, { deleted_at: now, updated_at: now });
      removed.push(set.id);
    }
  });
  await enqueue('workout_exercises', workoutExerciseId, 'delete', { deleted_at: now });
  for (const setId of removed) await enqueue('sets', setId, 'delete', { deleted_at: now });
}

// ---------------------------------------------------------------------------
// Sets
// ---------------------------------------------------------------------------

export async function addSet(
  workoutExerciseId: string,
  values: {
    weight_kg?: number;
    reps?: number;
    type?: SetType;
    rir?: number | null;
    is_amrap?: boolean;
    parent_set_id?: string | null;
  } = {},
): Promise<string> {
  const workoutExercise = await db.workout_exercises.get(workoutExerciseId);
  if (!workoutExercise) throw new Error(`Workout exercise ${workoutExerciseId} not found`);
  await assertWorkoutEditable(workoutExercise.workout_id);

  const siblings = (await db.sets.where({ workout_exercise_id: workoutExerciseId }).toArray())
    .filter((set) => set.deleted_at === null);

  const row: WorkoutSet = {
    id: newId(),
    workout_exercise_id: workoutExerciseId,
    parent_set_id: values.parent_set_id ?? null,
    set_index: siblings.length,
    type: values.type ?? 'working',
    weight_kg: values.weight_kg ?? 0,
    reps: values.reps ?? 0,
    rir: values.rir ?? null,
    is_amrap: values.is_amrap ?? false,
    completed: false,
    completed_at: null,
    ...freshSyncFields(),
  };
  await db.sets.add(row);
  await enqueue('sets', row.id, 'put', row);
  return row.id;
}

/**
 * Pairs an exercise with the one after it, or breaks the pair.
 *
 * Grouping is stored on the rows rather than derived from adjacency so that
 * removing something from between a pair does not silently dissolve it.
 */
export async function toggleSupersetWithNext(workoutExerciseId: string): Promise<void> {
  const current = await db.workout_exercises.get(workoutExerciseId);
  if (!current) throw new Error(`Workout exercise ${workoutExerciseId} not found`);
  await assertWorkoutEditable(current.workout_id);

  const ordered = (await db.workout_exercises.where({ workout_id: current.workout_id }).toArray())
    .filter((we) => we.deleted_at === null)
    .sort((a, b) => a.position - b.position);

  const index = ordered.findIndex((we) => we.id === workoutExerciseId);
  const next = ordered[index + 1];
  if (!next) return;

  const now = nowIso();
  const alreadyPaired =
    current.superset_group !== null && current.superset_group === next.superset_group;

  // Breaking the pair clears both ends; leaving one row pointing at a group
  // nothing else belongs to would show a stray A1 with no A2.
  const group = alreadyPaired ? null : (current.superset_group ?? newId());

  for (const row of [current, next]) {
    const patch = { superset_group: group, updated_at: now };
    await db.workout_exercises.update(row.id, patch);
    await enqueue('workout_exercises', row.id, 'put', patch);
  }
}

/** The loading profile a session was actually performed with. */
async function loadingProfileForWorkoutExercise(
  workoutExercise: WorkoutExercise,
): Promise<LoadingProfile> {
  const exercise = await db.exercises.get(workoutExercise.exercise_id);
  const workout = await db.workouts.get(workoutExercise.workout_id);
  const gym = workout?.gym_id ? await db.gyms.get(workout.gym_id) : undefined;
  return loadingProfileFor(exercise?.equipment ?? 'other', gym ?? {});
}

/**
 * Lays a warm-up ramp in front of an exercise's working sets.
 *
 * Replaces any ramp already there rather than stacking a second one, so the
 * button can be pressed again after the working weight changes.
 *
 * Weight and reps arrive filled in — that is the entire point of a generator —
 * but nothing is ticked, so none of it counts until it is actually performed.
 * Warm-ups are excluded from volume and records even then.
 */
export async function generateWarmupSets(
  workoutExerciseId: string,
  workingWeightKg: number,
): Promise<number> {
  const workoutExercise = await db.workout_exercises.get(workoutExerciseId);
  if (!workoutExercise) throw new Error(`Workout exercise ${workoutExerciseId} not found`);
  await assertWorkoutEditable(workoutExercise.workout_id);

  const profile = await loadingProfileForWorkoutExercise(workoutExercise);
  const rungs = warmupRamp(workingWeightKg, profile);

  const now = nowIso();
  const existing = (await db.sets.where({ workout_exercise_id: workoutExerciseId }).toArray())
    .filter((set) => set.deleted_at === null)
    .sort((a, b) => a.set_index - b.set_index);

  // Clear the previous ramp first so pressing twice replaces rather than stacks.
  const stale = existing.filter((set) => set.type === 'warmup');
  for (const set of stale) {
    const patch = { deleted_at: now, updated_at: now };
    await db.sets.update(set.id, patch);
    await enqueue('sets', set.id, 'delete', patch);
  }

  const keep = existing.filter((set) => set.type !== 'warmup');
  if (rungs.length === 0) {
    // Still renumber: removing a stale ramp would otherwise leave a gap.
    await renumberSets(keep, 0, now);
    return 0;
  }

  // Warm-ups belong in front of the working sets, and addSet always appends.
  await renumberSets(keep, rungs.length, now);

  for (const [index, rung] of rungs.entries()) {
    const row: WorkoutSet = {
      id: newId(),
      workout_exercise_id: workoutExerciseId,
      parent_set_id: null,
      set_index: index,
      type: 'warmup',
      weight_kg: rung.weight_kg,
      reps: rung.reps,
      rir: null,
      is_amrap: false,
      completed: false,
      completed_at: null,
      ...freshSyncFields(),
    };
    await db.sets.add(row);
    await enqueue('sets', row.id, 'put', row);
  }

  return rungs.length;
}

/** Rewrites set_index across an ordered list, starting at `from`. */
async function renumberSets(ordered: WorkoutSet[], from: number, now: string): Promise<void> {
  for (const [offset, set] of ordered.entries()) {
    const next = from + offset;
    if (set.set_index === next) continue;
    const patch = { set_index: next, updated_at: now };
    await db.sets.update(set.id, patch);
    await enqueue('sets', set.id, 'put', patch);
  }
}

/**
 * Moves an exercise up or down the session.
 *
 * The squat rack being busy is a real reason to reorder mid-workout, and until
 * now `position` could only be set by a function nothing called.
 */
export async function moveWorkoutExercise(
  workoutId: string,
  workoutExerciseId: string,
  direction: 'up' | 'down',
): Promise<void> {
  await assertWorkoutEditable(workoutId);

  const ordered = (await db.workout_exercises.where({ workout_id: workoutId }).toArray())
    .filter((we) => we.deleted_at === null)
    .sort((a, b) => a.position - b.position);

  const index = ordered.findIndex((we) => we.id === workoutExerciseId);
  if (index === -1) return;
  const target = direction === 'up' ? index - 1 : index + 1;
  if (target < 0 || target >= ordered.length) return;

  const reordered = [...ordered];
  const [moved] = reordered.splice(index, 1);
  reordered.splice(target, 0, moved!);

  const now = nowIso();
  await db.transaction('rw', db.workout_exercises, db.outbox, async () => {
    for (const [position, row] of reordered.entries()) {
      if (row.position === position) continue;
      await db.workout_exercises.update(row.id, { position, updated_at: now });
    }
  });

  for (const [position, row] of reordered.entries()) {
    if (row.position === position) continue;
    await enqueue('workout_exercises', row.id, 'put', { position, updated_at: now });
  }
}

// ---------------------------------------------------------------------------
// Advanced set techniques
//
// The counting rules for child sets are already written and tested — a 40kg
// drop can never touch a 100kg PR. What was missing was any way to create one.
// This is the single place child sets come from, which is what makes those
// rules apply rather than merely exist.
// ---------------------------------------------------------------------------

/** A drop is conventionally 20% off the working weight. */
const DROP_FRACTION = 0.8;

/** The techniques that hang a continuation off a set you just finished. */
export type ChildSetKind = 'drop' | 'rest_pause' | 'myo' | 'cluster';

export class ChildOfChildError extends Error {
  constructor() {
    super('A drop set cannot itself carry a drop set — attach it to the working set.');
    this.name = 'ChildOfChildError';
  }
}

/**
 * What a drop set should be loaded to.
 *
 * Rounded DOWN through the gym's actual plates: you cannot load 80.4kg, and a
 * "drop" that rounded upward would not be one.
 */
async function dropWeightFor(
  parent: WorkoutSet,
  workoutExercise: WorkoutExercise,
): Promise<number> {
  // Bodyweight work carries no load, so the drop lives in the reps instead.
  if (parent.weight_kg <= 0) return 0;

  const exercise = await db.exercises.get(workoutExercise.exercise_id);
  const workout = await db.workouts.get(workoutExercise.workout_id);
  const gym = workout?.gym_id ? await db.gyms.get(workout.gym_id) : undefined;
  const profile = loadingProfileFor(exercise?.equipment ?? 'other', gym ?? {});

  const rounded = loadableWeight(parent.weight_kg * DROP_FRACTION, profile, { direction: 'down' });
  if (rounded > 0 && rounded < parent.weight_kg) return rounded;

  // A coarse stack or a light dumbbell can round the drop straight back onto
  // the parent. Step down one real increment rather than log a drop that isn't.
  const stepped = nextLoadableBelow(parent.weight_kg, profile);
  return stepped > 0 && stepped < parent.weight_kg ? stepped : parent.weight_kg;
}

/**
 * Hangs a continuation off a completed set.
 *
 * The new row sits directly beneath its parent, after any continuations the
 * parent already has, so the card reads in the order the work was done.
 */
export async function addChildSet(parentSetId: string, kind: ChildSetKind): Promise<string> {
  const parent = await db.sets.get(parentSetId);
  if (!parent) throw new Error(`Set ${parentSetId} not found`);
  // Nesting deeper would make "which set is the top set" ambiguous, and the
  // counting rules depend on that question having one answer.
  if (parent.parent_set_id !== null) throw new ChildOfChildError();

  const workoutExercise = await db.workout_exercises.get(parent.workout_exercise_id);
  if (!workoutExercise) throw new Error(`Workout exercise ${parent.workout_exercise_id} not found`);
  await assertWorkoutEditable(workoutExercise.workout_id);

  const siblings = (await db.sets.where({ workout_exercise_id: parent.workout_exercise_id }).toArray())
    .filter((set) => set.deleted_at === null)
    .sort((a, b) => a.set_index - b.set_index);

  let position = siblings.findIndex((set) => set.id === parentSetId) + 1;
  while (position < siblings.length && siblings[position]!.parent_set_id === parentSetId) position++;
  const newIndex = (siblings[position - 1] ?? parent).set_index + 1;

  const now = nowIso();
  // Indices can carry gaps once sets have been deleted, so shift by value
  // rather than by position.
  for (const sibling of siblings.filter((set) => set.set_index >= newIndex)) {
    const patch = { set_index: sibling.set_index + 1, updated_at: now };
    await db.sets.update(sibling.id, patch);
    await enqueue('sets', sibling.id, 'put', patch);
  }

  const row: WorkoutSet = {
    id: newId(),
    workout_exercise_id: parent.workout_exercise_id,
    parent_set_id: parentSetId,
    set_index: newIndex,
    type: kind,
    // Rest-pause, myo-reps and clusters all continue at the working weight —
    // the technique is the short rest, not a lighter load.
    weight_kg: kind === 'drop' ? await dropWeightFor(parent, workoutExercise) : parent.weight_kg,
    // Reps are left blank: you log what you actually got.
    reps: 0,
    rir: null,
    is_amrap: false,
    completed: false,
    completed_at: null,
    ...freshSyncFields(),
  };
  await db.sets.add(row);
  await enqueue('sets', row.id, 'put', row);
  return row.id;
}

/**
 * A back-off set: lighter volume after the top set.
 *
 * Top level rather than a child, because it is a set in its own right — but
 * typed `back_off`, so it counts toward volume and never toward a record.
 */
export async function addBackOffSet(topSetId: string, fraction = 0.85): Promise<string> {
  const top = await db.sets.get(topSetId);
  if (!top) throw new Error(`Set ${topSetId} not found`);

  const workoutExercise = await db.workout_exercises.get(top.workout_exercise_id);
  if (!workoutExercise) throw new Error(`Workout exercise ${top.workout_exercise_id} not found`);

  const exercise = await db.exercises.get(workoutExercise.exercise_id);
  const workout = await db.workouts.get(workoutExercise.workout_id);
  const gym = workout?.gym_id ? await db.gyms.get(workout.gym_id) : undefined;
  const profile = loadingProfileFor(exercise?.equipment ?? 'other', gym ?? {});
  const weight =
    top.weight_kg > 0
      ? loadableWeight(top.weight_kg * fraction, profile, { direction: 'down' })
      : 0;

  return addSet(top.workout_exercise_id, {
    weight_kg: weight,
    reps: top.reps,
    type: 'back_off',
  });
}

export async function updateSet(
  setId: string,
  changes: Partial<Pick<WorkoutSet, 'weight_kg' | 'reps' | 'rir' | 'type' | 'is_amrap'>>,
): Promise<void> {
  await assertSetEditable(setId);
  const patch = { ...changes, updated_at: nowIso() };
  await db.sets.update(setId, patch);
  await enqueue('sets', setId, 'put', patch);
}

/** Ticks a set off. `completed_at` is what the rest timer counts from. */
export async function completeSet(setId: string, completed = true): Promise<void> {
  await assertSetEditable(setId);
  const now = nowIso();
  const patch = { completed, completed_at: completed ? now : null, updated_at: now };
  await db.sets.update(setId, patch);
  await enqueue('sets', setId, 'put', patch);
}

/**
 * Logs a set with the numbers on screen, values and tick in one write.
 *
 * The logging screen's Done logs what it shows: what was typed, or the
 * suggestion when nothing was. An empty tick used to save 0kg × 0, and writing
 * the numbers and the tick separately would leave a window in which the set is
 * ticked at zero — the same bug, briefly.
 *
 * Checked and written in one transaction, as `finishWorkout` is: a Finish
 * landing between the check and the write (a drain applying a set from the
 * watch while Finish is pressed on the phone) ticked a set that Finish had
 * just tidied away, leaving it ticked and deleted, beyond `reviveTidiedSet`.
 * Now a Finish comes wholly before the check, which throws, or wholly after
 * the write, and keeps the set.
 */
export async function completeSetWith(
  setId: string,
  values: { weight_kg: number; reps: number },
  options: {
    /**
     * When the set was actually done, for one logged on the watch and applied
     * later: a set done at 18:42 is stamped 18:42, not when the phone was next
     * opened. Records and the early bird and night owl badges read this time.
     * `updated_at` is still now, so the change syncs forward like any other.
     */
    completedAt?: string;
  } = {},
): Promise<void> {
  if (!Number.isFinite(values.weight_kg) || values.weight_kg < 0) {
    throw new Error(`Cannot log a weight of ${values.weight_kg}kg`);
  }
  if (!Number.isFinite(values.reps) || values.reps < 0) {
    throw new Error(`Cannot log ${values.reps} reps`);
  }
  if (options.completedAt !== undefined && Number.isNaN(Date.parse(options.completedAt))) {
    throw new Error(`Cannot stamp a set with ${options.completedAt}`);
  }
  const now = nowIso();
  const patch = {
    weight_kg: values.weight_kg,
    reps: Math.round(values.reps),
    completed: true,
    completed_at: options.completedAt ? new Date(options.completedAt).toISOString() : now,
    updated_at: now,
  };
  await db.transaction('rw', db.workouts, db.workout_exercises, db.sets, db.outbox, async () => {
    await assertSetEditable(setId);
    await db.sets.update(setId, patch);
    await enqueue('sets', setId, 'put', patch);
  });
}

/**
 * Puts back a set Finish tidied away because its log from the watch had not
 * reached the phone yet, logged as the watch logged it.
 *
 * Finish on the phone soft-deletes every unticked set, and a set logged on
 * the wrist while the phone was out of range can arrive seconds later. It
 * used to be skipped as a write to a finished workout, then acknowledged, so
 * the watch forgot it and the set was lost on both.
 *
 * This is one of the two writes a finished workout takes (the other is a
 * rating from the watch, `rateSetFromWatch`), and only for exactly that
 * case: a set never completed, tidied by that Finish itself (its `deleted_at`
 * is the workout's `finished_at`, which only Finish writes), logged before
 * that Finish. It restores what Finish wrongly removed and never edits
 * anything the lifter did. Its exercise comes back too if Finish dropped it
 * for having nothing logged. Every row is stamped now and queued, so the
 * backup moves forward. True when the set was put back; false, writing
 * nothing, otherwise.
 */
export async function reviveTidiedSet(
  setId: string,
  values: { weight_kg: number; reps: number },
  completedAt: string,
): Promise<boolean> {
  if (!Number.isFinite(values.weight_kg) || values.weight_kg < 0) {
    throw new Error(`Cannot log a weight of ${values.weight_kg}kg`);
  }
  if (!Number.isFinite(values.reps) || values.reps < 0) {
    throw new Error(`Cannot log ${values.reps} reps`);
  }
  if (Number.isNaN(Date.parse(completedAt))) throw new Error(`Cannot stamp a set with ${completedAt}`);
  const now = nowIso();

  return db.transaction('rw', db.workouts, db.workout_exercises, db.sets, db.outbox, async () => {
    const set = await db.sets.get(setId);
    if (!set || set.completed || set.deleted_at === null) return false;
    const workoutExercise = await db.workout_exercises.get(set.workout_exercise_id);
    const workout = workoutExercise ? await db.workouts.get(workoutExercise.workout_id) : undefined;
    if (!workoutExercise || !workout || workout.deleted_at !== null || workout.finished_at === null) return false;
    const finishedAt = workout.finished_at;
    // Tidied by Finish, not deleted by the lifter, and done before that Finish.
    if (set.deleted_at !== finishedAt || Date.parse(completedAt) >= Date.parse(finishedAt)) return false;
    if (workoutExercise.deleted_at !== null && workoutExercise.deleted_at !== finishedAt) return false;

    const patch = {
      weight_kg: values.weight_kg,
      reps: Math.round(values.reps),
      completed: true,
      completed_at: new Date(completedAt).toISOString(),
      deleted_at: null,
      updated_at: now,
    };
    await db.sets.update(setId, patch);
    await enqueue('sets', setId, 'put', patch);
    if (workoutExercise.deleted_at !== null) {
      const restored = { deleted_at: null, updated_at: now };
      await db.workout_exercises.update(workoutExercise.id, restored);
      await enqueue('workout_exercises', workoutExercise.id, 'put', restored);
    }
    return true;
  });
}

/**
 * Writes how many reps were left on a set, as answered on the watch on the
 * rest after a lift's last set (`asksForRir` in src/domain/rir.ts). `ratedAt`
 * is when the lifter last picked, on the watch's clock.
 *
 * What became of it comes back rather than a throw, because a throw in the
 * watch's drain is not acknowledged and is tried again for seven days:
 *
 * - `applied`: written to a set done in a workout still open. A later answer
 *   replaces an earlier one, as a second tap on the set sheet would. An
 *   answer from the wrist also replaces an RIR typed on the phone's set sheet
 *   during the same rest: both are the lifter's, and the wrist's is sent
 *   when the lifter moves on, so it is usually the later.
 * - `deferred`: not yet. The workout has not arrived, or the set has not been
 *   logged: its log is still on its way from the wrist (held for Undo,
 *   overtaken by the answer, or carried in a Finish). That includes a set a
 *   Finish on the phone tidied away, which its late log puts back first
 *   (`reviveTidiedSet`). The wrist sends a set's log before its answer, so
 *   it waits an hour at most (`RATING_WAITS_FOR_LOG_MS`): a set still not
 *   done by then was unticked on the phone, and the answer goes with it.
 * - `revived`: written to a set of a workout the phone has finished. This is
 *   a deliberate exception to finished workouts being immutable, the second
 *   beside `reviveTidiedSet` and modelled on it, and it stays exactly this
 *   narrow: the set is done and live, and the answer was given before that
 *   Finish, so it belongs to the session as it was performed and only
 *   reached the phone late. It writes the rating and nothing else: never the
 *   numbers, the tick or anything the lifter logged.
 * - `skipped`: anything else. The workout was thrown away, the set is not in
 *   it, the lifter deleted it, the answer came after a Finish on the phone,
 *   or the set was done again after the answer (unticked on the phone and
 *   logged anew), which is another performance with an answer of its own.
 *
 * Read and written in one transaction, as `completeSetWith` is, so a Finish
 * on the phone comes wholly before the read or wholly after the write.
 */
/** How long an answer from the wrist waits for its set's log before it is let go. */
export const RATING_WAITS_FOR_LOG_MS = 60 * 60 * 1000;

export async function rateSetFromWatch(
  workoutId: string,
  setId: string,
  rir: number,
  ratedAt: string,
): Promise<'applied' | 'revived' | 'deferred' | 'skipped'> {
  if (!RIR_VALUES.some((value) => value === rir)) throw new Error(`Cannot rate a set ${rir} reps in reserve`);
  if (Number.isNaN(Date.parse(ratedAt))) throw new Error(`Cannot rate a set at ${ratedAt}`);
  const now = nowIso();

  return db.transaction('rw', db.workouts, db.workout_exercises, db.sets, db.outbox, async () => {
    const workout = await db.workouts.get(workoutId);
    // Its start has not been applied yet.
    if (!workout) return 'deferred';
    if (workout.deleted_at !== null) return 'skipped';
    const set = await db.sets.get(setId);
    const workoutExercise = set ? await db.workout_exercises.get(set.workout_exercise_id) : undefined;
    if (!set || !workoutExercise || workoutExercise.workout_id !== workoutId) return 'skipped';
    // Done again since the answer was given: unticked on the phone and
    // logged anew, which is another performance. The wrist stamps a set with
    // the time it was logged, on the clock the answer's time comes from.
    if (set.completed && set.completed_at !== null && Date.parse(set.completed_at) > Date.parse(ratedAt)) return 'skipped';
    // Its log is on its way for a little while; after that, it is not coming.
    const waitForLog = Date.parse(now) - Date.parse(ratedAt) < RATING_WAITS_FOR_LOG_MS ? 'deferred' : 'skipped';

    const live = set.deleted_at === null && workoutExercise.deleted_at === null;
    const finishedAt = workout.finished_at;
    let outcome: 'applied' | 'revived';
    if (finishedAt === null) {
      if (!live) return 'skipped';
      if (!set.completed) return waitForLog;
      outcome = 'applied';
    } else {
      if (Date.parse(ratedAt) >= Date.parse(finishedAt)) return 'skipped';
      if (!set.completed) {
        // Tidied away by that Finish, as `reviveTidiedSet` tells it: its log
        // from the wrist will put it back, and then this lands.
        const tidied =
          set.deleted_at === finishedAt &&
          (workoutExercise.deleted_at === null || workoutExercise.deleted_at === finishedAt);
        return tidied ? waitForLog : 'skipped';
      }
      if (!live) return 'skipped';
      outcome = 'revived';
    }

    const patch = { rir, updated_at: now };
    await db.sets.update(setId, patch);
    await enqueue('sets', setId, 'put', patch);
    return outcome;
  });
}

export async function removeSet(setId: string): Promise<void> {
  await assertSetEditable(setId);
  const now = nowIso();
  const children: string[] = [];
  await db.transaction('rw', db.sets, db.outbox, async () => {
    await db.sets.update(setId, { deleted_at: now, updated_at: now });
    // A child set cannot outlive its parent.
    for (const child of await db.sets.toArray()) {
      if (child.parent_set_id === setId && child.deleted_at === null) {
        await db.sets.update(child.id, { deleted_at: now, updated_at: now });
        children.push(child.id);
      }
    }
  });
  await enqueue('sets', setId, 'delete', { deleted_at: now });
  for (const childId of children) await enqueue('sets', childId, 'delete', { deleted_at: now });
}

// ---------------------------------------------------------------------------
// Exercises
// ---------------------------------------------------------------------------

export async function createCustomExercise(
  values: Omit<Exercise, keyof SyncFields | 'id' | 'is_custom' | 'source_id'>,
): Promise<string> {
  const row: Exercise = {
    ...values,
    id: newId(),
    is_custom: true,
    source_id: null,
    ...freshSyncFields(),
  };
  await db.exercises.add(row);
  await enqueue('exercises', row.id, 'put', row);
  return row.id;
}

export async function updateExercise(
  exerciseId: string,
  changes: Partial<Omit<Exercise, keyof SyncFields | 'id'>>,
): Promise<void> {
  const patch = { ...changes, updated_at: nowIso() };
  await db.exercises.update(exerciseId, patch);
  await enqueue('exercises', exerciseId, 'put', patch);
}

// ---------------------------------------------------------------------------
// Routines
// ---------------------------------------------------------------------------

export async function createRoutine(name: string, notes: string | null = null): Promise<string> {
  const row: Routine = {
    id: newId(),
    name,
    notes,
    archived: false,
    generated_from_plan_id: null,
    ...freshSyncFields(),
  };
  await db.routines.add(row);
  await enqueue('routines', row.id, 'put', row);
  return row.id;
}

export async function updateRoutine(
  routineId: string,
  changes: Partial<Pick<Routine, 'name' | 'notes' | 'archived'>>,
): Promise<void> {
  const patch = { ...changes, updated_at: nowIso() };
  await db.routines.update(routineId, patch);
  await enqueue('routines', routineId, 'put', patch);
}

export async function deleteRoutine(routineId: string): Promise<void> {
  const now = nowIso();
  await db.routines.update(routineId, { deleted_at: now, updated_at: now });
  await enqueue('routines', routineId, 'delete', { deleted_at: now });
}

export async function addExerciseToRoutine(
  routineId: string,
  exerciseId: string,
  values: Partial<Omit<RoutineExercise, keyof SyncFields | 'id' | 'routine_id' | 'exercise_id'>> = {},
): Promise<string> {
  const siblings = (await db.routine_exercises.where({ routine_id: routineId }).toArray())
    .filter((re) => re.deleted_at === null);

  const row: RoutineExercise = {
    id: newId(),
    routine_id: routineId,
    exercise_id: exerciseId,
    position: values.position ?? siblings.length,
    superset_group: values.superset_group ?? null,
    technique: values.technique ?? 'straight',
    target_sets: values.target_sets ?? 3,
    rep_range_low: values.rep_range_low ?? 8,
    rep_range_high: values.rep_range_high ?? 12,
    target_rir: values.target_rir ?? null,
    tempo: values.tempo ?? null,
    rest_seconds: values.rest_seconds ?? null,
    ...freshSyncFields(),
  };
  await db.routine_exercises.add(row);
  await enqueue('routine_exercises', row.id, 'put', row);
  return row.id;
}

export async function updateRoutineExercise(
  routineExerciseId: string,
  changes: Partial<Omit<RoutineExercise, keyof SyncFields | 'id' | 'routine_id'>>,
): Promise<void> {
  const patch = { ...changes, updated_at: nowIso() };
  await db.routine_exercises.update(routineExerciseId, patch);
  await enqueue('routine_exercises', routineExerciseId, 'put', patch);
}

export async function removeExerciseFromRoutine(routineExerciseId: string): Promise<void> {
  const now = nowIso();
  await db.routine_exercises.update(routineExerciseId, { deleted_at: now, updated_at: now });
  await enqueue('routine_exercises', routineExerciseId, 'delete', { deleted_at: now });
}

// ---------------------------------------------------------------------------
// Body metrics
//
// The brief: "Bodyweight gets entered manually." One entry per metric per day,
// so weighing in twice in a morning corrects the first rather than adding a
// second point to the trend.
// ---------------------------------------------------------------------------

export async function logBodyMetric(metric: BodyMetricKind, value: number, date: string): Promise<string> {
  if (!(value > 0)) throw new Error('A body measurement has to be more than zero.');

  const sameDay = (await db.body_metrics.where('[metric+date]').equals([metric, date]).toArray()).filter(
    (entry) => entry.deleted_at === null,
  );
  const now = nowIso();

  const [kept, ...extra] = sameDay;
  if (kept) {
    const patch = { value, updated_at: now };
    await db.body_metrics.update(kept.id, patch);
    await enqueue('body_metrics', kept.id, 'put', patch);
    // Two phones can each have logged the day; one entry per day is the rule.
    for (const entry of extra) {
      const tombstone = { deleted_at: now, updated_at: now };
      await db.body_metrics.update(entry.id, tombstone);
      await enqueue('body_metrics', entry.id, 'delete', tombstone);
    }
    return kept.id;
  }

  const row: BodyMetric = {
    id: newId(),
    date,
    metric,
    value,
    unit: metric === 'bodyweight' ? 'kg' : 'cm',
    ...freshSyncFields(),
  };
  await db.body_metrics.add(row);
  await enqueue('body_metrics', row.id, 'put', row);
  return row.id;
}

export async function removeBodyMetric(id: string): Promise<void> {
  const now = nowIso();
  const patch = { deleted_at: now, updated_at: now };
  await db.body_metrics.update(id, patch);
  await enqueue('body_metrics', id, 'delete', patch);
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export async function updateSettings(changes: Partial<Omit<Settings, keyof SyncFields | 'id'>>) {
  const patch = { ...changes, updated_at: nowIso() };
  await db.settings.update(SETTINGS_ID, patch);
  await enqueue('settings', SETTINGS_ID, 'put', patch);
}

/**
 * Moves an exercise up or down within a routine.
 *
 * Positions are rewritten across the whole routine rather than swapped in
 * place, so a list that has drifted out of sequence (through deletions, say)
 * comes back consecutive rather than preserving the gaps.
 */
export async function moveRoutineExercise(
  routineId: string,
  routineExerciseId: string,
  direction: 'up' | 'down',
): Promise<void> {
  const ordered = (await db.routine_exercises.where({ routine_id: routineId }).toArray())
    .filter((re) => re.deleted_at === null)
    .sort((a, b) => a.position - b.position);

  const index = ordered.findIndex((re) => re.id === routineExerciseId);
  if (index === -1) return;
  const target = direction === 'up' ? index - 1 : index + 1;
  if (target < 0 || target >= ordered.length) return;

  const reordered = [...ordered];
  const [moved] = reordered.splice(index, 1);
  reordered.splice(target, 0, moved!);

  const now = nowIso();
  await db.transaction('rw', db.routine_exercises, db.outbox, async () => {
    for (const [position, row] of reordered.entries()) {
      if (row.position === position) continue;
      await db.routine_exercises.update(row.id, { position, updated_at: now });
    }
  });

  for (const [position, row] of reordered.entries()) {
    await enqueue('routine_exercises', row.id, 'put', { position, updated_at: now });
  }
}

// ---------------------------------------------------------------------------
// Plans
// ---------------------------------------------------------------------------

/**
 * Writes a generated plan out as ordinary routines.
 *
 * "Ordinary" is the important word. A generated routine is the same kind of row
 * as one built by hand, so it edits the same way, starts the same way, and
 * copies into `workout_exercises` the same way. Nothing about this feature can
 * reach a finished workout.
 *
 * Rows are built up front and written in one transaction rather than looping
 * through `addExerciseToRoutine`, which would re-query siblings for every
 * exercise — roughly forty round trips for a six-day plan.
 */
/**
 * Spreads training days across the week rather than bunching them, so a
 * four-day block lands Mon/Tue/Thu/Fri rather than Mon-Thu with three days off.
 */
export function defaultTrainingDays(daysPerWeek: number): number[] {
  const patterns: Record<number, number[]> = {
    1: [1],
    2: [1, 4],
    3: [1, 3, 5],
    4: [1, 2, 4, 5],
    5: [1, 2, 3, 5, 6],
    6: [1, 2, 3, 4, 5, 6],
    7: [0, 1, 2, 3, 4, 5, 6],
  };
  return patterns[Math.min(7, Math.max(1, daysPerWeek))] ?? [1, 3, 5];
}

export async function createRoutinesFromPlan(
  plan: GeneratedPlan,
  options: { namePrefix?: string; trainingDays?: number[] } = {},
): Promise<{ planId: string; routineIds: string[] }> {
  const prefix = options.namePrefix ?? `${plan.goal.label} · ${plan.split.label}`;

  const routines: Routine[] = [];
  const routineExercises: RoutineExercise[] = [];

  for (const session of plan.sessions) {
    const routine: Routine = {
      id: newId(),
      name: `${prefix} — ${session.name}`,
      notes: null,
      archived: false,
      generated_from_plan_id: null,
      ...freshSyncFields(),
    };
    routines.push(routine);

    for (const [position, entry] of session.exercises.entries()) {
      routineExercises.push({
        id: newId(),
        routine_id: routine.id,
        exercise_id: entry.exercise.id,
        position,
        superset_group: null,
        technique: 'straight',
        target_sets: entry.prescription.sets,
        rep_range_low: entry.prescription.repLow,
        rep_range_high: entry.prescription.repHigh,
        target_rir: entry.prescription.targetRir,
        tempo: null,
        // Rest follows the lift (`restSecondsFor`), so a generated row has none
        // of its own: a swap or a rotation then rests as the new lift does.
        rest_seconds: null,
        ...freshSyncFields(),
      });
    }
  }

  const planRow: Plan = {
    id: newId(),
    name: prefix,
    goal: plan.goal.profile,
    days_per_week: plan.days,
    block_weeks: DEFAULT_BLOCK_WEEKS,
    current_week: 1,
    started_at: nowIso(),
    routine_ids: routines.map((routine) => routine.id),
    training_days: options.trainingDays ?? defaultTrainingDays(plan.days),
    phase_name: weekModifier(1, DEFAULT_BLOCK_WEEKS).label,
    deload_week: DEFAULT_BLOCK_WEEKS,
    completed_at: null,
    ...freshSyncFields(),
  };

  // Link each routine back, so a routine can say where it came from.
  for (const routine of routines) routine.generated_from_plan_id = planRow.id;

  await db.transaction('rw', db.plans, db.routines, db.routine_exercises, db.outbox, async () => {
    await db.plans.add(planRow);
    await db.routines.bulkAdd(routines);
    if (routineExercises.length > 0) await db.routine_exercises.bulkAdd(routineExercises);
  });

  await enqueue('plans', planRow.id, 'put', planRow);
  for (const routine of routines) await enqueue('routines', routine.id, 'put', routine);
  for (const row of routineExercises) await enqueue('routine_exercises', row.id, 'put', row);

  return { planId: planRow.id, routineIds: routines.map((routine) => routine.id) };
}

/**
 * Hands a plan's rests back to the lift.
 *
 * Before rest followed the lift, the generator wrote one onto every row it
 * made, by goal and role: 3:00 for a muscle-building main lift, 1:15 for an
 * accessory. Left there, those would read as the lifter's own choice and
 * outrank the new rule. So a row still exactly as generated
 * (`roleForPrescription`) loses a rest that generator could have written for
 * its role. Anything else is the lifter's and stays: a rest typed into the
 * routine, or a row added by hand.
 *
 * Routine rows only. A workout keeps the rest it was performed with. Run once
 * per phone, from `useAppInit`; returns how many rows it changed.
 */
export async function clearGeneratedRests(): Promise<number> {
  const goalOf = new Map<string, Goal>();
  for (const plan of await db.plans.toArray()) {
    if (plan.deleted_at !== null) continue;
    for (const routineId of plan.routine_ids) goalOf.set(routineId, plan.goal);
  }
  const routines = (await db.routines.bulkGet([...goalOf.keys()])).filter(
    (routine) => routine !== undefined && routine.deleted_at === null,
  );
  if (routines.length === 0) return 0;

  const rows = await db.routine_exercises
    .where('routine_id')
    .anyOf(routines.map((routine) => routine!.id))
    .toArray();
  const generated = rows.filter((row) => {
    if (row.deleted_at !== null || row.rest_seconds === null) return false;
    const goal = goalOf.get(row.routine_id)!;
    const role = roleForPrescription(goal, row);
    return role !== null && wasGeneratedRest(goal, role, row.rest_seconds);
  });
  if (generated.length === 0) return 0;

  const now = nowIso();
  await db.transaction('rw', db.routine_exercises, db.outbox, async () => {
    for (const row of generated) {
      const patch = { rest_seconds: null, updated_at: now };
      await db.routine_exercises.update(row.id, patch);
      await enqueue('routine_exercises', row.id, 'put', patch);
    }
  });
  return generated.length;
}

// ---------------------------------------------------------------------------
// Block lifecycle
//
// A five-week block is the app's organising idea and it had no ending:
// completed_at was in the schema and nothing ever wrote it, so a finished plan
// sat on the Train screen forever showing "Week 5/5" with every session behind
// it marked missed.
// ---------------------------------------------------------------------------

export async function completePlan(planId: string): Promise<void> {
  const now = nowIso();
  const patch = { completed_at: now, updated_at: now };
  await db.plans.update(planId, patch);
  await enqueue('plans', planId, 'put', patch);
}

/**
 * Closes this block and opens the next one on the same routines.
 *
 * Achieved weights carry forward for free: the progression engine reads an
 * exercise's history across every session ever logged, not per plan, so the
 * first session of block two opens on what block one finished with. That is
 * also why the routines are reused rather than regenerated — a new set of
 * exercise ids would throw away the history that makes the suggestions work.
 * Choosing a different split is what the Plans tab is for.
 *
 * The main lifts stay and the accessories rotate (`rotateAccessories`),
 * unless `rotate` is false, except those in `keep` that are still climbing.
 * A stalled main lift in `rotateMain` becomes another version of itself,
 * whether or not the accessories rotate. A rotated row is repointed in
 * place, as a swap is, so it keeps its place, superset and prescription, and
 * no finished workout can be reached: starting a routine copied it.
 */
export async function startNextBlock(
  planId: string,
  options: { rotate?: boolean; keep?: ReadonlySet<string>; rotateMain?: ReadonlySet<string> } = {},
): Promise<string> {
  const previous = await db.plans.get(planId);
  if (!previous) throw new Error(`Plan ${planId} not found`);

  const rotations = (
    await nextBlockRotation(previous, { keep: options.keep, rotateMain: options.rotateMain })
  ).filter((rotation) => !rotation.kept && (rotation.main || options.rotate !== false));
  const now = nowIso();
  await db.transaction('rw', db.routine_exercises, async () => {
    for (const rotation of rotations) {
      await db.routine_exercises.update(rotation.rowId, { exercise_id: rotation.to.id, updated_at: now });
    }
  });
  for (const rotation of rotations) {
    await enqueue('routine_exercises', rotation.rowId, 'put', { exercise_id: rotation.to.id, updated_at: now });
  }

  const next: Plan = {
    ...previous,
    id: newId(),
    name: `${baseBlockName(previous.name)} (block ${await nextBlockNumber(previous)})`,
    current_week: 1,
    started_at: nowIso(),
    phase_name: weekModifier(1, previous.block_weeks).label,
    completed_at: null,
    ...freshSyncFields(),
  };

  await completePlan(planId);
  await db.plans.add(next);
  await enqueue('plans', next.id, 'put', next);
  return next.id;
}

/**
 * Starts a new session shaped like one you already did.
 *
 * Copies, never references — the same guarantee that protects a routine's
 * history, applied to a workout. Structure comes across; numbers do not. The
 * sets arrive empty so the previous-performance line and the progression
 * suggestion can do their job, exactly as they do for a routine.
 */
export async function repeatWorkout(
  sourceWorkoutId: string,
  options: { gymId?: string | null; readiness?: Readiness | null } = {},
): Promise<string> {
  const source = await db.workouts.get(sourceWorkoutId);
  if (!source) throw new Error(`Workout ${sourceWorkoutId} not found`);

  const sourceExercises = (await db.workout_exercises.where({ workout_id: sourceWorkoutId }).toArray())
    .filter((we) => we.deleted_at === null)
    .sort((a, b) => a.position - b.position);

  const sourceSets = (
    await db.sets.where('workout_exercise_id').anyOf(sourceExercises.map((we) => we.id)).toArray()
  ).filter((set) => set.deleted_at === null);

  const workout: Workout = {
    id: newId(),
    // Kept: it is what lets the progression engine find the prescribed rep
    // range and offer a real suggestion rather than falling back to freestyle.
    routine_id: source.routine_id,
    // Cleared: the calendar marks a slot done by plan week and session index,
    // so carrying them would let today's repeat re-tick Monday's session.
    plan_id: null,
    plan_week: null,
    plan_session_index: null,
    gym_id: options.gymId ?? (await defaultGymId()),
    started_at: nowIso(),
    finished_at: null,
    bodyweight_kg: null,
    readiness: options.readiness ?? null,
    notes: null,
    ...freshSyncFields(),
  };

  // Superset ids are remapped rather than copied: reusing one across two
  // unrelated sessions would make the same id mean two different pairings.
  const groups = new Map<string, string>();

  const copied: WorkoutExercise[] = sourceExercises.map((we, index) => ({
    id: newId(),
    workout_id: workout.id,
    exercise_id: we.exercise_id,
    position: index,
    superset_group:
      we.superset_group === null
        ? null
        : (groups.get(we.superset_group) ??
          (groups.set(we.superset_group, newId()), groups.get(we.superset_group)!)),
    technique: we.technique,
    // Notes are about the day they were written, not about the session shape.
    notes: null,
    rest_seconds: we.rest_seconds,
    tempo: we.tempo,
    ...freshSyncFields(),
  }));

  const plannedSets: WorkoutSet[] = copied.flatMap((we, index) => {
    const sourceId = sourceExercises[index]!.id;
    // How many sets to lay out: the working sets actually completed last time.
    // Warm-ups are regenerated rather than copied, and child sets are attached
    // in the moment rather than planned.
    const performed = sourceSets.filter(
      (set) =>
        set.workout_exercise_id === sourceId &&
        set.parent_set_id === null &&
        set.completed &&
        set.type !== 'warmup',
    ).length;

    const count = Math.max(1, performed);
    const types = schemeSetTypes(we.technique, count);
    return Array.from({ length: count }, (_unused, setIndex) => ({
      id: newId(),
      workout_exercise_id: we.id,
      parent_set_id: null,
      set_index: setIndex,
      type: types[setIndex] ?? ('working' as const),
      weight_kg: 0,
      reps: 0,
      rir: null,
      is_amrap: false,
      completed: false,
      completed_at: null,
      ...freshSyncFields(),
    }));
  });

  await db.transaction('rw', db.workouts, db.workout_exercises, db.sets, db.outbox, async () => {
    await db.workouts.add(workout);
    if (copied.length > 0) await db.workout_exercises.bulkAdd(copied);
    if (plannedSets.length > 0) await db.sets.bulkAdd(plannedSets);
  });

  await enqueue('workouts', workout.id, 'put', workout);
  for (const row of copied) await enqueue('workout_exercises', row.id, 'put', row);
  for (const row of plannedSets) await enqueue('sets', row.id, 'put', row);

  return workout.id;
}

export type SwapOutcome = 'replaced' | 'appended';

/**
 * How far a swap reaches. `workout` is today only; `routine` is every future
 * run of this session; `plan` is every session of the running block that has
 * the exercise. None of them reaches a workout already performed.
 */
export type SwapScope = 'workout' | 'routine' | 'plan';

export interface SwapResult {
  outcome: SwapOutcome;
  /** The row now carrying the replacement — a new one when sets were kept. */
  workoutExerciseId: string;
}

/**
 * Swaps an exercise mid-session, for when the rack is taken.
 *
 * The important part is what happens to sets already logged. Repointing a row
 * that holds a completed 100kg bench press would file that set in history as a
 * 100kg dumbbell press: a personal record you never set, and a previous
 * performance figure you cannot beat because you never hit it.
 *
 * So work already done stays attached to the lift that produced it, and the
 * replacement is inserted below it carrying whatever was left to do. The session
 * ends up showing both, which is what actually happened.
 */
export async function swapWorkoutExercise(
  workoutExerciseId: string,
  newExerciseId: string,
  options: { scope?: SwapScope } = {},
): Promise<SwapResult> {
  const current = await db.workout_exercises.get(workoutExerciseId);
  if (!current) throw new Error(`Workout exercise ${workoutExerciseId} not found`);
  await assertWorkoutEditable(current.workout_id);

  if (current.exercise_id === newExerciseId) {
    return { outcome: 'replaced', workoutExerciseId };
  }

  const sets = (await db.sets.where({ workout_exercise_id: workoutExerciseId }).toArray()).filter(
    (set) => set.deleted_at === null,
  );
  const completed = sets.filter((set) => set.completed);
  const pending = sets.filter((set) => !set.completed);
  const now = nowIso();

  // Nothing performed yet, so nothing to protect: repoint the row and keep the
  // sets that were planned for it.
  if (completed.length === 0) {
    await db.workout_exercises.update(workoutExerciseId, {
      exercise_id: newExerciseId,
      updated_at: now,
    });
    await enqueue('workout_exercises', workoutExerciseId, 'put', {
      exercise_id: newExerciseId,
      updated_at: now,
    });
    await keepSwap(current, newExerciseId, options.scope ?? 'workout');
    return { outcome: 'replaced', workoutExerciseId };
  }

  const replacement: WorkoutExercise = {
    id: newId(),
    workout_id: current.workout_id,
    exercise_id: newExerciseId,
    position: current.position + 1,
    superset_group: current.superset_group,
    technique: current.technique,
    // The replacement stands in the same slot, so it inherits its prescription.
    rest_seconds: current.rest_seconds,
    tempo: current.tempo,
    notes: null,
    ...freshSyncFields(),
  };

  // Carry across what was left to do, at least one row to type into.
  const carried = Math.max(1, pending.length);
  const plannedSets: WorkoutSet[] = Array.from({ length: carried }, (_unused, index) => ({
    id: newId(),
    workout_exercise_id: replacement.id,
    parent_set_id: null,
    set_index: index,
    type: 'working' as const,
    weight_kg: 0,
    reps: 0,
    rir: pending[index]?.rir ?? null,
    is_amrap: false,
    completed: false,
    completed_at: null,
    ...freshSyncFields(),
  }));

  const siblings = (await db.workout_exercises.where({ workout_id: current.workout_id }).toArray())
    .filter((we) => we.deleted_at === null && we.position > current.position);

  await db.transaction('rw', db.workout_exercises, db.sets, db.outbox, async () => {
    // Sets never started are not history; drop them so the finished session does
    // not show empty rows against a lift that was abandoned.
    for (const set of pending) {
      await db.sets.update(set.id, { deleted_at: now, updated_at: now });
    }
    for (const sibling of siblings) {
      await db.workout_exercises.update(sibling.id, { position: sibling.position + 1, updated_at: now });
    }
    await db.workout_exercises.add(replacement);
    await db.sets.bulkAdd(plannedSets);
  });

  for (const set of pending) await enqueue('sets', set.id, 'delete', { deleted_at: now });
  for (const sibling of siblings) {
    await enqueue('workout_exercises', sibling.id, 'put', { position: sibling.position + 1 });
  }
  await enqueue('workout_exercises', replacement.id, 'put', replacement);
  for (const set of plannedSets) await enqueue('sets', set.id, 'put', set);

  await keepSwap(current, newExerciseId, options.scope ?? 'workout');

  return { outcome: 'appended', workoutExerciseId: replacement.id };
}

/**
 * Keeps a mid-session swap for next time, as far as the scope says.
 *
 * Safe to offer because starting a routine COPIES it: editing the routine now
 * cannot reach into a session already performed, whatever it says about the
 * next one.
 */
async function keepSwap(original: WorkoutExercise, newExerciseId: string, scope: SwapScope): Promise<void> {
  if (scope === 'workout') return;

  const workout = await db.workouts.get(original.workout_id);
  if (!workout?.routine_id) return;

  if (scope === 'plan') {
    const plan = await runningPlanFor(workout.routine_id);
    const from = await db.exercises.get(original.exercise_id);
    if (plan && from) {
      await swapAcrossPlan(plan, from, newExerciseId);
      return;
    }
  }
  await replaceExerciseInRoutines([workout.routine_id], original.exercise_id, newExerciseId);
}

/**
 * Swaps one exercise for another wherever it appears in these routines.
 *
 * Routine tables only, so a swap takes effect from the next session: starting
 * a routine copies it, and nothing written here can reach a workout already
 * performed. The replacement takes the row over — its place in the order, its
 * superset and its prescription — because the sets, reps, rest and RIR were
 * written for that slot in the session, not for the lift.
 *
 * Returns how many routines changed.
 */
export async function replaceExerciseInRoutines(
  routineIds: readonly string[],
  fromExerciseId: string,
  toExerciseId: string,
): Promise<number> {
  if (fromExerciseId === toExerciseId || routineIds.length === 0) return 0;

  const rows = (await db.routine_exercises.where('routine_id').anyOf([...routineIds]).toArray()).filter(
    (row) => row.deleted_at === null && row.exercise_id === fromExerciseId,
  );
  if (rows.length === 0) return 0;

  const now = nowIso();
  await db.transaction('rw', db.routine_exercises, async () => {
    for (const row of rows) {
      await db.routine_exercises.update(row.id, { exercise_id: toExerciseId, updated_at: now });
    }
  });
  for (const row of rows) {
    await enqueue('routine_exercises', row.id, 'put', { exercise_id: toExerciseId, updated_at: now });
  }
  return new Set(rows.map((row) => row.routine_id)).size;
}

/**
 * Swaps an exercise in a routine — this one row — or, with `plan`, across the
 * running block: in every session, the same exercise or that session's version
 * of the same lift (`planSwapTargets`). "No deadlifts" is a decision about the
 * plan, not about Monday, and it means the Romanian on Thursday too.
 *
 * A routine that is in no running block has nowhere further to reach, so
 * `plan` falls back to the row. Returns how many routines changed.
 */
export async function swapRoutineExercise(
  routineExerciseId: string,
  toExerciseId: string,
  options: { scope?: 'routine' | 'plan' } = {},
): Promise<number> {
  const row = await db.routine_exercises.get(routineExerciseId);
  if (!row || row.deleted_at !== null) throw new Error(`Routine exercise ${routineExerciseId} not found`);
  if (row.exercise_id === toExerciseId) return 0;

  if (options.scope === 'plan') {
    const plan = await runningPlanFor(row.routine_id);
    const from = await db.exercises.get(row.exercise_id);
    if (plan && from) return swapAcrossPlan(plan, from, toExerciseId, row);
  }

  await updateRoutineExercise(routineExerciseId, { exercise_id: toExerciseId });
  return 1;
}

/**
 * The plan-wide swap, written to routine rows only. `tapped` is the row the
 * swap was started from, which is the one to change in its own session even
 * if that session happens to hold the exercise twice.
 */
async function swapAcrossPlan(
  plan: Plan,
  from: Exercise,
  toExerciseId: string,
  tapped?: RoutineExercise,
): Promise<number> {
  const rows = (await db.routine_exercises.where('routine_id').anyOf(plan.routine_ids).toArray()).filter(
    (row) => row.deleted_at === null,
  );
  const exercises = await db.exercises.bulkGet([...new Set(rows.map((row) => row.exercise_id))]);
  const byId = new Map(exercises.filter(Boolean).map((exercise) => [exercise!.id, exercise!]));

  const sessions = plan.routine_ids.map((routineId) =>
    rows
      .filter((row) => row.routine_id === routineId)
      .sort((a, b) => a.position - b.position)
      .flatMap((row) => {
        const exercise = byId.get(row.exercise_id);
        return exercise ? [{ row, exercise }] : [];
      }),
  );

  const targets = planSwapTargets(sessions, from)
    .map(({ sessionIndex, item }) =>
      tapped && plan.routine_ids[sessionIndex] === tapped.routine_id ? tapped : item.row,
    )
    .filter((row) => row.exercise_id !== toExerciseId);

  const now = nowIso();
  await db.transaction('rw', db.routine_exercises, async () => {
    for (const row of targets) {
      await db.routine_exercises.update(row.id, { exercise_id: toExerciseId, updated_at: now });
    }
  });
  for (const row of targets) {
    await enqueue('routine_exercises', row.id, 'put', { exercise_id: toExerciseId, updated_at: now });
  }
  return targets.length;
}

// ---------------------------------------------------------------------------
// Gyms
//
// What equipment you actually have is load-bearing: plans are filled from it,
// swap suggestions are filtered by it, and the progression engine rounds weights
// to the plates it lists. Until there was a screen for this, every gym claimed to
// own everything and none of that could do its job.
// ---------------------------------------------------------------------------

export const DEFAULT_BAR_WEIGHTS = [20, 15, 10];
export const DEFAULT_PLATES = [25, 20, 15, 10, 5, 2.5, 1.25];

export async function createGym(
  name: string,
  values: Partial<Pick<Gym, 'equipment_available' | 'bar_weights' | 'plates_available' | 'is_default'>> = {},
): Promise<string> {
  const existing = (await db.gyms.toArray()).filter((gym) => gym.deleted_at === null);

  const row: Gym = {
    id: newId(),
    name,
    // A new gym starts empty rather than fully equipped: ticking what you have
    // is quicker and more accurate than un-ticking what you have not.
    equipment_available: values.equipment_available ?? ['bodyweight'],
    bar_weights: values.bar_weights ?? DEFAULT_BAR_WEIGHTS,
    plates_available: values.plates_available ?? DEFAULT_PLATES,
    is_default: values.is_default ?? existing.length === 0,
    ...freshSyncFields(),
  };

  await db.gyms.add(row);
  await enqueue('gyms', row.id, 'put', row);
  if (row.is_default) await setDefaultGym(row.id);
  return row.id;
}

export async function updateGym(
  gymId: string,
  changes: Partial<Pick<Gym, 'name' | 'equipment_available' | 'bar_weights' | 'plates_available'>>,
): Promise<void> {
  const patch = { ...changes, updated_at: nowIso() };
  await db.gyms.update(gymId, patch);
  await enqueue('gyms', gymId, 'put', patch);
}

/** Exactly one gym is the default, so this clears the others in the same pass. */
export async function setDefaultGym(gymId: string): Promise<void> {
  const now = nowIso();
  const gyms = (await db.gyms.toArray()).filter((gym) => gym.deleted_at === null);

  await db.transaction('rw', db.gyms, db.settings, db.outbox, async () => {
    for (const gym of gyms) {
      const shouldBeDefault = gym.id === gymId;
      if (gym.is_default === shouldBeDefault) continue;
      await db.gyms.update(gym.id, { is_default: shouldBeDefault, updated_at: now });
    }
    await db.settings.update(SETTINGS_ID, { default_gym_id: gymId, updated_at: now });
  });

  for (const gym of gyms) {
    await enqueue('gyms', gym.id, 'put', { is_default: gym.id === gymId, updated_at: now });
  }
  await enqueue('settings', SETTINGS_ID, 'put', { default_gym_id: gymId, updated_at: now });
}

export class LastGymError extends Error {
  constructor() {
    super('You need at least one gym — plans and weight suggestions are built from its equipment.');
    this.name = 'LastGymError';
  }
}

export async function deleteGym(gymId: string): Promise<void> {
  const live = (await db.gyms.toArray()).filter((gym) => gym.deleted_at === null);
  const remaining = live.filter((gym) => gym.id !== gymId);
  // Deleting the last one would leave plans and plate rounding with nothing to
  // work from, so it is refused rather than silently degraded.
  if (remaining.length === 0) throw new LastGymError();

  const settings = await db.settings.get(SETTINGS_ID);
  const wasDefault =
    (live.find((gym) => gym.id === gymId)?.is_default ?? false) ||
    settings?.default_gym_id === gymId;

  const now = nowIso();
  // is_default is cleared as part of the delete. A tombstone that still claims
  // to be the default would win the fallback in defaultGymId the moment a pull
  // brought it back, so the flag goes down with the row.
  const patch = { deleted_at: now, is_default: false, updated_at: now };
  await db.gyms.update(gymId, patch);
  await enqueue('gyms', gymId, 'delete', patch);

  if (wasDefault) await setDefaultGym(remaining[0]!.id);
}

/** The gym a new session should be recorded against. */
export async function defaultGymId(): Promise<string | null> {
  return (await defaultGym())?.id ?? null;
}
