import { describe, expect, it } from 'vitest';
import seedData from '@/db/seed.data.json';
import type { Exercise } from '@/db/schema';
import type { Equipment, Goal } from '../types';
import { SPLITS } from './splits';
import { buildPlan, type GeneratedPlan } from './plan';
import { prescribe, roleForPrescription } from './prescribe';
import { liftFamily } from '../search';
import { rotateAccessories, type Rotation, type RotationRow } from './rotation';
import type { LiftTrend } from '../progression';

/** The real seeded library, with the sync fields the app stamps on insert. */
const EXERCISES: Exercise[] = (seedData as unknown as Array<Record<string, unknown>>).map(
  (row) =>
    ({
      ...row,
      user_id: null,
      created_at: '2026-08-01T00:00:00.000Z',
      updated_at: '2026-08-01T00:00:00.000Z',
      deleted_at: null,
    }) as Exercise,
);

const COMMERCIAL: Equipment[] = [
  'barbell', 'dumbbell', 'kettlebell', 'cable', 'machine',
  'bands', 'bodyweight', 'ez_bar', 'exercise_ball', 'medicine_ball', 'other',
];
const DUMBBELL_HOME: Equipment[] = ['dumbbell', 'bodyweight'];

const byName = (name: string) => {
  const exercise = EXERCISES.find((candidate) => candidate.name === name);
  if (!exercise) throw new Error(`No exercise called ${name}`);
  return exercise;
};

/** A generated plan's sessions as the rows `createRoutinesFromPlan` writes. */
function rowsOf(plan: GeneratedPlan): RotationRow[][] {
  return plan.sessions.map((session) =>
    session.exercises.map((entry, position) => ({
      id: `${session.dayIndex}:${position}`,
      exercise: entry.exercise,
      rep_range_low: entry.prescription.repLow,
      rep_range_high: entry.prescription.repHigh,
      target_rir: entry.prescription.targetRir,
    })),
  );
}

/** The rows after a rotation is applied, as the next block would hold them. */
function applied(rows: RotationRow[][], rotations: Rotation[]): RotationRow[][] {
  const to = new Map(rotations.map((rotation) => [rotation.rowId, rotation.to]));
  return rows.map((session) => session.map((row) => ({ ...row, exercise: to.get(row.id) ?? row.exercise })));
}

const roleOf = (plan: GeneratedPlan, rowId: string) => {
  const [day, position] = rowId.split(':').map(Number);
  return plan.sessions[day!]!.exercises[position!]!.slot.role;
};

describe('reading a row’s role off its prescription', () => {
  it('reads back every role the generator writes, for every goal', () => {
    for (const profile of ['hypertrophy', 'strength', 'general'] as Goal[]) {
      for (const role of ['primary', 'secondary', 'accessory'] as const) {
        const written = prescribe(profile, role);
        const row = {
          rep_range_low: written.repLow,
          rep_range_high: written.repHigh,
          target_rir: written.targetRir,
        };
        expect(roleForPrescription(profile, row), `${profile} ${role}`).toBe(role);
      }
    }
  });

  /**
   * What the lifter chose is theirs. A row added by hand has no RIR target,
   * and one re-prescribed no longer matches: neither may be read as an
   * accessory, or the next block would rotate it away.
   */
  it('reads no role into a row added or changed by hand', () => {
    const byHand = { rep_range_low: 8, rep_range_high: 12, target_rir: null };
    for (const profile of ['hypertrophy', 'strength', 'general'] as Goal[]) {
      expect(roleForPrescription(profile, byHand)).toBeNull();
    }
    expect(roleForPrescription('hypertrophy', { rep_range_low: 12, rep_range_high: 20, target_rir: 1 })).toBeNull();
    expect(roleForPrescription('hypertrophy', { rep_range_low: 10, rep_range_high: 15, target_rir: 2 })).toBeNull();
  });
});

describe('rotating the accessories for the next block', () => {
  const upperLower = buildPlan(
    { goalId: 'build_muscle', splitId: 'upper_lower', days: 4 },
    EXERCISES,
    { equipment: COMMERCIAL },
  );

  it('keeps every main lift and changes every accessory at a commercial gym', () => {
    const rows = rowsOf(upperLower);
    const rotations = rotateAccessories('hypertrophy', rows, EXERCISES, { equipment: COMMERCIAL });

    const rotated = new Set(rotations.map((rotation) => rotation.rowId));
    for (const row of rows.flat()) {
      const role = roleOf(upperLower, row.id);
      if (role === 'accessory') expect(rotated.has(row.id), `${row.exercise.name} should rotate`).toBe(true);
      else expect(rotated.has(row.id), `${row.exercise.name} is a ${role} lift and must stay`).toBe(false);
    }
    expect(rotations.length).toBeGreaterThan(0);
  });

  /**
   * The family keeps the job: the dataset files lateral, front and rear delt
   * raises all under shoulders, and leg extensions with hip adductions under
   * quadriceps, so the muscle alone would rotate a rear delt fly into a front
   * raise.
   */
  it('replaces each accessory with another version of the same lift', () => {
    for (const split of SPLITS) {
      for (const days of split.daysSupported) {
        const plan = buildPlan({ goalId: 'build_muscle', splitId: split.id, days }, EXERCISES, {
          equipment: COMMERCIAL,
        });
        for (const { from, to } of rotateAccessories('hypertrophy', rowsOf(plan), EXERCISES, {
          equipment: COMMERCIAL,
        })) {
          expect(to.id).not.toBe(from.id);
          const family = liftFamily(from.name);
          if (family !== null && from.movement_pattern !== 'core') {
            expect(liftFamily(to.name), `${from.name} → ${to.name}`).toBe(family);
          } else if (from.movement_pattern === 'isolation') {
            expect(to.primary_muscle, `${from.name} → ${to.name}`).toBe(from.primary_muscle);
          }
        }
      }
    }
  });

  it('keeps a lift with no other version rather than swapping in the wrong thing', () => {
    const extension = byName('Leg Extensions');
    const adduction = byName('Cable Hip Adduction');
    const accessory = prescribe('hypertrophy', 'accessory');
    const rows: RotationRow[][] = [[
      { id: 'quads', exercise: extension, rep_range_low: accessory.repLow, rep_range_high: accessory.repHigh, target_rir: accessory.targetRir },
    ]];
    // Filed under quadriceps too, and not the same job at all.
    expect(rotateAccessories('hypertrophy', rows, [extension, adduction])).toEqual([]);
  });

  it('brings in new lifts rather than trading last block’s between sessions', () => {
    const rows = rowsOf(upperLower);
    const outgoing = new Set(
      rows.flat().filter((row) => roleOf(upperLower, row.id) === 'accessory').map((row) => row.exercise.id),
    );
    const rotations = rotateAccessories('hypertrophy', rows, EXERCISES, { equipment: COMMERCIAL });
    for (const { to } of rotations) {
      expect(outgoing.has(to.id), `${to.name} was already an accessory last block`).toBe(false);
    }
  });

  it('never puts one lift into a session twice', () => {
    for (const split of SPLITS) {
      for (const days of split.daysSupported) {
        for (const equipment of [COMMERCIAL, DUMBBELL_HOME]) {
          const plan = buildPlan({ goalId: 'build_muscle', splitId: split.id, days }, EXERCISES, { equipment });
          const next = applied(
            rowsOf(plan),
            rotateAccessories('hypertrophy', rowsOf(plan), EXERCISES, { equipment }),
          );
          for (const session of next) {
            const ids = session.map((row) => row.exercise.id);
            expect(new Set(ids).size, `${split.label} ${days}d: ${session.map((r) => r.exercise.name)}`).toBe(ids.length);
          }
        }
      }
    }
  });

  it('only reaches for kit the gym has', () => {
    const plan = buildPlan({ goalId: 'build_muscle', splitId: 'full_body', days: 3 }, EXERCISES, {
      equipment: DUMBBELL_HOME,
    });
    const rotations = rotateAccessories('hypertrophy', rowsOf(plan), EXERCISES, { equipment: DUMBBELL_HOME });
    for (const { to } of rotations) expect(DUMBBELL_HOME).toContain(to.equipment);
  });

  it('rotates the same way every time for the same block', () => {
    const rows = rowsOf(upperLower);
    const first = rotateAccessories('hypertrophy', rows, EXERCISES, { equipment: COMMERCIAL });
    const again = rotateAccessories('hypertrophy', rows, EXERCISES, { equipment: COMMERCIAL });
    expect(again.map((rotation) => [rotation.rowId, rotation.to.id])).toEqual(
      first.map((rotation) => [rotation.rowId, rotation.to.id]),
    );
  });

  it('keeps rotating block after block', () => {
    const blockOne = rowsOf(upperLower);
    const blockTwo = applied(
      blockOne,
      rotateAccessories('hypertrophy', blockOne, EXERCISES, { equipment: COMMERCIAL }),
    );
    const third = rotateAccessories('hypertrophy', blockTwo, EXERCISES, { equipment: COMMERCIAL });
    const accessories = blockTwo.flat().filter((row) => roleOf(upperLower, row.id) === 'accessory');
    expect(third.map((rotation) => rotation.rowId).sort()).toEqual(accessories.map((row) => row.id).sort());
  });

  it('leaves a lift the lifter added by hand alone, and rotates nothing into it', () => {
    const curl = byName('Barbell Curl');
    const rows = rowsOf(upperLower);
    // Upper A, with a curl added by hand at the end: no RIR target.
    rows[0] = [
      ...rows[0]!,
      { id: 'by-hand', exercise: curl, rep_range_low: 8, rep_range_high: 12, target_rir: null },
    ];
    const rotations = rotateAccessories('hypertrophy', rows, EXERCISES, { equipment: COMMERCIAL });

    expect(rotations.some((rotation) => rotation.rowId === 'by-hand')).toBe(false);
    const upperA = applied(rows, rotations)[0]!;
    expect(upperA.filter((row) => row.exercise.id === curl.id)).toHaveLength(1);
  });

  it('leaves an accessory alone when the gym has nothing else for it', () => {
    const calf = byName('Standing Calf Raises');
    const squat = byName('Barbell Squat');
    const accessory = prescribe('hypertrophy', 'accessory');
    const primary = prescribe('hypertrophy', 'primary');
    const rows: RotationRow[][] = [
      [
        { id: 'squat', exercise: squat, rep_range_low: primary.repLow, rep_range_high: primary.repHigh, target_rir: primary.targetRir },
        { id: 'calf', exercise: calf, rep_range_low: accessory.repLow, rep_range_high: accessory.repHigh, target_rir: accessory.targetRir },
      ],
    ];
    // A library with one calf raise in it.
    const rotations = rotateAccessories('hypertrophy', rows, [squat, calf]);
    expect(rotations).toEqual([]);
  });
});

/**
 * How each accessory has been going decides whether it may stay. A stalled
 * one rotates, since a new lift is the way out of a stall a whole block could
 * not break; one still climbing rotates too unless the lifter keeps it.
 */
describe('stalled and climbing accessories at the end of a block', () => {
  const upperLower = buildPlan(
    { goalId: 'build_muscle', splitId: 'upper_lower', days: 4 },
    EXERCISES,
    { equipment: COMMERCIAL },
  );
  const rows = rowsOf(upperLower);
  const accessories = rows.flat().filter((row) => roleOf(upperLower, row.id) === 'accessory');
  const STALLED: LiftTrend = { mark: { weight_kg: 20, reps: 12 }, sessions: 3, stalled: true, climbing: false };
  const CLIMBING: LiftTrend = { mark: { weight_kg: 22.5, reps: 11 }, sessions: 1, stalled: false, climbing: true };
  const HOLDING: LiftTrend = { mark: { weight_kg: 20, reps: 12 }, sessions: 2, stalled: false, climbing: false };

  const [stalled, climbing, holding] = accessories;
  const trends = new Map<string, LiftTrend | null>([
    [stalled!.exercise.id, STALLED],
    [climbing!.exercise.id, CLIMBING],
    [holding!.exercise.id, HOLDING],
  ]);
  const rotate = (keep: string[]) =>
    rotateAccessories('hypertrophy', rows, EXERCISES, { equipment: COMMERCIAL, trends, keep: new Set(keep) });

  it('says how each outgoing lift was going, and rotates them all by default', () => {
    const rotations = rotate([]);
    const byRow = new Map(rotations.map((rotation) => [rotation.rowId, rotation]));
    expect(byRow.get(stalled!.id)).toMatchObject({ trend: STALLED, kept: false });
    expect(byRow.get(climbing!.id)).toMatchObject({ trend: CLIMBING, kept: false });
    expect(byRow.get(holding!.id)).toMatchObject({ trend: HOLDING, kept: false });
    expect(rotations.every((rotation) => !rotation.kept && rotation.to.id !== rotation.from.id)).toBe(true);
  });

  it('keeps one still climbing when the lifter asks', () => {
    const kept = rotate([climbing!.id]).find((rotation) => rotation.rowId === climbing!.id);
    expect(kept).toMatchObject({ kept: true, trend: CLIMBING });
    expect(kept!.to.id).toBe(climbing!.exercise.id);
  });

  it('never keeps a stalled one, or one that is not climbing', () => {
    const rotations = rotate([stalled!.id, holding!.id]);
    for (const row of [stalled!, holding!]) {
      const rotation = rotations.find((candidate) => candidate.rowId === row.id)!;
      expect(rotation.kept, row.exercise.name).toBe(false);
      expect(rotation.to.id).not.toBe(row.exercise.id);
    }
  });

  it('rotates nothing else into the session a kept lift stays in', () => {
    const allClimbing = new Map(accessories.map((row) => [row.exercise.id, CLIMBING]));
    const keep = new Set(accessories.filter((_row, index) => index % 2 === 0).map((row) => row.id));
    const rotations = rotateAccessories('hypertrophy', rows, EXERCISES, { equipment: COMMERCIAL, trends: allClimbing, keep });
    expect(rotations.filter((rotation) => rotation.kept).map((rotation) => rotation.rowId).sort()).toEqual([...keep].sort());
    const next = applied(rows, rotations.filter((rotation) => !rotation.kept));
    for (const session of next) {
      const ids = session.map((row) => row.exercise.id);
      expect(new Set(ids).size, session.map((row) => row.exercise.name).join(', ')).toBe(ids.length);
    }
  });
});

/**
 * A main lift is what the block measures, and a new version starts its
 * history again, so it never changes on its own. One that stalled is offered
 * another version of itself, and changes only when the lifter turns it on.
 */
describe('a main lift that stalled', () => {
  const upperLower = buildPlan(
    { goalId: 'build_muscle', splitId: 'upper_lower', days: 4 },
    EXERCISES,
    { equipment: COMMERCIAL },
  );
  const rows = rowsOf(upperLower);
  const primaries = rows.flat().filter((row) => roleOf(upperLower, row.id) === 'primary' && liftFamily(row.exercise.name) !== null);
  const main = primaries[0]!;
  const STALLED: LiftTrend = { mark: { weight_kg: 100, reps: 8 }, sessions: 4, stalled: true, climbing: false };
  const CLIMBING: LiftTrend = { mark: { weight_kg: 102.5, reps: 6 }, sessions: 1, stalled: false, climbing: true };
  const stalledTrends = new Map<string, LiftTrend | null>([[main.exercise.id, STALLED]]);
  const offerFor = (rotations: Rotation[]) => rotations.find((rotation) => rotation.rowId === main.id);

  it('is offered another version of itself, off until the lifter turns it on', () => {
    const offer = offerFor(rotateAccessories('hypertrophy', rows, EXERCISES, { equipment: COMMERCIAL, trends: stalledTrends }));
    expect(offer).toMatchObject({ main: true, kept: true, trend: STALLED });
    expect(offer!.to.id).not.toBe(main.exercise.id);
    expect(liftFamily(offer!.to.name), `${main.exercise.name} → ${offer!.to.name}`).toBe(liftFamily(main.exercise.name));
    // The same kit where the gym has it: a barbell lift stays as fine to load.
    expect(offer!.to.equipment).toBe(main.exercise.equipment);
  });

  it('becomes that version when turned on, and nothing lands twice in a session', () => {
    const off = offerFor(rotateAccessories('hypertrophy', rows, EXERCISES, { equipment: COMMERCIAL, trends: stalledTrends }))!;
    const rotations = rotateAccessories('hypertrophy', rows, EXERCISES, {
      equipment: COMMERCIAL,
      trends: stalledTrends,
      rotateMain: new Set([main.id]),
    });
    expect(offerFor(rotations)).toMatchObject({ main: true, kept: false, to: off.to });
    const next = applied(rows, rotations.filter((rotation) => !rotation.kept));
    for (const session of next) {
      const ids = session.map((row) => row.exercise.id);
      expect(new Set(ids).size, session.map((row) => row.exercise.name).join(', ')).toBe(ids.length);
    }
    // Nor anything else the plan already holds.
    const before = new Set(rows.flat().map((row) => row.exercise.id));
    expect(before.has(off.to.id)).toBe(false);
  });

  it('offers the same version whichever accessories rotate or stay', () => {
    const accessories = rows.flat().filter((row) => roleOf(upperLower, row.id) === 'accessory');
    const climbing = new Map<string, LiftTrend | null>([
      ...stalledTrends,
      ...accessories.map((row) => [row.exercise.id, CLIMBING] as const),
    ]);
    const keepAll = new Set(accessories.map((row) => row.id));
    const rotated = offerFor(rotateAccessories('hypertrophy', rows, EXERCISES, { equipment: COMMERCIAL, trends: climbing }));
    const keptAll = offerFor(rotateAccessories('hypertrophy', rows, EXERCISES, { equipment: COMMERCIAL, trends: climbing, keep: keepAll }));
    expect(keptAll!.to.id).toBe(rotated!.to.id);
  });

  it('is never offered while it is climbing, or when it was added by hand', () => {
    const climbing = new Map<string, LiftTrend | null>([[main.exercise.id, CLIMBING]]);
    expect(offerFor(rotateAccessories('hypertrophy', rows, EXERCISES, { equipment: COMMERCIAL, trends: climbing }))).toBeUndefined();

    const byHand = rows.map((session) => session.map((row) => (row.id === main.id ? { ...row, target_rir: null } : row)));
    const offered = rotateAccessories('hypertrophy', byHand, EXERCISES, {
      equipment: COMMERCIAL,
      trends: stalledTrends,
      rotateMain: new Set([main.id]),
    });
    expect(offered.some((rotation) => rotation.rowId === main.id)).toBe(false);
  });

  it('is never offered a different lift: with no other version, nothing', () => {
    const squat = byName('Barbell Squat');
    const primary = prescribe('hypertrophy', 'primary');
    const only: RotationRow[][] = [[
      { id: 'squat', exercise: squat, rep_range_low: primary.repLow, rep_range_high: primary.repHigh, target_rir: primary.targetRir },
    ]];
    // A library with one squat and a leg press: the same muscles, not the same lift.
    const rotations = rotateAccessories('hypertrophy', only, [squat, byName('Leg Press')], {
      trends: new Map([[squat.id, STALLED]]),
      rotateMain: new Set(['squat']),
    });
    expect(rotations).toEqual([]);
  });
});
