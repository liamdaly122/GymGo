/**
 * Turns a pose into shapes: the figure, and whatever it is lifting.
 *
 * The art names no colour. Every shape carries a class, and the classes are
 * coloured in `src/index.css`, as the badges are. For one move the list of
 * shapes is always the same length in the same order, whatever the moment,
 * so a renderer can draw it once and then only move what is there.
 */
import { BONES, FLOOR, solve, type FullPose, type Joints, type Point, type View } from './rig';

export interface Shape {
  tag: 'line' | 'circle' | 'rect' | 'path';
  /** Space-separated classes from `index.css`: `fig-limb`, `fig-limb far hot`… */
  cls: string;
  attrs: Record<string, number | string>;
}

/** A part of the body that can be lit, because the lift works it. */
export type Part =
  | 'chest'
  | 'belly'
  | 'shoulders'
  | 'upperArms'
  | 'forearms'
  | 'hips'
  | 'thighs'
  | 'shins'
  | 'neck';

type Spot = [number, number];

/**
 * What the figure holds, sits on or pulls against. Everything here is drawn
 * from the joints, so it moves with the body, or from fixed points on the grid.
 */
export type Kit =
  /** A loaded bar. From the side it is a plate seen edge-on; from the front, the whole bar. */
  | { kind: 'barbell'; at: 'hands' | 'back' | 'rack' | 'hips' | 'elbows'; small?: boolean; wide?: number }
  | { kind: 'dumbbells'; one?: boolean; along?: boolean }
  | { kind: 'kettlebells'; one?: boolean; inline?: boolean; both?: boolean }
  /** A cable from a pulley to the hands (or one hand, an ankle, or a bar held in both). */
  | { kind: 'cable'; from: Spot; to?: 'hands' | 'hand' | 'bar' | 'ankle'; tower?: boolean; band?: boolean }
  /** A band from under the feet, or from a fixed point, to the hands. */
  | { kind: 'band'; from: 'feet' | Spot }
  | { kind: 'plate'; r?: number }
  | { kind: 'wheel' }
  /** A roller pad on the shins, on its lever. */
  | { kind: 'pad'; pivot: Spot; at?: 'ankle' | 'knee' }
  /** A sled or footplate under the feet. */
  | { kind: 'footplate' }
  /** A fixed bar to hang from or hold: a dot from the side, a line from the front. */
  | { kind: 'bar'; at: Spot; wide?: number; posts?: boolean }
  /** A padded bench: the pad from one end to the other, on legs. */
  | { kind: 'bench'; from: Spot; to: Spot; legs?: number[] }
  | { kind: 'box'; x: number; y: number; w: number; h: number }
  /** A gym ball: fixed on the grid, or riding under a joint (`at` is then the offset from it). */
  | { kind: 'ball'; at: Spot; r: number; on?: 'ankle' | 'pelvis' }
  /** A plain line of machine frame. */
  | { kind: 'frame'; from: Spot; to: Spot }
  /** A weight that rides on a joint: a plate on the lap, a ball in the hands. */
  | { kind: 'load'; on: 'hands' | 'pelvis' | 'neck' | 'ankle'; r?: number; dx?: number; dy?: number; string?: boolean }
  | { kind: 'rope'; from: Spot; wave?: boolean };

const round = (value: number) => Math.round(value * 100) / 100;

function line(cls: string, from: Point, to: Point): Shape {
  return { tag: 'line', cls, attrs: { x1: round(from.x), y1: round(from.y), x2: round(to.x), y2: round(to.y) } };
}

function circle(cls: string, at: Point, r: number): Shape {
  return { tag: 'circle', cls, attrs: { cx: round(at.x), cy: round(at.y), r: round(r) } };
}

function spot([x, y]: Spot): Point {
  return { x, y };
}

function mid(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** A point `length` along the direction from `a` to `b`, starting at `b`. */
function beyond(a: Point, b: Point, length: number, fallback: Point = { x: 0, y: 1 }): Point {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const size = Math.hypot(dx, dy);
  const ux = size < 0.5 ? fallback.x : dx / size;
  const uy = size < 0.5 ? fallback.y : dy / size;
  return { x: b.x + ux * length, y: b.y + uy * length };
}

/** The unit vector across a limb, for a dumbbell held at right angles to the forearm. */
function across(a: Point, b: Point): Point {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const size = Math.hypot(dx, dy);
  if (size < 0.5) return { x: 1, y: 0 };
  return { x: -dy / size, y: dx / size };
}

const lit = (hot: ReadonlySet<Part>, part: Part) => (hot.has(part) ? ' hot' : '');

/** The body. Far limbs first and dimmer from the side; both sides alike from the front. */
function figure(j: Joints, view: View, hot: ReadonlySet<Part>): { back: Shape[]; body: Shape[]; front: Shape[] } {
  const far = view === 'side' ? ' far' : '';
  const back: Shape[] = [
    line(`fig-limb${far}${lit(hot, 'thighs')}`, j.hip2, j.knee2),
    line(`fig-limb${far}${lit(hot, 'shins')}`, j.knee2, j.ankle2),
    line(`fig-limb fig-foot${far}`, j.ankle2, j.toe2),
  ];
  const farArm: Shape[] = [
    line(`fig-limb${far}${lit(hot, 'upperArms')}`, j.shoulder2, j.elbow2),
    line(`fig-limb${far}${lit(hot, 'forearms')}`, j.elbow2, j.wrist2),
    line(`fig-limb fig-hand${far}`, j.wrist2, j.hand2),
  ];
  const nearLeg: Shape[] = [
    line(`fig-limb${lit(hot, 'thighs')}`, j.hip, j.knee),
    line(`fig-limb${lit(hot, 'shins')}`, j.knee, j.ankle),
    line('fig-limb fig-foot', j.ankle, j.toe),
  ];
  const nearArm: Shape[] = [
    line(`fig-limb${lit(hot, 'upperArms')}`, j.shoulder, j.elbow),
    line(`fig-limb${lit(hot, 'forearms')}`, j.elbow, j.wrist),
    line('fig-limb fig-hand', j.wrist, j.hand),
  ];
  const torso: Shape[] = [
    line(`fig-torso${lit(hot, 'belly')}`, j.pelvis, j.mid),
    line(`fig-torso${lit(hot, 'chest')}`, j.mid, j.neck),
    line(`fig-limb fig-neck${lit(hot, 'neck')}`, j.neck, beyond(j.neck, j.head, -BONES.head)),
    circle('fig-head', j.head, BONES.head),
  ];
  // A lit joint is drawn as a cap over it; an unlit one is not drawn at all,
  // so the cap is always in the list and simply has no size when it is off.
  const cap = (part: Part, at: Point, r: number, extra = '') =>
    circle(`fig-cap${extra}${lit(hot, part)}`, at, hot.has(part) ? r : 0);

  if (view === 'front') {
    return {
      back: [...back, ...nearLeg],
      body: [...torso, cap('hips', j.hip, 4.6), cap('hips', j.hip2, 4.6)],
      front: [...farArm, ...nearArm, cap('shoulders', j.shoulder, 4.4), cap('shoulders', j.shoulder2, 4.4)],
    };
  }
  return {
    back: [...back, ...farArm],
    body: [...torso, cap('hips', j.pelvis, 5), ...nearLeg],
    front: [...nearArm, cap('shoulders', j.shoulder, 4.4)],
  };
}

/** Where a bar sits when it is not in the hands. */
function barPoint(at: 'hands' | 'back' | 'rack' | 'hips' | 'elbows', j: Joints, view: View): Point {
  if (at === 'hands') return mid(j.hand, j.wrist);
  if (at === 'elbows') return j.elbow;
  if (at === 'hips') {
    // Across the crease of the hips, on top of whichever way the body lies.
    return view === 'side' ? { x: j.pelvis.x + 1.5, y: j.pelvis.y - 6 } : { x: j.pelvis.x, y: j.pelvis.y - 2 };
  }
  if (view === 'front') return { x: j.neck.x, y: j.neck.y + (at === 'back' ? 0.5 : 2) };
  const along = beyond(j.mid, j.neck, 0.5);
  return at === 'back' ? { x: along.x - 3, y: along.y - 0.5 } : { x: along.x + 4, y: along.y + 2 };
}

interface Layers {
  behind: Shape[];
  front: Shape[];
}

function drawKit(kit: Kit, j: Joints, view: View, out: Layers): void {
  const front = view === 'front';
  switch (kit.kind) {
    case 'barbell': {
      if (!front) {
        const at = barPoint(kit.at, j, view);
        const r = kit.small ? 5.6 : 7.6;
        out.behind.push(circle('fig-plate', at, r), circle('fig-plate thin', at, r * 0.58));
        out.front.push(circle('fig-hub', at, 1.7));
        return;
      }
      // From the front the bar runs through both hands, or across the shoulders.
      const held = kit.at === 'hands' || kit.at === 'elbows';
      const a = held ? (kit.at === 'hands' ? mid(j.hand2, j.wrist2) : j.elbow2) : barPoint(kit.at, j, view);
      const b = held ? (kit.at === 'hands' ? mid(j.hand, j.wrist) : j.elbow) : barPoint(kit.at, j, view);
      const centre = mid(a, b);
      const half = kit.wide ?? 33;
      const tilt = held ? Math.atan2(b.y - a.y, b.x - a.x) : 0;
      const ux = Math.cos(tilt);
      const uy = Math.sin(tilt);
      const on = (d: number): Point => ({ x: centre.x + ux * d, y: centre.y + uy * d });
      const size = kit.small ? 4.4 : 6.4;
      const plate = (d: number, s: number): Shape =>
        line('fig-plate-edge', { x: on(d).x - uy * -s, y: on(d).y - ux * s }, { x: on(d).x + uy * -s, y: on(d).y + ux * s });
      out.front.push(
        line('fig-bar', on(-half), on(half)),
        plate(-half + 3.4, size),
        plate(-half + 7, size * 0.72),
        plate(half - 3.4, size),
        plate(half - 7, size * 0.72),
      );
      return;
    }
    case 'dumbbells': {
      const one = (elbow: Point, wrist: Point, hand: Point, hidden: boolean): Shape[] => {
        const grip = mid(wrist, hand);
        // Across the forearm, as a dumbbell hangs; along it for a hammer grip.
        const dir = kit.along ? beyond(elbow, wrist, 1, { x: 0, y: 1 }) : null;
        const u = dir ? { x: dir.x - wrist.x, y: dir.y - wrist.y } : across(elbow, wrist);
        const s = hidden ? 0 : 1;
        const end = (d: number): Point => ({ x: grip.x + u.x * d * s, y: grip.y + u.y * d * s });
        return [
          line('fig-bar thin', end(-5.2), end(5.2)),
          line('fig-plate-edge', end(-5.6), end(-3.1)),
          line('fig-plate-edge', end(3.1), end(5.6)),
        ];
      };
      out.front.push(...one(j.elbow, j.wrist, j.hand, false));
      // The far hand's dumbbell: there from the front, tucked behind from the side.
      const second = one(j.elbow2, j.wrist2, j.hand2, Boolean(kit.one));
      if (front) out.front.push(...second);
      else out.behind.push(...second.map((shape) => ({ ...shape, cls: `${shape.cls} far` })));
      return;
    }
    case 'kettlebells': {
      const bell = (elbow: Point, wrist: Point, hand: Point, hidden: boolean): Shape[] => {
        const grip = mid(wrist, hand);
        const centre = kit.inline ? beyond(elbow, hand, 5.2) : { x: grip.x, y: grip.y + 5.6 };
        const r = hidden ? 0 : 4.3;
        return [line('fig-bar thin', grip, hidden ? grip : centre), circle('fig-weight', centre, r)];
      };
      out.front.push(...bell(j.elbow, j.wrist, j.hand, false));
      const second = bell(j.elbow2, j.wrist2, j.hand2, Boolean(kit.one) || (!front && !kit.both));
      if (front) out.front.push(...second);
      else out.behind.push(...second.map((shape) => ({ ...shape, cls: `${shape.cls} far` })));
      return;
    }
    case 'cable': {
      const from = spot(kit.from);
      const cls = kit.band ? 'fig-band' : 'fig-cable';
      if (kit.tower !== false && !kit.band) {
        out.behind.push(line('fig-frame', { x: from.x, y: Math.min(from.y, 12) }, { x: from.x, y: FLOOR }));
        out.behind.push(circle('fig-pulley', from, 2.2));
      }
      const to = kit.to ?? 'hands';
      if (to === 'ankle') {
        out.front.push(line(cls, from, j.ankle));
        return;
      }
      if (to === 'bar') {
        const a = mid(j.hand2, j.wrist2);
        const b = mid(j.hand, j.wrist);
        const grip = mid(a, b);
        out.front.push(line(cls, from, grip), line('fig-bar thin', beyond(b, a, 3), beyond(a, b, 3)));
        return;
      }
      const near = mid(j.hand, j.wrist);
      out.front.push(line(cls, from, near), circle('fig-hub', near, 1.5));
      if (front && to === 'hands') {
        const other = mid(j.hand2, j.wrist2);
        const mirrored = { x: 120 - from.x, y: from.y };
        if (kit.tower !== false && !kit.band) {
          out.behind.push(line('fig-frame', { x: mirrored.x, y: Math.min(from.y, 12) }, { x: mirrored.x, y: FLOOR }));
          out.behind.push(circle('fig-pulley', mirrored, 2.2));
        }
        out.front.push(line(cls, mirrored, other), circle('fig-hub', other, 1.5));
      }
      return;
    }
    case 'band': {
      const near = mid(j.hand, j.wrist);
      const from = kit.from === 'feet' ? mid(j.ankle, j.toe) : spot(kit.from);
      out.front.push(line('fig-band', from, near));
      if (front) {
        const other = mid(j.hand2, j.wrist2);
        const mirrored = kit.from === 'feet' ? mid(j.ankle2, j.toe2) : { x: 120 - from.x, y: from.y };
        out.front.push(line('fig-band', mirrored, other));
      }
      return;
    }
    case 'plate': {
      const at = front ? mid(mid(j.hand, j.wrist), mid(j.hand2, j.wrist2)) : beyond(j.elbow, j.hand, 2);
      out.front.push(circle('fig-weight', at, kit.r ?? 5.4), circle('fig-hub', at, 1.3));
      return;
    }
    case 'wheel': {
      const at = mid(j.hand, j.wrist);
      out.behind.push(circle('fig-plate', { x: at.x, y: FLOOR - 5.4 }, 5.2));
      out.front.push(circle('fig-hub', { x: at.x, y: FLOOR - 5.4 }, 1.4));
      return;
    }
    case 'pad': {
      const joint = kit.at === 'knee' ? j.knee : j.ankle;
      const pivot = spot(kit.pivot);
      out.behind.push(line('fig-frame', pivot, joint), circle('fig-pulley', pivot, 1.8));
      out.front.push(circle('fig-roller', joint, 3.3));
      return;
    }
    case 'footplate': {
      // Flat under the soles: parallel to the foot, a sole's thickness beyond it.
      const u = across(j.ankle, j.toe);
      const heel = beyond(j.toe, j.ankle, 5);
      const tip = beyond(j.ankle, j.toe, 5);
      const off = 4.2;
      out.behind.push(
        line('fig-pad', { x: heel.x + u.x * off, y: heel.y + u.y * off }, { x: tip.x + u.x * off, y: tip.y + u.y * off }),
      );
      return;
    }
    case 'bar': {
      const at = spot(kit.at);
      if (front) {
        const half = kit.wide ?? 30;
        out.behind.push(line('fig-bar', { x: at.x - half, y: at.y }, { x: at.x + half, y: at.y }));
        if (kit.posts) {
          out.behind.push(
            line('fig-frame', { x: at.x - half, y: at.y }, { x: at.x - half, y: FLOOR }),
            line('fig-frame', { x: at.x + half, y: at.y }, { x: at.x + half, y: FLOOR }),
          );
        }
        return;
      }
      if (kit.posts) out.behind.push(line('fig-frame', { x: at.x, y: at.y }, { x: at.x, y: FLOOR }));
      out.front.push(circle('fig-hub', at, 2));
      return;
    }
    case 'bench': {
      const from = spot(kit.from);
      const to = spot(kit.to);
      for (const x of kit.legs ?? []) {
        // A leg drops from wherever the pad is above that x.
        const t = Math.abs(to.x - from.x) < 0.01 ? 0 : (x - from.x) / (to.x - from.x);
        const top = { x, y: from.y + (to.y - from.y) * Math.min(1, Math.max(0, t)) };
        out.behind.push(line('fig-frame', top, { x, y: FLOOR }));
      }
      out.behind.push(line('fig-pad', from, to));
      return;
    }
    case 'box': {
      out.behind.push({
        tag: 'rect',
        cls: 'fig-box',
        attrs: { x: kit.x, y: kit.y, width: kit.w, height: kit.h, rx: 1.5 },
      });
      return;
    }
    case 'ball': {
      const base = kit.on ? j[kit.on] : { x: 0, y: 0 };
      out.behind.push(circle('fig-ball', { x: base.x + kit.at[0], y: base.y + kit.at[1] }, kit.r));
      return;
    }
    case 'frame': {
      out.behind.push(line('fig-frame', spot(kit.from), spot(kit.to)));
      return;
    }
    case 'load': {
      const base =
        kit.on === 'hands'
          ? front
            ? mid(mid(j.hand, j.wrist), mid(j.hand2, j.wrist2))
            : mid(j.hand, j.wrist)
          : j[kit.on];
      const at = { x: base.x + (kit.dx ?? 0), y: base.y + (kit.dy ?? 0) };
      if (kit.string) out.front.push(line('fig-cable', base, at));
      out.front.push(circle('fig-weight', at, kit.r ?? 4.6));
      return;
    }
    case 'rope': {
      const from = spot(kit.from);
      const near = mid(j.hand, j.wrist);
      const other = mid(j.hand2, j.wrist2);
      const wave = (to: Point): Shape => {
        // A rope thrown into a wave: it rises and falls once on its way to the anchor.
        const lift = kit.wave ? (to.y - 62) * 0.9 : 0;
        const c1 = { x: to.x + (from.x - to.x) * 0.33, y: to.y + (from.y - to.y) * 0.33 - lift };
        const c2 = { x: to.x + (from.x - to.x) * 0.66, y: to.y + (from.y - to.y) * 0.66 + lift };
        return {
          tag: 'path',
          cls: 'fig-rope',
          attrs: {
            d: `M${round(to.x)} ${round(to.y)} C${round(c1.x)} ${round(c1.y)} ${round(c2.x)} ${round(c2.y)} ${round(from.x)} ${round(from.y)}`,
          },
        };
      };
      out.behind.push(wave(other));
      out.front.push(wave(near));
      return;
    }
  }
}

export interface Scene {
  view: View;
  kit: readonly Kit[];
  hot: ReadonlySet<Part>;
  /** False for a figure hanging or climbing with nothing under it. */
  floor: boolean;
}

/** Every shape for one moment of one move, back to front. */
export function drawScene(scene: Scene, pose: FullPose): Shape[] {
  const joints = solve(pose, scene.view);
  const body = figure(joints, scene.view, scene.hot);
  const layers: Layers = { behind: [], front: [] };
  for (const kit of scene.kit) drawKit(kit, joints, scene.view, layers);
  const floor: Shape[] = scene.floor ? [line('fig-floor', { x: 8, y: FLOOR }, { x: 112, y: FLOOR })] : [];
  return [...floor, ...layers.behind, ...body.back, ...body.body, ...body.front, ...layers.front];
}
