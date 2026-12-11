import { describe, expect, it } from 'vitest';
import seed from '@/db/seed.data.json';
import type { Equipment, MovementPattern } from '../types';
import { drawScene, type Shape } from './draw';
import { BUILDERS, type MoveName } from './moves';
import { build, poseAt, stillPose } from './pose';
import { animationFor, pickMove, type AnimatedExercise } from './resolve';
import { BONES, completePose, solve } from './rig';

const LIBRARY = seed as unknown as AnimatedExercise[];

const lift = (name: string, equipment: Equipment = 'barbell', pattern: MovementPattern = 'isolation', muscle = 'chest'): AnimatedExercise => ({
  name,
  equipment,
  movement_pattern: pattern,
  primary_muscle: muscle,
});

function shapesAt(exercise: AnimatedExercise, seconds: number): Shape[] {
  const { move, hot } = animationFor(exercise);
  return drawScene({ view: move.view, kit: move.kit, hot, floor: move.floor }, poseAt(move, seconds));
}

describe('the rig', () => {
  it('keeps every bone its length, whatever the pose', () => {
    const pose = completePose(
      { spine: 150, chest: 120, arm: { a: 40, b: 130 }, leg: { a: 78, b: -24 }, pin: ['ankle', 58, 100] },
      'side',
    );
    const j = solve(pose, 'side');
    const length = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
    expect(length(j.shoulder, j.elbow)).toBeCloseTo(BONES.upperArm, 5);
    expect(length(j.elbow, j.wrist)).toBeCloseTo(BONES.forearm, 5);
    expect(length(j.hip, j.knee)).toBeCloseTo(BONES.thigh, 5);
    expect(length(j.knee, j.ankle)).toBeCloseTo(BONES.shin, 5);
    expect(j.ankle.x).toBeCloseTo(58, 5);
    expect(j.ankle.y).toBeCloseTo(100, 5);
  });

  it('draws the two sides as mirror images from the front', () => {
    const pose = completePose({ spine: 180, arm: { a: 60, b: 90 }, leg: { a: 10, b: 0 }, pin: ['pelvis', 60, 60] }, 'front');
    const j = solve(pose, 'front');
    expect(j.wrist.x - 60).toBeCloseTo(60 - j.wrist2.x, 5);
    expect(j.wrist.y).toBeCloseTo(j.wrist2.y, 5);
    expect(j.ankle.x - 60).toBeCloseTo(60 - j.ankle2.x, 5);
  });
});

describe('which movement an exercise gets', () => {
  it('knows every exercise in the library by name', () => {
    const guessed = LIBRARY.filter((exercise) => !pickMove(exercise).named).map((exercise) => exercise.name);
    expect(guessed).toEqual([]);
  });

  it.each<[string, Equipment, MoveName, string | undefined]>([
    ['Barbell Squat', 'barbell', 'squat', undefined],
    ['Front Squat (Clean Grip)', 'barbell', 'squat', 'front'],
    ['Goblet Squat', 'kettlebell', 'squat', 'goblet'],
    ['Box Squat', 'barbell', 'squat', 'box'],
    ['Barbell Deadlift', 'barbell', 'deadlift', undefined],
    ['Romanian Deadlift', 'barbell', 'deadlift', 'romanian'],
    ['Clean Deadlift', 'barbell', 'deadlift', undefined],
    ['Barbell Hip Thrust', 'barbell', 'hipThrust', undefined],
    ['Leg Press', 'machine', 'legPress', undefined],
    ['Leg Extensions', 'machine', 'legExtension', undefined],
    ['Lying Leg Curls', 'machine', 'lyingLegCurl', undefined],
    ['Seated Leg Curl', 'machine', 'legExtension', 'curl'],
    ['Barbell Bench Press - Medium Grip', 'barbell', 'benchPress', undefined],
    ['Incline Dumbbell Press', 'dumbbell', 'benchPress', 'incline'],
    ['Decline Barbell Bench Press', 'barbell', 'benchPress', 'decline'],
    ['Smith Machine Bench Press', 'machine', 'benchPress', undefined],
    ['Machine Bench Press', 'machine', 'chestPressSeated', undefined],
    ['Pushups', 'bodyweight', 'pushUp', undefined],
    ['Push Up to Side Plank', 'bodyweight', 'pushUp', undefined],
    ['Dips - Triceps Version', 'bodyweight', 'dip', undefined],
    ['Standing Military Press', 'barbell', 'overheadPress', undefined],
    ['Standing Barbell Press Behind Neck', 'barbell', 'overheadPress', undefined],
    ['Side Lateral Raise', 'dumbbell', 'lateralRaise', undefined],
    ['Reverse Flyes', 'dumbbell', 'lateralRaise', 'bent'],
    ['Dumbbell Flyes', 'dumbbell', 'fly', undefined],
    ['Incline Dumbbell Flyes - With A Twist', 'dumbbell', 'fly', undefined],
    ['Cable Crossover', 'cable', 'fly', 'crossover'],
    ['Pullups', 'bodyweight', 'pullUp', undefined],
    ['Chin-Up', 'bodyweight', 'pullUp', 'close'],
    ['Wide-Grip Lat Pulldown', 'cable', 'pulldown', undefined],
    ['Wide-Grip Pulldown Behind The Neck', 'cable', 'pulldown', undefined],
    ['Bent Over Barbell Row', 'barbell', 'row', undefined],
    ['One-Arm Dumbbell Row', 'dumbbell', 'row', 'bench'],
    ['Seated Cable Rows', 'cable', 'row', 'seated'],
    ['Kneeling High Pulley Row', 'cable', 'row', 'high'],
    ['Face Pull', 'cable', 'facePull', undefined],
    ['Barbell Curl', 'barbell', 'curl', undefined],
    ['Drag Curl', 'barbell', 'curl', undefined],
    ['Preacher Curl', 'barbell', 'curl', 'preacher'],
    ['Triceps Pushdown', 'cable', 'pushdown', undefined],
    ['EZ-Bar Skullcrusher', 'ez_bar', 'tricepsExtension', 'lying'],
    ['Tricep Dumbbell Kickback', 'dumbbell', 'tricepsExtension', 'kickback'],
    ['Crunches', 'bodyweight', 'crunch', undefined],
    ['Plank', 'bodyweight', 'plank', undefined],
    ['Hanging Leg Raise', 'bodyweight', 'legRaise', 'hanging'],
    ['Power Clean', 'barbell', 'olympic', 'clean'],
    ['Bottoms-Up Clean From The Hang Position', 'kettlebell', 'olympic', 'clean'],
    ['Snatch', 'barbell', 'olympic', 'snatch'],
    ['One-Arm Kettlebell Swings', 'kettlebell', 'swing', undefined],
    ["Farmer's Walk", 'other', 'carry', undefined],
  ])('%s is a %s', (name, equipment, move, style) => {
    const pick = pickMove(lift(name, equipment));
    expect(pick.move).toBe(move);
    expect(pick.options.style).toBe(style);
    expect(pick.named).toBe(true);
  });

  it('reads the kit and the side off the name where the name is more exact', () => {
    expect(pickMove(lift('EZ-Bar Curl', 'barbell')).load).toBe('ezbar');
    expect(pickMove(lift('Front Plate Raise', 'other')).load).toBe('plate');
    expect(pickMove(lift('Squats - With Bands', 'bands')).load).toBe('band');
    expect(pickMove(lift('Squat with Bands', 'barbell')).load).toBe('barbell');
    expect(pickMove(lift('One-Arm Dumbbell Row', 'dumbbell')).options.one).toBe(true);
    expect(pickMove(lift('Dumbbell Alternate Bicep Curl', 'dumbbell')).options.alternate).toBe(true);
    expect(pickMove(lift('Seated Dumbbell Press', 'dumbbell')).options.seated).toBe(true);
    expect(pickMove(lift('Hang Clean', 'barbell')).options.hang).toBe(true);
  });

  it('gives an exercise it has never heard of the movement its pattern and muscle describe', () => {
    const cases: Array<[MovementPattern, string, Equipment, MoveName]> = [
      ['squat', 'quadriceps', 'barbell', 'squat'],
      ['hinge', 'hamstrings', 'barbell', 'deadlift'],
      ['horizontal_push', 'chest', 'dumbbell', 'benchPress'],
      ['horizontal_push', 'chest', 'bodyweight', 'pushUp'],
      ['vertical_push', 'shoulders', 'dumbbell', 'overheadPress'],
      ['vertical_pull', 'lats', 'bodyweight', 'pullUp'],
      ['vertical_pull', 'lats', 'cable', 'pulldown'],
      ['horizontal_pull', 'middle back', 'barbell', 'row'],
      ['core', 'abdominals', 'bodyweight', 'crunch'],
      ['isolation', 'biceps', 'dumbbell', 'curl'],
      ['isolation', 'calves', 'machine', 'calfRaise'],
      ['carry', 'forearms', 'other', 'carry'],
    ];
    for (const [pattern, muscle, equipment, move] of cases) {
      const pick = pickMove(lift('Zzyzx Special', equipment, pattern, muscle));
      expect(pick.named).toBe(false);
      expect(pick.move).toBe(move);
    }
  });
});

describe('every animation in the library', () => {
  const seen = new Map<string, AnimatedExercise>();
  for (const exercise of LIBRARY) {
    const { key } = animationFor(exercise);
    if (!seen.has(key)) seen.set(key, exercise);
  }

  it('is one of a few hundred distinct drawings, not one per exercise', () => {
    expect(seen.size).toBeGreaterThan(150);
    expect(seen.size).toBeLessThan(LIBRARY.length);
  });

  // One list of everything wrong, so a bad pose names itself and its moment
  // instead of stopping at the first of several.
  it('stays on the grid and keeps the same shapes from start to finish', () => {
    const wrong: string[] = [];
    for (const exercise of seen.values()) {
      const { move } = animationFor(exercise);
      const first = shapesAt(exercise, 0).map((shape) => `${shape.tag}.${shape.cls}`).join('|');
      if (first.split('|').length <= 15) wrong.push(`${exercise.name}: too few shapes`);
      for (let step = 0; step <= 24; step += 1) {
        const shapes = shapesAt(exercise, (move.length * step) / 24);
        if (shapes.map((shape) => `${shape.tag}.${shape.cls}`).join('|') !== first) {
          wrong.push(`${exercise.name}: the shapes change at step ${step}`);
        }
        for (const shape of shapes) {
          for (const [name, value] of Object.entries(shape.attrs)) {
            if (typeof value === 'string') continue;
            const size = name === 'r' || name === 'rx' || name === 'width' || name === 'height';
            if (!Number.isFinite(value) || (!size && (value < -6 || value > 126))) {
              wrong.push(`${exercise.name}: ${shape.cls} ${name} is ${value} at step ${step}`);
            }
          }
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it('never sinks the figure through the floor', () => {
    const wrong: string[] = [];
    for (const exercise of seen.values()) {
      const { move } = animationFor(exercise);
      if (!move.floor) continue;
      for (let step = 0; step <= 24; step += 1) {
        const joints = solve(poseAt(move, (move.length * step) / 24), move.view);
        for (const [name, point] of Object.entries(joints)) {
          if (point.y > 108.6) wrong.push(`${exercise.name}: ${name} is at ${point.y.toFixed(1)} at step ${step}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it('names no colour: every shape is coloured by its class', () => {
    for (const exercise of seen.values()) {
      for (const shape of shapesAt(exercise, 0.4)) {
        expect(Object.keys(shape.attrs)).not.toEqual(expect.arrayContaining(['fill']));
        expect(Object.keys(shape.attrs)).not.toEqual(expect.arrayContaining(['stroke']));
        expect(Object.keys(shape.attrs)).not.toEqual(expect.arrayContaining(['style']));
        expect(shape.cls).toMatch(/^fig-/);
      }
    }
  });

  it('loops: the last moment is the first', () => {
    for (const exercise of seen.values()) {
      const { move } = animationFor(exercise);
      expect(shapesAt(exercise, move.length)).toEqual(shapesAt(exercise, 0));
      expect(move.length).toBeGreaterThan(0.8);
      expect(move.length).toBeLessThan(9);
    }
  });

  it('lights the working muscle', () => {
    const squat = animationFor(lift('Barbell Squat', 'barbell', 'squat', 'quadriceps'));
    const shapes = drawScene({ view: squat.move.view, kit: squat.move.kit, hot: squat.hot, floor: true }, stillPose(squat.move));
    expect(shapes.some((shape) => /\bhot\b/.test(shape.cls))).toBe(true);
    const mystery = animationFor(lift('Barbell Squat', 'barbell', 'squat', 'somewhere else'));
    expect(mystery.hot.size).toBe(0);
  });
});

describe('each movement, built on its own', () => {
  it('builds with nothing in the hands and with every kind of load', () => {
    const loads = ['barbell', 'ezbar', 'dumbbell', 'kettlebell', 'cable', 'band', 'plate', 'ball', 'machine', 'none'] as const;
    for (const name of Object.keys(BUILDERS) as MoveName[]) {
      for (const load of loads) {
        for (const options of [{}, { one: true }, { alternate: true }, { seated: true }]) {
          const move = build(BUILDERS[name](load, options));
          expect(move.poses.length, name).toBeGreaterThanOrEqual(2);
          expect(move.length, name).toBeGreaterThan(0);
          const shapes = drawScene({ view: move.view, kit: move.kit, hot: new Set(), floor: move.floor }, poseAt(move, 0.3));
          for (const shape of shapes) {
            for (const value of Object.values(shape.attrs)) {
              if (typeof value === 'number') expect(Number.isFinite(value), `${name} ${load}`).toBe(true);
            }
          }
        }
      }
    }
  });
});
