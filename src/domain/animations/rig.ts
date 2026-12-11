/**
 * The figure that performs every lift: a jointed body on a 120 × 120 grid.
 *
 * A pose is a handful of directions, one per body part, and the joints are
 * worked out from them, so a limb can never stretch between two poses the way
 * it would if the joints themselves were tweened. Pure: no React, no DOM.
 *
 * Directions are in degrees: 0 points down the screen, 90 to the right, 180
 * up and -90 to the left. In the side view the figure faces right, so 90 is
 * "forward". In the front view 90 is "out to the side": the right-hand limb
 * is drawn as written and the left-hand one mirrored.
 */

export type View = 'side' | 'front';

/**
 * One arm or one leg.
 *
 * `a` is the upper arm or thigh, `b` the forearm or shin, `c` the hand or
 * foot. `la` and `lb` scale the two long bones, which is how a limb swinging
 * toward the viewer is drawn: it shortens, and past zero it points the other
 * way. A bench press seen from the side is the upper arm going from -0.3 to 1.
 */
export interface Limb {
  a: number;
  b: number;
  c?: number;
  la?: number;
  lb?: number;
}

export type Pin =
  | 'pelvis'
  | 'neck'
  | 'head'
  | 'wrist'
  | 'elbow'
  | 'knee'
  | 'ankle'
  | 'toe'
  | 'wrist2'
  | 'ankle2'
  | 'toe2'
  | 'knee2';

export interface Pose {
  /** The lower back: pelvis to mid-spine. 180 is upright. */
  spine: number;
  /** The upper back: mid-spine to the shoulders. Follows the lower back unless given. */
  chest?: number;
  /** Where the head sits from the shoulders. Follows the upper back unless given. */
  head?: number;
  /** Scales the whole torso, for a body leaning toward the viewer in the front view. */
  spineLen?: number;
  /** Lifts the shoulders by this many units: a shrug. */
  shrug?: number;
  /** The near arm (side view) or the right-hand one (front view). */
  arm: Limb;
  /** The other arm, where it does something different. */
  arm2?: Limb;
  leg: Limb;
  leg2?: Limb;
  /** The joint that stays put, and where on the grid it is. */
  pin: [Pin, number, number];
}

export interface Point {
  x: number;
  y: number;
}

export interface Joints {
  pelvis: Point;
  mid: Point;
  neck: Point;
  head: Point;
  shoulder: Point;
  elbow: Point;
  wrist: Point;
  hand: Point;
  shoulder2: Point;
  elbow2: Point;
  wrist2: Point;
  hand2: Point;
  hip: Point;
  knee: Point;
  ankle: Point;
  toe: Point;
  hip2: Point;
  knee2: Point;
  ankle2: Point;
  toe2: Point;
}

/** Bone lengths, in grid units. A standing figure is about 77 tall. */
export const BONES = {
  lowerSpine: 12,
  upperSpine: 12,
  neck: 3.2,
  head: 5.8,
  upperArm: 13.5,
  forearm: 12.5,
  hand: 2.6,
  thigh: 19.5,
  shin: 18.5,
  foot: 7,
  /** Half the width of the shoulders and of the hips, front view only. */
  shoulderHalf: 10.5,
  hipHalf: 5.5,
} as const;

/** Where the ground is drawn, and where a joint resting on it sits. */
export const FLOOR = 108;
export const GROUND = FLOOR - 2.75;

const RAD = Math.PI / 180;

function step(from: Point, degrees: number, length: number, mirror = false): Point {
  const x = Math.sin(degrees * RAD) * length;
  return { x: from.x + (mirror ? -x : x), y: from.y + Math.cos(degrees * RAD) * length };
}

function add(point: Point, dx: number, dy: number): Point {
  return { x: point.x + dx, y: point.y + dy };
}

/** Every number a pose can hold, so two poses can be blended field by field. */
export interface FullPose {
  spine: number;
  chest: number;
  head: number;
  spineLen: number;
  shrug: number;
  arm: Required<Limb>;
  arm2: Required<Limb>;
  leg: Required<Limb>;
  leg2: Required<Limb>;
  pin: Pin;
  pinX: number;
  pinY: number;
}

function fullLimb(limb: Limb, endDefault: number | null): Required<Limb> {
  return {
    a: limb.a,
    b: limb.b,
    c: limb.c ?? endDefault ?? limb.b,
    la: limb.la ?? 1,
    lb: limb.lb ?? 1,
  };
}

/** Fills in everything a pose left to its defaults. */
export function completePose(pose: Pose, view: View): FullPose {
  const chest = pose.chest ?? pose.spine;
  // A foot points forward from the side and out, shortened, from the front.
  const foot = view === 'side' ? 90 : 62;
  const arm = fullLimb(pose.arm, null);
  const leg = fullLimb(pose.leg, foot);
  return {
    spine: pose.spine,
    chest,
    head: pose.head ?? chest,
    spineLen: pose.spineLen ?? 1,
    shrug: pose.shrug ?? 0,
    arm,
    arm2: pose.arm2 ? fullLimb(pose.arm2, null) : arm,
    leg,
    leg2: pose.leg2 ? fullLimb(pose.leg2, foot) : leg,
    pin: pose.pin[0],
    pinX: pose.pin[1],
    pinY: pose.pin[2],
  };
}

function mixLimb(from: Required<Limb>, to: Required<Limb>, t: number): Required<Limb> {
  return {
    a: from.a + (to.a - from.a) * t,
    b: from.b + (to.b - from.b) * t,
    c: from.c + (to.c - from.c) * t,
    la: from.la + (to.la - from.la) * t,
    lb: from.lb + (to.lb - from.lb) * t,
  };
}

/**
 * A pose part-way between two others. Directions are blended as numbers, so
 * a limb takes the route its numbers describe: 0 to 170 passes through 90.
 * The pinned joint is the first pose's until the blend is complete.
 */
export function mixPose(from: FullPose, to: FullPose, t: number): FullPose {
  const mix = (a: number, b: number) => a + (b - a) * t;
  return {
    spine: mix(from.spine, to.spine),
    chest: mix(from.chest, to.chest),
    head: mix(from.head, to.head),
    spineLen: mix(from.spineLen, to.spineLen),
    shrug: mix(from.shrug, to.shrug),
    arm: mixLimb(from.arm, to.arm, t),
    arm2: mixLimb(from.arm2, to.arm2, t),
    leg: mixLimb(from.leg, to.leg, t),
    leg2: mixLimb(from.leg2, to.leg2, t),
    pin: t < 1 ? from.pin : to.pin,
    pinX: mix(from.pinX, to.pinX),
    pinY: mix(from.pinY, to.pinY),
  };
}

/** Where every joint is, for one pose. */
export function solve(pose: FullPose, view: View): Joints {
  const front = view === 'front';
  const shoulderHalf = front ? BONES.shoulderHalf : 0;
  const hipHalf = front ? BONES.hipHalf : 0;

  const pelvis: Point = { x: 0, y: 0 };
  const mid = step(pelvis, pose.spine, BONES.lowerSpine * pose.spineLen);
  const neck = step(mid, pose.chest, BONES.upperSpine * pose.spineLen);
  const head = step(neck, pose.head, BONES.neck + BONES.head);

  // The shoulders sit across the top of the chest, and the hips across the
  // pelvis: at right angles to the spine there, so a side bend tilts them.
  const across = (point: Point, spine: number, half: number, sign: 1 | -1): Point => {
    const angle = (spine - 90) * RAD;
    return { x: point.x + Math.sin(angle) * half * sign, y: point.y + Math.cos(angle) * half * sign };
  };
  const lifted = add(neck, 0, -pose.shrug);
  const shoulder = across(lifted, pose.chest, shoulderHalf, 1);
  const shoulder2 = across(lifted, pose.chest, shoulderHalf, -1);
  const hip = across(pelvis, pose.spine, hipHalf, 1);
  const hip2 = across(pelvis, pose.spine, hipHalf, -1);

  const arm = (from: Point, limb: Required<Limb>, mirror: boolean) => {
    const elbow = step(from, limb.a, BONES.upperArm * limb.la, mirror);
    const wrist = step(elbow, limb.b, BONES.forearm * limb.lb, mirror);
    const hand = step(wrist, limb.c, BONES.hand * Math.sign(limb.lb || 1), mirror);
    return { elbow, wrist, hand };
  };
  const leg = (from: Point, limb: Required<Limb>, mirror: boolean) => {
    const knee = step(from, limb.a, BONES.thigh * limb.la, mirror);
    const ankle = step(knee, limb.b, BONES.shin * limb.lb, mirror);
    const toe = step(ankle, limb.c, front ? BONES.foot * 0.55 : BONES.foot, mirror);
    return { knee, ankle, toe };
  };

  const near = arm(shoulder, pose.arm, false);
  const far = arm(shoulder2, pose.arm2, front);
  const nearLeg = leg(hip, pose.leg, false);
  const farLeg = leg(hip2, pose.leg2, front);

  const joints: Joints = {
    pelvis,
    mid,
    neck,
    head,
    shoulder,
    elbow: near.elbow,
    wrist: near.wrist,
    hand: near.hand,
    shoulder2,
    elbow2: far.elbow,
    wrist2: far.wrist,
    hand2: far.hand,
    hip,
    knee: nearLeg.knee,
    ankle: nearLeg.ankle,
    toe: nearLeg.toe,
    hip2,
    knee2: farLeg.knee,
    ankle2: farLeg.ankle,
    toe2: farLeg.toe,
  };

  const pinned = joints[pose.pin];
  const dx = pose.pinX - pinned.x;
  const dy = pose.pinY - pinned.y;
  for (const key of Object.keys(joints) as Array<keyof Joints>) {
    joints[key] = add(joints[key], dx, dy);
  }
  return joints;
}
