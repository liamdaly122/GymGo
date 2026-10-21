/**
 * Rotating the accessories when a block ends, and a stalled main lift when
 * the lifter asks.
 *
 * The brief: "At the end of a block, keep the main lifts and rotate the
 * accessories." The main lifts stay because they are what the block was
 * measuring, and their history is what the next block's suggestions start
 * from. The accessories are the isolation and core work hung off the end of
 * each session, and they are what goes stale.
 *
 * Which rows are accessories is read off their prescription
 * (`roleForPrescription`), since no column records it. Anything the lifter
 * added or re-prescribed by hand reads as no role at all, and stays.
 *
 * A replacement is another version of the same lift where the gym has one: a
 * lateral raise on a cable instead of dumbbells, a seated leg curl instead of
 * a lying one. The family keeps the job — the dataset files lateral, front and
 * rear delt raises all under "shoulders", and a leg extension and a hip
 * adduction both under "quadriceps", so the muscle alone would rotate a rear
 * delt fly into a front raise. Only a lift with no family, and core work, may
 * become a different exercise. A lift with nothing to rotate to stays put
 * rather than becoming the wrong thing.
 *
 * Ranked as a swap is (`exerciseAlternatives`): staples first, then the
 * closest match in kit and muscles. Last block's accessories are kept out
 * wherever the gym allows, and so is anything already rotated in elsewhere
 * that week, so the week genuinely changes rather than trading the same lifts
 * between sessions.
 *
 * How each lift has been going decides what else may happen (`liftTrend`).
 * A stalled accessory rotates: a new lift is the way out of a stall that a
 * whole block could not break. One still climbing rotates too, unless the
 * lifter keeps it, since it is still doing its job. A main lift that stalled
 * is offered another version of itself, and changes only if the lifter turns
 * it on: the main lifts are what the block measures, and a new version starts
 * its history again.
 *
 * Pure. The database layer supplies the rows and applies the result, and the
 * replacement takes each row over, prescription and all, as a swap does.
 */
import type { Exercise } from '@/db/schema';
import type { Equipment, Goal } from '../types';
import type { LiftTrend } from '../progression';
import { exerciseAlternatives, liftFamily } from '../search';
import { roleForPrescription } from './prescribe';

/** One routine row, with the exercise in it. */
export interface RotationRow {
  id: string;
  exercise: Exercise;
  rep_range_low: number;
  rep_range_high: number;
  target_rir: number | null;
}

export interface Rotation {
  rowId: string;
  /** Which of the plan's sessions the row belongs to. */
  sessionIndex: number;
  from: Exercise;
  /**
   * What it rotates to. For an accessory the lifter keeps, the lift it keeps;
   * for a stalled main lift left off, the version it would become.
   */
  to: Exercise;
  /** How the outgoing lift has been going, when the caller knows. */
  trend: LiftTrend | null;
  /**
   * Nothing changes: an accessory still climbing that the lifter keeps, or a
   * stalled main lift they have not turned on.
   */
  kept: boolean;
  /** A main lift, listed only because it stalled, offered another version of itself. */
  main: boolean;
}

/** Deep enough that a few exclusions cannot empty the list. */
const CANDIDATES = 60;

/**
 * The accessories to change for the next block, session by session, and the
 * versions offered to main lifts that stalled.
 *
 * `sessions` holds each of the plan's routines as its rows in session order.
 * `equipment` is the gym's: null or empty means "assume everything", as when
 * a plan is built. `avoidFamilies` are lifts the lifter ruled out in the
 * builder, which a rotation must not bring in. `trends` says how each lift
 * has been going, by exercise id. `keep` names the accessories the lifter
 * wants to keep, of which only one still climbing stays, and `rotateMain`
 * the stalled main lifts they turned on; either way the row is listed, with
 * `kept` set while nothing changes. An accessory missing from the result
 * stays as it is, and so does every main lift that did not stall.
 */
export function rotateAccessories(
  profile: Goal,
  sessions: readonly (readonly RotationRow[])[],
  exercises: Exercise[],
  options: {
    equipment?: Equipment[] | null;
    avoidFamilies?: readonly string[];
    trends?: ReadonlyMap<string, LiftTrend | null>;
    keep?: ReadonlySet<string>;
    rotateMain?: ReadonlySet<string>;
  } = {},
): Rotation[] {
  const roleOf = (row: RotationRow) => roleForPrescription(profile, row);
  const isAccessory = (row: RotationRow) => roleOf(row) === 'accessory';
  const trendOf = (row: RotationRow) => options.trends?.get(row.exercise.id) ?? null;
  const kept = (row: RotationRow) => options.keep?.has(row.id) === true && trendOf(row)?.climbing === true;
  // A main lift the plan wrote, not one added by hand, that stalled.
  const stalledMain = (row: RotationRow) => roleOf(row) !== null && !isAccessory(row) && trendOf(row)?.stalled === true;
  const avoided = new Set(options.avoidFamilies ?? []);
  const allowed = avoided.size === 0
    ? exercises
    : exercises.filter((exercise) => !avoided.has(liftFamily(exercise.name) ?? ''));
  const alternativesFor = (exercise: Exercise) =>
    exerciseAlternatives(exercise, allowed, { availableEquipment: options.equipment ?? null, limit: CANDIDATES });

  // Everything the plan holds now, and last block's accessories, the whole week of them.
  const inPlan = new Set(sessions.flatMap((rows) => rows.map((row) => row.exercise.id)));
  const outgoing = new Set(
    sessions.flatMap((rows) => rows.filter(isAccessory).map((row) => row.exercise.id)),
  );
  const rotatedIn = new Set<string>();
  const rotations: Rotation[] = [];
  // The stalled main lifts turned on, by row, and what each becomes.
  const mainTo = new Map<string, Exercise>();

  // Stalled main lifts first, from the plan as it stands, so the version each
  // is offered is the same whether the accessories rotate or stay. Another
  // version of the same lift only, never a different lift, and on the same
  // kit where the gym has one: a barbell main lift stays as fine to load.
  sessions.forEach((rows, sessionIndex) => {
    const inSession = new Set(rows.map((row) => row.exercise.id));
    for (const row of rows) {
      if (!stalledMain(row)) continue;
      const current = row.exercise;
      const { variations } = alternativesFor(current);
      const sameKit = (candidate: Exercise) => candidate.equipment === current.equipment;
      // Nothing the plan holds, then nothing this session holds.
      const fresh = (candidate: Exercise) => !inPlan.has(candidate.id) && !rotatedIn.has(candidate.id);
      const thin = (candidate: Exercise) => !inSession.has(candidate.id) && !rotatedIn.has(candidate.id);
      const next =
        variations.find((candidate) => fresh(candidate) && sameKit(candidate)) ??
        variations.find(fresh) ??
        variations.find((candidate) => thin(candidate) && sameKit(candidate)) ??
        variations.find(thin);
      if (!next) continue;

      const on = options.rotateMain?.has(row.id) === true;
      if (on) {
        inSession.add(next.id);
        rotatedIn.add(next.id);
        mainTo.set(row.id, next);
      }
      rotations.push({ rowId: row.id, sessionIndex, from: current, to: next, trend: trendOf(row), kept: !on, main: true });
    }
  });

  sessions.forEach((rows, sessionIndex) => {
    const accessories = rows.filter((row) => isAccessory(row) && !kept(row));
    // Never the same lift twice in one session: what stays, and what has come in.
    const inSession = new Set(
      rows.filter((row) => !accessories.includes(row)).map((row) => (mainTo.get(row.id) ?? row.exercise).id),
    );

    rows.forEach((row) => {
      if (!isAccessory(row)) return;
      const current = row.exercise;
      if (kept(row)) {
        rotations.push({ rowId: row.id, sessionIndex, from: current, to: current, trend: trendOf(row), kept: true, main: false });
        return;
      }
      const index = accessories.indexOf(row);
      const alternatives = alternativesFor(current);
      const looseJob = liftFamily(current.name) === null || current.movement_pattern === 'core';

      // Lifts this session still holds, so two accessories do not just trade places.
      const stillHere = new Set(accessories.slice(index + 1).map((later) => later.exercise.id));
      const fresh = (candidate: Exercise) =>
        !inSession.has(candidate.id) && !outgoing.has(candidate.id) && !rotatedIn.has(candidate.id);
      // A thin gym: anything but this lift, even one from last week.
      const thin = (candidate: Exercise) =>
        !inSession.has(candidate.id) && !stillHere.has(candidate.id) && candidate.id !== current.id;

      const next =
        alternatives.variations.find(fresh) ??
        alternatives.variations.find(thin) ??
        (looseJob ? (alternatives.different.find(fresh) ?? alternatives.different.find(thin)) : undefined) ??
        current;

      inSession.add(next.id);
      if (next.id === current.id) return;
      rotatedIn.add(next.id);
      rotations.push({ rowId: row.id, sessionIndex, from: current, to: next, trend: trendOf(row), kept: false, main: false });
    });
  });

  return rotations;
}
