/**
 * How a movement is written down, and how it is played.
 *
 * A movement is a few key poses and a pace. Each key pose says where the
 * pelvis is, how the spine leans, and where the hands and feet are: either a
 * point to reach, worked back to the elbow or knee, or the limb's directions
 * outright where a point cannot say it (a bench press seen from the side).
 * Pure: no React, no DOM.
 */
import { BONES, completePose, mixPose, solve, type FullPose, type Limb, type Pose, type View } from './rig';
import type { Kit } from './draw';

export type Spot = [number, number];
/** Where a hand or a foot goes: a point on the grid, or the limb's own directions. */
export type Reach = Spot | Limb;

export interface Key {
  /** The pelvis. */
  at: Spot;
  spine?: number;
  chest?: number;
  head?: number;
  spineLen?: number;
  shrug?: number;
  hand?: Reach;
  hand2?: Reach;
  foot?: Reach;
  foot2?: Reach;
  /** Which way the elbow or knee bends on its way to a point: 1 forward (or out), -1 back (or in). */
  elbow?: 1 | -1;
  elbow2?: 1 | -1;
  knee?: 1 | -1;
  knee2?: 1 | -1;
  /** The direction of the foot, heel to toe. */
  toe?: number;
  toe2?: number;
  /** The direction of the hand, where a wrist bends. */
  grip?: number;
}

/**
 * How a movement is timed.
 * - `rep`: out, a beat, back, a beat. Most lifts.
 * - `snap`: out fast, back slower. Swings, jumps and Olympic pulls.
 * - `hold`: barely moving. Planks and carries held still.
 * - `walk`: each key the same length, round and round.
 * - `flow`: several stages with a beat on each. Cleans, get-ups.
 */
export type Pace = 'rep' | 'snap' | 'hold' | 'walk' | 'flow';

export interface Draft {
  view: View;
  keys: Key[];
  pace?: Pace;
  kit?: Kit[];
  /** False where nothing is underfoot: a pull-up, a hanging leg raise. */
  floor?: boolean;
  /** True where the way back is the way out in reverse: a get-up goes down as it came up. */
  retrace?: boolean;
  /** Which key a still picture shows. The second by default: the worked position. */
  still?: number;
}

interface Stop {
  /** Index into `poses`. */
  pose: number;
  /** Seconds this stop takes to arrive at, from the one before. */
  travel: number;
  /** Seconds it then holds. */
  rest: number;
  /** True for a fast arrival that only eases at its end. */
  fast?: boolean;
}

type LimbName = 'arm' | 'arm2' | 'leg' | 'leg2';

/**
 * What a key pose asked of its limbs, kept beside the solved pose. A hand or
 * foot sent to a point has to stay on that point between two keys as well: a
 * planted foot must not sink through the floor half-way down a squat, which
 * is what blending the knee and hip angles alone does.
 */
interface Plan {
  /** The point each limb reaches for, where it was given one. */
  to: Partial<Record<LimbName, Spot>>;
  bend: Record<LimbName, 1 | -1>;
  /** True where the far limb was left to copy the near one. */
  twin: { arm: boolean; leg: boolean };
}

export interface Move {
  view: View;
  poses: FullPose[];
  plans: Plan[];
  stops: Stop[];
  /** The length of one full cycle, in seconds. */
  length: number;
  kit: readonly Kit[];
  floor: boolean;
  still: number;
}

const DEG = 180 / Math.PI;

/** Two bones from `root` to `target`: the directions of each. */
function reach(
  root: { x: number; y: number },
  target: Spot,
  first: number,
  second: number,
  bend: 1 | -1,
  mirror: boolean,
): Limb {
  const dx = (target[0] - root.x) * (mirror ? -1 : 1);
  const dy = target[1] - root.y;
  const span = Math.min(Math.max(Math.hypot(dx, dy), Math.abs(first - second) + 0.01), first + second - 0.01);
  const toward = Math.atan2(dx, dy);
  const open = Math.acos((first * first + span * span - second * second) / (2 * first * span));
  const a = toward + bend * open;
  const jointX = Math.sin(a) * first;
  const jointY = Math.cos(a) * first;
  const b = Math.atan2(Math.sin(toward) * span - jointX, Math.cos(toward) * span - jointY);
  return { a: a * DEG, b: b * DEG };
}

const isSpot = (value: Reach | undefined): value is Spot => Array.isArray(value);
const LIMBS: readonly LimbName[] = ['arm', 'arm2', 'leg', 'leg2'];

const HANG: Limb = { a: 2, b: 5 };
const STAND: Limb = { a: 0, b: 0 };

/** One key pose as the rig's numbers, and what it asked of each limb. */
function pose(view: View, key: Key): { pose: Pose; plan: Plan } {
  const front = view === 'front';
  const base: Pose = {
    spine: key.spine ?? 180,
    chest: key.chest,
    head: key.head,
    spineLen: key.spineLen,
    shrug: key.shrug,
    arm: HANG,
    leg: STAND,
    pin: ['pelvis', key.at[0], key.at[1]],
  };
  const joints = solve(completePose(base, view), view);
  const plan: Plan = {
    to: {},
    bend: {
      arm: key.elbow ?? -1,
      arm2: key.elbow2 ?? key.elbow ?? -1,
      leg: key.knee ?? 1,
      leg2: key.knee2 ?? key.knee ?? 1,
    },
    twin: { arm: key.hand2 === undefined, leg: key.foot2 === undefined && key.toe2 === undefined },
  };

  const limb = (value: Reach | undefined, root: { x: number; y: number }, mirror: boolean, name: LimbName) => {
    if (value === undefined) return undefined;
    if (!isSpot(value)) return value;
    plan.to[name] = value;
    const arm = name === 'arm' || name === 'arm2';
    return reach(root, value, arm ? BONES.upperArm : BONES.thigh, arm ? BONES.forearm : BONES.shin, plan.bend[name], mirror);
  };

  const nearArm = limb(key.hand, joints.shoulder, false, 'arm') ?? HANG;
  const farArm = limb(key.hand2, joints.shoulder2, front, 'arm2');
  const nearLeg = limb(key.foot, joints.hip, false, 'leg') ?? STAND;
  const farLeg = limb(key.foot2, joints.hip2, front, 'leg2');

  const withEnd = (limb: Limb, end: number | undefined): Limb => (end === undefined ? limb : { ...limb, c: end });
  const result: Pose = {
    ...base,
    arm: withEnd(nearArm, key.grip),
    arm2: farArm ? withEnd(farArm, key.grip) : undefined,
    leg: withEnd(nearLeg, key.toe),
    leg2: farLeg ? withEnd(farLeg, key.toe2 ?? key.toe) : key.toe2 !== undefined ? withEnd(nearLeg, key.toe2) : undefined,
  };
  return { pose: result, plan };
}

/** The same direction, written as the number nearest to `near`. */
function nearest(angle: number, near: number): number {
  let value = angle;
  while (value - near > 180) value -= 360;
  while (value - near < -180) value += 360;
  return value;
}

const PACES: Record<Pace, { out: number; outRest: number; back: number; backRest: number; fast?: boolean }> = {
  rep: { out: 1.05, outRest: 0.22, back: 1.05, backRest: 0.32 },
  snap: { out: 0.5, outRest: 0.12, back: 0.85, backRest: 0.28, fast: true },
  hold: { out: 1.7, outRest: 0.1, back: 1.7, backRest: 0.1 },
  walk: { out: 0.46, outRest: 0, back: 0.46, backRest: 0 },
  flow: { out: 0.72, outRest: 0.2, back: 0.95, backRest: 0.4 },
};

/** Turns a written movement into one that can be played. */
export function build(draft: Draft): Move {
  const made = draft.keys.map((key) => pose(draft.view, key));
  const poses: FullPose[] = [];
  made.forEach(({ pose: next }, index) => {
    const full = completePose(next, draft.view);
    const before = poses[index - 1];
    if (before) {
      // Every direction is written as the number nearest the pose before,
      // so a blend takes the short way round: a spine at 180 and one at -165
      // are 15 degrees apart, not 345. No lift turns a joint past half a
      // circle between two keys, so the short way is always the meant one.
      full.spine = nearest(full.spine, before.spine);
      full.chest = nearest(full.chest, before.chest);
      full.head = nearest(full.head, before.head);
      for (const name of LIMBS) {
        full[name] = {
          ...full[name],
          a: nearest(full[name].a, before[name].a),
          b: nearest(full[name].b, before[name].b),
          c: nearest(full[name].c, before[name].c),
        };
      }
    }
    poses.push(full);
  });
  const plans = made.map((entry) => entry.plan);

  const pace = PACES[draft.pace ?? 'rep'];
  const stops: Stop[] = [];
  const last = poses.length - 1;
  if (draft.pace === 'walk') {
    poses.forEach((_, index) => stops.push({ pose: (index + 1) % poses.length, travel: pace.out, rest: 0 }));
  } else {
    for (let index = 1; index <= last; index += 1) {
      stops.push({ pose: index, travel: pace.out, rest: index === last ? pace.outRest : pace.outRest * 0.6, fast: pace.fast });
    }
    // Back the way it came for a two-pose rep; straight home for a longer
    // one, unless it is marked to go back through every stage.
    if (draft.retrace) {
      for (let index = last - 1; index >= 1; index -= 1) stops.push({ pose: index, travel: pace.out, rest: pace.outRest * 0.6 });
    }
    stops.push({ pose: 0, travel: draft.retrace ? pace.out : pace.back, rest: pace.backRest });
  }
  const length = stops.reduce((sum, stop) => sum + stop.travel + stop.rest, 0);

  return {
    view: draft.view,
    poses,
    plans,
    stops,
    length,
    kit: draft.kit ?? [],
    floor: draft.floor ?? true,
    still: Math.min(draft.still ?? 1, last),
  };
}

const smooth = (t: number) => t * t * (3 - 2 * t);
const quick = (t: number) => 1 - (1 - t) * (1 - t) * (1 - t);

/**
 * A pose part-way from one key to another. Directions are blended, and then
 * every limb both keys sent to a point is sent to the point part-way between,
 * so a foot on the floor or a hand on a bar stays where it was put.
 */
function between(move: Move, from: number, to: number, t: number): FullPose {
  const mixed = mixPose(move.poses[from]!, move.poses[to]!, t);
  const a = move.plans[from]!;
  const b = move.plans[to]!;
  const front = move.view === 'front';
  const joints = solve(mixed, move.view);
  const roots = { arm: joints.shoulder, arm2: joints.shoulder2, leg: joints.hip, leg2: joints.hip2 };
  for (const name of LIMBS) {
    const start = a.to[name];
    const end = b.to[name];
    if (!start || !end) continue;
    const arm = name === 'arm' || name === 'arm2';
    const target: Spot = [start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t];
    const solved = reach(
      roots[name],
      target,
      arm ? BONES.upperArm : BONES.thigh,
      arm ? BONES.forearm : BONES.shin,
      a.bend[name],
      front && (name === 'arm2' || name === 'leg2'),
    );
    // The hand follows the forearm unless a key turned the wrist itself.
    const follows = arm && move.poses[from]![name].c === move.poses[from]![name].b && move.poses[to]![name].c === move.poses[to]![name].b;
    mixed[name] = { ...mixed[name], a: solved.a, b: solved.b, c: follows ? solved.b : mixed[name].c };
  }
  if (a.twin.arm && b.twin.arm) mixed.arm2 = mixed.arm;
  if (a.twin.leg && b.twin.leg) mixed.leg2 = mixed.leg;
  return mixed;
}

/** The pose `seconds` into a movement, which loops. */
export function poseAt(move: Move, seconds: number): FullPose {
  let clock = ((seconds % move.length) + move.length) % move.length;
  let from = 0;
  for (const stop of move.stops) {
    if (clock < stop.travel) {
      const t = clock / stop.travel;
      return between(move, from, stop.pose, stop.fast ? quick(t) : smooth(t));
    }
    clock -= stop.travel;
    if (clock < stop.rest) return move.poses[stop.pose]!;
    clock -= stop.rest;
    from = stop.pose;
  }
  return move.poses[from]!;
}

/** The pose a still picture shows. */
export function stillPose(move: Move): FullPose {
  return move.poses[move.still]!;
}
