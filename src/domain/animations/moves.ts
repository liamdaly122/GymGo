/**
 * Every movement the figure can perform.
 *
 * Each is written for the body, not for one exercise: a squat is a squat
 * whether the weight is a bar on the back, a kettlebell at the chest or
 * nothing. What is held is passed in (`Load`), and a few options pick the
 * version: a bench's angle, a bar's place. `resolve.ts` decides which
 * movement, load and options an exercise gets.
 *
 * Numbers are on the 120 grid. The figure faces right in the side view.
 */
import { FLOOR, GROUND, type Limb } from './rig';
import type { Kit } from './draw';
import type { Draft, Key, Spot } from './pose';

/** What is in the hands, or on the body. */
export type Load = 'barbell' | 'ezbar' | 'dumbbell' | 'kettlebell' | 'cable' | 'band' | 'plate' | 'ball' | 'machine' | 'none';

export interface Options {
  /** The version of the movement, where it has more than one. */
  style?: string;
  /** One arm or one leg works. */
  one?: boolean;
  /** The two sides take turns. */
  alternate?: boolean;
  seated?: boolean;
  /** An Olympic lift begun from the hang or from blocks, not from the floor. */
  hang?: boolean;
}

const G = GROUND;
/** The pelvis of a figure standing tall. */
const UP = G - 37.8;

/** An arm written for an upright torso, turned with the spine it hangs from. */
const rel = (spine: number, a: number, b: number, extra: Partial<Limb> = {}): Limb => ({
  a: a + spine - 180,
  b: b + spine - 180,
  ...extra,
});

/** The pelvis that puts the shoulders at `neck` for a spine at this lean. */
function under(neck: Spot, spine: number): Spot {
  const rad = (spine * Math.PI) / 180;
  return [neck[0] - Math.sin(rad) * 24, neck[1] - Math.cos(rad) * 24];
}

interface Held {
  cable?: Spot;
  bar?: 'hands' | 'back' | 'rack' | 'hips' | 'elbows';
  one?: boolean;
  along?: boolean;
  wide?: number;
  inline?: boolean;
  to?: 'hands' | 'hand' | 'bar';
  band?: 'feet' | Spot;
}

/** What to draw for a load, wherever this movement holds it. */
function held(load: Load, o: Held = {}): Kit[] {
  switch (load) {
    case 'barbell':
      return [{ kind: 'barbell', at: o.bar ?? 'hands', wide: o.wide }];
    case 'ezbar':
      return [{ kind: 'barbell', at: o.bar ?? 'hands', small: true, wide: o.wide ?? 24 }];
    case 'dumbbell':
      return [{ kind: 'dumbbells', one: o.one, along: o.along }];
    case 'kettlebell':
      return [{ kind: 'kettlebells', one: o.one, inline: o.inline, both: !o.one }];
    case 'cable':
      return o.cable ? [{ kind: 'cable', from: o.cable, to: o.to ?? (o.one ? 'hand' : 'hands') }] : [];
    case 'band':
      return [{ kind: 'band', from: o.band ?? o.cable ?? 'feet' }];
    case 'plate':
      return [{ kind: 'plate' }];
    case 'ball':
      return [{ kind: 'load', on: 'hands', r: 5 }];
    default:
      return [];
  }
}

const flatBench: Kit = { kind: 'bench', from: [29, 88.4], to: [73, 88.4], legs: [36, 67] };
const seat = (x: number, y: number, w = 18): Kit => ({ kind: 'bench', from: [x, y], to: [x + w, y], legs: [x + 4, x + w - 4] });
const backPad = (x: number, top: number, bottom: number): Kit => ({ kind: 'bench', from: [x, top], to: [x + 1.5, bottom] });

type Builder = (load: Load, o: Options) => Draft;

/* ------------------------------------------------------------------ legs */

const squat: Builder = (load, o) => {
  // Down to a box is any squat with something to sit back onto.
  const box = o.style === 'box';
  const style = (box ? undefined : o.style) ?? (load === 'none' ? 'body' : load === 'dumbbell' ? 'sides' : load === 'kettlebell' || load === 'plate' ? 'goblet' : 'back');
  const top: Key = { at: [57, UP], spine: 177, foot: [58, G] };
  const low: Key = { at: box ? [45, 84] : [46.5, 85], spine: 150, foot: [58, G] };
  const arms = (key: Key, bottom: boolean): Key => {
    const s = key.spine ?? 180;
    switch (style) {
      case 'front':
        return { ...key, hand: rel(s, 85, -105) };
      case 'goblet':
        return { ...key, hand: rel(s, 20, 160) };
      case 'sides':
        return { ...key, hand: { a: 0, b: 0 } };
      case 'overhead':
        return { ...key, hand: bottom ? [58.5, 39] : [58.5, 18.2] };
      case 'zercher':
        return { ...key, hand: rel(s, 25, 152) };
      case 'body':
        return { ...key, hand: bottom ? { a: 80, b: 88 } : { a: 5, b: 12 } };
      default:
        return { ...key, hand: rel(s, -30, 160) };
    }
  };
  const kit: Kit[] =
    style === 'back'
      ? load === 'machine'
        ? [{ kind: 'frame', from: [73, 20], to: [73, FLOOR] }, { kind: 'barbell', at: 'back' }]
        : load === 'none' || load === 'band'
          ? load === 'band' ? [{ kind: 'band', from: 'feet' }] : []
          : [{ kind: 'barbell', at: 'back' }]
      : style === 'front'
        ? load === 'kettlebell' ? [{ kind: 'kettlebells', both: true }] : [{ kind: 'barbell', at: 'rack' }]
        : style === 'goblet'
          ? [{ kind: 'load', on: 'hands', r: 4.6, dx: 1 }]
          : style === 'sides'
            ? held(load)
            : style === 'overhead'
              ? held(load === 'none' ? 'barbell' : load, { one: o.one })
              : style === 'zercher'
                ? [{ kind: 'barbell', at: 'elbows' }]
                : [];
  if (o.style === 'jump') {
    const dip: Key = { at: [50, 80], spine: 158, foot: [58, G], hand: { a: -25, b: -10 } };
    const air: Key = { at: [57, UP - 10], spine: 180, foot: [58, G - 9], toe: 42, hand: { a: 150, b: 165 } };
    return { view: 'side', keys: [dip, air], pace: 'snap', kit: load === 'barbell' ? [{ kind: 'barbell', at: 'back' }] : [] };
  }
  if (o.style === 'pistol') {
    const a: Key = { at: [57, UP], spine: 176, foot: [58, G], foot2: { a: 35, b: 30 }, hand: { a: 70, b: 80 } };
    const b: Key = { at: [44, 88], spine: 140, foot: [58, G], foot2: { a: 88, b: 86 }, hand: { a: 85, b: 88 } };
    return { view: 'side', keys: [a, b], kit: load === 'kettlebell' ? [{ kind: 'load', on: 'hands', r: 4.4 }] : [] };
  }
  if (o.style === 'sissy') {
    const a: Key = { at: [57, UP], spine: 180, foot: [58, G], hand: rel(180, 20, 160) };
    const b: Key = { at: [48, 84], spine: 205, foot: [58, G - 4], toe: 50, hand: rel(205, 20, 160) };
    return { view: 'side', keys: [a, b], kit: load === 'none' ? [] : [{ kind: 'load', on: 'hands', r: 4.6 }] };
  }
  const seatBox: Kit[] = box ? [{ kind: 'box', x: 29, y: 90.6, w: 22, h: FLOOR - 90.6 }] : [];
  return { view: 'side', keys: [arms(top, false), arms(low, true)], kit: [...seatBox, ...kit] };
};

const kneelingSquat: Builder = () => ({
  view: 'side',
  keys: [
    { at: [50, 83], spine: 178, foot: { a: 2, b: -88, c: -90 }, hand: rel(178, -30, 160) },
    { at: [40, 95], spine: 150, foot: { a: 55, b: -90, c: -90 }, hand: rel(150, -30, 160) },
  ],
  kit: [{ kind: 'barbell', at: 'back' }],
});

const legPress: Builder = (_load, o) => {
  const base: Key = { at: [44, 92], spine: -140, hand: [52, 93], toe: -132 };
  const out: Spot = [70.2, 65.8];
  const kit: Kit[] = [
    { kind: 'bench', from: [23, 78], to: [42, 99] },
    { kind: 'frame', from: [52, 104], to: [98, 58] },
    { kind: 'footplate' },
  ];
  if (o.style === 'calf') {
    return { view: 'side', keys: [{ ...base, foot: out, toe: -118 }, { ...base, foot: [71.5, 64.4], toe: -150 }], kit };
  }
  return { view: 'side', keys: [{ ...base, foot: out }, { ...base, foot: [59.6, 76.4] }], kit };
};

const lunge: Builder = (load, o) => {
  const style = o.style ?? 'split';
  const s = 178;
  const arms: Limb = load === 'barbell' ? rel(s, -30, 160) : load === 'dumbbell' || load === 'kettlebell' ? { a: 1, b: 2 } : rel(s, -28, 30);
  const kit = load === 'barbell' ? held(load, { bar: 'back' }) : held(load);
  if (style === 'stepup') {
    return {
      view: 'side',
      keys: [
        { at: [54, UP], spine: 174, foot: [68, 87.2], foot2: [52, G], hand: arms },
        { at: [68, UP - 18], spine: 178, foot: [68, 87.2], foot2: [65, 87.2], hand: arms },
      ],
      kit: [{ kind: 'box', x: 59, y: 90, w: 28, h: FLOOR - 90 }, ...kit],
    };
  }
  if (style === 'bulgarian') {
    return {
      view: 'side',
      keys: [
        { at: [54, 70], spine: s, foot: [68, G], foot2: [33, 87], toe2: -100, hand: arms },
        { at: [53, 84], spine: 172, foot: [68, G], foot2: [33, 87], toe2: -100, hand: arms },
      ],
      kit: [{ kind: 'bench', from: [22, 91.6], to: [39, 91.6], legs: [25, 36] }, ...kit],
    };
  }
  const up: Key = { at: [55, 73], spine: s, foot: [70, G], foot2: [37, G - 4], toe2: 55, hand: arms };
  const down: Key = { at: [55, 86], spine: s, foot: [70, G], foot2: [37, G - 4], toe2: 55, hand: arms };
  if (style === 'walking') {
    const stand: Key = { at: [55, UP], spine: s, foot: [56, G], foot2: [54, G], hand: arms };
    const other: Key = { ...down, foot: [37, G - 4], toe: 55, foot2: [70, G], toe2: 90 };
    return { view: 'side', keys: [stand, down, { ...stand }, other], pace: 'flow', kit };
  }
  return { view: 'side', keys: [up, down], kit };
};

const legExtension: Builder = (_load, o) => {
  const base: Key = { at: [40, 80], spine: 187, hand: [47, 84.5] };
  const chair: Kit[] = [seat(35, 85.6, 24), backPad(32, 57, 82)];
  if (o.style === 'curl') {
    return {
      view: 'side',
      keys: [{ ...base, foot: { a: 90, b: 78 } }, { ...base, foot: { a: 90, b: -32 } }],
      kit: [...chair, { kind: 'pad', pivot: [59.5, 80] }],
    };
  }
  return {
    view: 'side',
    keys: [{ ...base, foot: { a: 90, b: -8 } }, { ...base, foot: { a: 90, b: 84 } }],
    kit: [...chair, { kind: 'pad', pivot: [59.5, 80] }],
  };
};

const lyingLegCurl: Builder = () => ({
  view: 'side',
  keys: [
    { at: [56, 84], spine: 90, head: 100, hand: { a: 55, b: 15 }, foot: { a: -90, b: -90, c: 0 } },
    { at: [56, 84], spine: 90, head: 100, hand: { a: 55, b: 15 }, foot: { a: -90, b: -208, c: -118 } },
  ],
  kit: [{ kind: 'bench', from: [34, 89.6], to: [84, 89.6], legs: [41, 77] }, { kind: 'pad', pivot: [36.5, 84] }],
});

const standingLegCurl: Builder = () => ({
  view: 'side',
  keys: [
    { at: [55, UP], spine: 176, hand: [72, 58], foot: { a: 0, b: 0 }, foot2: { a: 0, b: 0 } },
    { at: [55, UP], spine: 176, hand: [72, 58], foot: { a: 4, b: -105, c: -15 }, foot2: { a: 0, b: 0 } },
  ],
  kit: [{ kind: 'frame', from: [74, 40], to: [74, FLOOR] }, { kind: 'pad', pivot: [55, UP + 19.5] }],
});

const ballLegCurl: Builder = () => ({
  view: 'side',
  keys: [
    { at: under([30, 100.5], -76), spine: -76, head: -92, hand: { a: 85, b: 90 }, foot: [88, 86], toe: 170 },
    { at: under([30, 100.5], -62), spine: -62, head: -92, hand: { a: 85, b: 90 }, foot: [74, 86], toe: 170 },
  ],
  kit: [{ kind: 'ball', at: [1, 11.5], r: 9.5, on: 'ankle' }],
});

const calfRaise: Builder = (load, o) => {
  if (o.seated) {
    const base: Key = { at: [40, 86.6], spine: 180, hand: [56, 82] };
    return {
      view: 'side',
      keys: [{ ...base, foot: [60, G] }, { ...base, foot: [60, G - 4.8], toe: 47 }],
      kit: [seat(31, 92, 18), { kind: 'load', on: 'ankle', r: 4.4, dx: -1, dy: -22 }],
    };
  }
  const arms: Limb = load === 'barbell' || load === 'machine' ? rel(180, -30, 160) : { a: 1, b: 2 };
  const kit: Kit[] = load === 'barbell' ? [{ kind: 'barbell', at: 'back' }] : load === 'machine' ? [{ kind: 'frame', from: [73, 24], to: [73, FLOOR] }, { kind: 'barbell', at: 'back' }] : held(load);
  return {
    view: 'side',
    keys: [
      { at: [57, UP], foot: [58, G], hand: arms },
      { at: [57, UP - 4.8], foot: [58, G - 4.8], toe: 47, hand: arms },
    ],
    kit,
  };
};

/* --------------------------------------------------------------- hinges */

const deadlift: Builder = (load, o) => {
  const style = o.style ?? 'floor';
  const top: Key = { at: [57, UP], spine: 179, foot: [58, G], hand: [59.5, 68.4] };
  const kit = held(load === 'none' || load === 'machine' || load === 'plate' ? 'barbell' : load, { cable: [94, 101], one: o.one });
  if (style === 'romanian') {
    return { view: 'side', keys: [top, { at: [51, 68.5], spine: 104, head: 118, foot: [58, G], hand: [63, 86] }], kit };
  }
  if (style === 'rack') {
    return {
      view: 'side',
      keys: [top, { at: [50, 70], spine: 135, head: 145, foot: [58, G], hand: [62.5, 78.4] }],
      kit: [...kit, { kind: 'frame', from: [80, 50], to: [80, FLOOR] }, { kind: 'frame', from: [66, 87], to: [80, 87] }],
    };
  }
  if (style === 'single') {
    return {
      view: 'side',
      keys: [
        { ...top, foot2: [56, G] },
        { at: [52, 68], spine: 98, head: 112, foot: [58, G], foot2: { a: -82, b: -86, c: 0 }, hand: [62, 90] },
      ],
      kit: held(load === 'none' ? 'kettlebell' : load, { one: true }),
    };
  }
  return { view: 'side', keys: [top, { at: [44.5, 81.4], spine: 112, head: 130, foot: [58, G], hand: [65.5, 97.4] }], kit };
};

const goodMorning: Builder = (load, o) => {
  if (o.seated) {
    const base: Key = { at: [42, 86.6], foot: [62, G] };
    return {
      view: 'side',
      keys: [{ ...base, spine: 178, hand: rel(178, -30, 160) }, { ...base, spine: 112, head: 125, hand: rel(112, -30, 160) }],
      kit: [seat(32, 92, 20), { kind: 'barbell', at: 'back' }],
    };
  }
  const kit: Kit[] = load === 'band' ? [{ kind: 'band', from: 'feet' }] : [{ kind: 'barbell', at: 'back' }];
  return {
    view: 'side',
    keys: [
      { at: [57, UP], spine: 178, foot: [58, G], hand: rel(178, -30, 160) },
      { at: [51, 68.5], spine: 106, head: 120, foot: [58, G], hand: rel(106, -30, 160) },
    ],
    kit,
  };
};

const swing: Builder = (load, o) => ({
  view: 'side',
  keys: [
    { at: [50, 71], spine: 116, head: 130, foot: [58, G], hand: { a: -28, b: -30 } },
    { at: [57, UP], spine: 182, foot: [58, G], hand: { a: 86, b: 88 } },
  ],
  pace: 'snap',
  kit: load === 'dumbbell' ? [{ kind: 'dumbbells', one: true, along: true }] : [{ kind: 'kettlebells', one: o.one ?? true, inline: true }],
});

const pullThrough: Builder = (load) => ({
  view: 'side',
  keys: [
    { at: [53, 69], spine: 108, head: 122, foot: [60, G], hand: [47, 82] },
    { at: [58, UP], spine: 180, foot: [60, G], hand: [57, 71] },
  ],
  kit: load === 'band' ? [{ kind: 'band', from: [12, 96] }] : [{ kind: 'cable', from: [12, 98] }],
});

const backExtension: Builder = (load, o) => {
  if (o.style === 'reverse') {
    return {
      view: 'side',
      keys: [
        { at: [58, 62], spine: -90, head: -80, hand: { a: -60, b: -100 }, foot: { a: 8, b: 4, c: 90 } },
        { at: [58, 62], spine: -90, head: -80, hand: { a: -60, b: -100 }, foot: { a: 86, b: 88, c: 170 } },
      ],
      kit: [{ kind: 'bench', from: [24, 67.6], to: [58, 67.6], legs: [30, 52] }],
    };
  }
  if (o.style === 'floor') {
    return {
      view: 'side',
      keys: [
        { at: [50, 101], spine: 90, head: 95, hand: rel(90, 150, -150), foot: { a: -90, b: -90, c: 0 } },
        { at: [50, 101], spine: 110, chest: 128, head: 138, hand: rel(128, 150, -150), foot: { a: -90, b: -90, c: 0 } },
      ],
    };
  }
  const legs: Limb = { a: -42, b: -42, c: 48 };
  const key = (spine: number): Key => ({ at: [58, 66], spine, head: spine + 8, foot: legs, hand: rel(spine, 15, 165) });
  return {
    view: 'side',
    keys: [key(138), key(62)],
    still: 0,
    kit: [
      { kind: 'bench', from: [66, 70], to: [54, 84], legs: [60] },
      { kind: 'frame', from: [60, 84], to: [32, 102] },
      { kind: 'pad', pivot: [38, 104] },
      ...(load === 'plate' || load === 'ball' ? [{ kind: 'load', on: 'neck', r: 4.4, dx: 5, dy: 9 } as Kit] : []),
    ],
  };
};

const hipThrust: Builder = (load, o) => {
  const bar: Kit[] = load === 'barbell' ? [{ kind: 'barbell', at: 'hips' }] : load === 'none' || load === 'machine' ? [] : [{ kind: 'load', on: 'pelvis', r: 4.4, dy: -7 }];
  if (o.style === 'floor' || o.style === 'ball') {
    const neck: Spot = [34, 100.5];
    const feet: Spot = o.style === 'ball' ? [82, 88] : [78, G];
    const lift = o.style === 'ball' ? -74 : -67;
    const leg2: Partial<Key> = o.one ? { foot2: { a: 150, b: 120 } } : {};
    return {
      view: 'side',
      keys: [
        { at: under(neck, -89), spine: -89, head: -92, foot: feet, hand: { a: 86, b: 90 }, ...leg2 },
        { at: under(neck, lift), spine: lift, head: -95, foot: feet, hand: { a: 86, b: 90 }, ...leg2 },
      ],
      kit: [...(o.style === 'ball' ? [{ kind: 'ball', at: [84, 97.4], r: 10 } as Kit] : []), ...bar],
    };
  }
  const neck: Spot = [40, 87];
  const low = under(neck, -118);
  const high = under(neck, -90);
  return {
    view: 'side',
    keys: [
      { at: low, spine: -118, head: -128, foot: [83.5, G], hand: [low[0] + 2, low[1] - 7.5] },
      { at: high, spine: -90, head: -100, foot: [83.5, G], hand: [high[0] + 2, high[1] - 7.5] },
    ],
    kit: [{ kind: 'bench', from: [23, 92.6], to: [42, 92.6], legs: [27, 38] }, ...bar],
  };
};

const gluteKickback: Builder = (load, o) => {
  if (o.style === 'flexion') {
    const base: Key = { at: [58, UP], spine: 180, hand: [40, 56], foot2: [57, G] };
    return {
      view: 'side',
      keys: [{ ...base, foot: { a: -6, b: -4 } }, { ...base, foot: { a: 86, b: 4 } }],
      kit: [{ kind: 'frame', from: [38, 30], to: [38, FLOOR] }, { kind: 'cable', from: [38, 101], to: 'ankle', tower: false, band: true }],
    };
  }
  if (load === 'cable' || load === 'band') {
    const base: Key = { at: [52, UP], spine: 168, hand: [72, 56], foot2: [53, G] };
    return {
      view: 'side',
      keys: [{ ...base, foot: { a: 2, b: 0 } }, { ...base, foot: { a: -40, b: -48, c: 40 } }],
      kit: [{ kind: 'frame', from: [74, 30], to: [74, FLOOR] }, { kind: 'cable', from: [74, 101], to: 'ankle', tower: false, band: load === 'band' }],
    };
  }
  const base: Key = { at: [50, 84.5], spine: 96, head: 104, hand: [74, 103.4], foot2: { a: 8, b: -88, c: -90 } };
  return {
    view: 'side',
    keys: [{ ...base, foot: { a: 8, b: -88, c: -90 } }, { ...base, foot: { a: -94, b: -102, c: -90 } }],
  };
};

const gluteHamRaise: Builder = () => ({
  view: 'side',
  keys: [
    { at: [46, 82.4], spine: 178, foot: { a: 0, b: -90, c: -90 }, hand: rel(178, 20, 160) },
    { at: [62.9, 92.2], spine: 108, head: 118, foot: { a: -60, b: -90, c: -90 }, hand: rel(108, 20, 160) },
  ],
  still: 1,
  kit: [{ kind: 'bench', from: [36, 106], to: [56, 106] }, { kind: 'load', on: 'ankle', r: 3.2, dy: -6 }],
});

/* --------------------------------------------------------------- presses */

const benchPress: Builder = (load, o) => {
  const style = o.style ?? 'flat';
  const down: Limb = { a: 180, b: 180, la: style === 'floor' ? -0.06 : -0.55 };
  const up: Limb = { a: 180, b: 180 };
  const other = (limb: Limb): Limb => (o.one ? { a: 110, b: 100 } : limb);
  const gear = held(load === 'none' || load === 'machine' || load === 'plate' ? 'barbell' : load, { cable: [44, 104], one: o.one });
  const smith: Kit[] = load === 'machine' ? [{ kind: 'frame', from: [44, 30], to: [44, FLOOR] }] : [];
  if (style === 'incline') {
    const base: Key = { at: [66, 90], spine: -125, head: -125, foot: [86, G] };
    return {
      view: 'side',
      keys: [{ ...base, hand: down, hand2: other(down) }, { ...base, hand: up, hand2: other(up) }],
      kit: [{ kind: 'bench', from: [36.5, 76.5], to: [62.6, 95], legs: [44] }, { kind: 'bench', from: [62.6, 95.6], to: [76, 95.6], legs: [72] }, ...smith, ...gear],
    };
  }
  if (style === 'decline') {
    const base: Key = { at: [62, 80], spine: -75, head: -75, foot: [81, 87] };
    return {
      view: 'side',
      keys: [{ ...base, hand: down, hand2: other(down) }, { ...base, hand: up, hand2: other(up) }],
      kit: [{ kind: 'bench', from: [31, 94.6], to: [64.5, 85.6], legs: [36, 60] }, { kind: 'load', on: 'ankle', r: 3, dx: -3, dy: -4 }, ...smith, ...gear],
    };
  }
  if (style === 'floor') {
    const base: Key = { at: [66, 101], spine: -90, head: -90, foot: [86, G] };
    return { view: 'side', keys: [{ ...base, hand: down, hand2: other(down) }, { ...base, hand: up, hand2: other(up) }], kit: gear };
  }
  const base: Key = { at: [66, 82], spine: -90, head: -90, foot: [84, G] };
  return {
    view: 'side',
    keys: [{ ...base, hand: down, hand2: other(down) }, { ...base, hand: up, hand2: other(up) }],
    kit: [flatBench, ...smith, ...gear],
  };
};

const chestPressSeated: Builder = (load) => {
  if (load === 'cable' || load === 'band') {
    const base: Key = { at: [52, 69.5], spine: 172, foot: [65, G], foot2: [40, G - 2], toe2: 70 };
    return {
      view: 'side',
      keys: [{ ...base, hand: [61, 47] }, { ...base, hand: [77.5, 45.5] }],
      kit: held(load, { cable: [12, 46] }),
    };
  }
  const base: Key = { at: [42, 86], spine: 184, foot: [62, G] };
  return {
    view: 'side',
    keys: [{ ...base, hand: [52.5, 64] }, { ...base, hand: [66, 63] }],
    kit: [seat(33, 91.6, 20), backPad(34, 58, 86), { kind: 'frame', from: [84, 40], to: [84, FLOOR] }, { kind: 'cable', from: [84, 63], tower: false }],
  };
};

const pushUp: Builder = (_load, o) => {
  const style = o.style ?? 'flat';
  if (style === 'incline') {
    return {
      view: 'side',
      keys: [
        { at: [43, 76], spine: 128, hand: [74, 81.4], foot: [15, 101.5], toe: 20 },
        { at: [46, 82], spine: 118, hand: [74, 81.4], foot: [15, 101.5], toe: 20 },
      ],
      kit: [{ kind: 'box', x: 69, y: 84.6, w: 24, h: FLOOR - 84.6 }],
    };
  }
  if (style === 'decline') {
    return {
      view: 'side',
      keys: [
        { at: [49, 81.5], spine: 96, hand: [76, 103], foot: [13.5, 84], toe: 10 },
        { at: [50.5, 88], spine: 84, hand: [76, 103], foot: [13.5, 84], toe: 10 },
      ],
      kit: [o.seated ? { kind: 'ball', at: [14, 97], r: 10 } : { kind: 'box', x: 4, y: 87.4, w: 22, h: FLOOR - 87.4 }],
    };
  }
  if (style === 'handstand') {
    const legs: Limb = { a: 180, b: 180, c: 170 };
    return {
      view: 'side',
      keys: [
        { at: [60, 54], spine: 0, head: 0, hand: [61, 103], foot: legs, elbow: 1 },
        { at: [60, 66], spine: 0, head: 0, hand: [61, 103], foot: legs, elbow: 1 },
      ],
      kit: [{ kind: 'frame', from: [52, 8], to: [52, FLOOR] }],
    };
  }
  if (style === 'climber') {
    const base: Key = { at: [48.5, 86], spine: 108, hand: [72, 103] };
    return {
      view: 'side',
      keys: [
        { ...base, foot: [46, 99], toe: 30, foot2: [14.5, 101.5], toe2: 20 },
        { ...base, foot: [14.5, 101.5], toe: 20, foot2: [46, 99], toe2: 30 },
      ],
      pace: 'walk',
    };
  }
  return {
    view: 'side',
    keys: [
      { at: [48.5, 86], spine: 108, hand: [72, 103], foot: [14, 101.7], toe: 20 },
      { at: [51.2, 94], spine: 99, hand: [74, 103], foot: [14, 101.7], toe: 20 },
    ],
  };
};

const dip: Builder = (load, o) => {
  if (o.style === 'bench') {
    return {
      view: 'side',
      keys: [
        { at: [46, 82], spine: 192, hand: [40, 84], foot: [76, 103], toe: 150 },
        { at: [47, 94], spine: 190, hand: [40, 84], foot: [76, 103], toe: 150 },
      ],
      kit: [{ kind: 'bench', from: [22, 88.4], to: [42, 88.4], legs: [26, 38] }, ...(load === 'plate' ? [{ kind: 'load', on: 'pelvis', r: 4.2, dx: 8, dy: -5 } as Kit] : [])],
    };
  }
  const legs: Limb = { a: 8, b: -82, c: -10 };
  return {
    view: 'side',
    keys: [
      { at: [57.3, 64], spine: 176, hand: [60, 66], foot: legs },
      { at: [48.6, 76.8], spine: 162, hand: [60, 66], foot: legs },
    ],
    kit: [{ kind: 'bar', at: [60, 67.6], posts: true }],
  };
};

const overheadPress: Builder = (load, o) => {
  const y = o.seated ? 84 : UP;
  const base: Key = o.seated
    ? { at: [60, y], foot: { a: 14, b: 2, la: 0.32, lb: 0.8 } }
    : { at: [60, y], foot: [67.5, G] };
  const low: Spot = [76, y - 26.4];
  const high: Spot = [72, y - 49.7];
  const rest: Limb = { a: 25, b: -40 };
  const gear = held(load === 'none' || load === 'machine' ? 'barbell' : load, { cable: [100, 104], one: o.one, wide: 30, band: 'feet' });
  const kit: Kit[] = [...(o.seated ? [seat(46, 90.6, 28)] : []), ...gear];
  if (o.one) {
    return { view: 'front', keys: [{ ...base, hand: low, hand2: rest }, { ...base, hand: high, hand2: rest }], kit };
  }
  if (o.alternate) {
    return {
      view: 'front',
      keys: [{ ...base, hand: high, hand2: [44, low[1]] }, { ...base, hand: low, hand2: [48, high[1]] }],
      still: 0,
      kit,
    };
  }
  return { view: 'front', keys: [{ ...base, hand: low }, { ...base, hand: high }], kit };
};

/** A press with the legs in it, seen from the side so the dip shows. */
const pushPress: Builder = (load, o) => {
  const gear = held(load === 'none' ? 'barbell' : load, { one: o.one });
  const rack = (spine: number): Limb => rel(spine, 85, -105);
  const stand: Key = { at: [57, UP], spine: 178, foot: [58, G], hand: rack(178) };
  const top: Key = { at: [57, UP], spine: 180, foot: [58, G], hand: [58.5, 18.2] };
  if (o.style === 'thruster') {
    return { view: 'side', keys: [{ at: [46.5, 85], spine: 152, foot: [58, G], hand: rack(152) }, top], kit: gear };
  }
  const dipKey: Key = { at: [55, 73], spine: 176, foot: [58, G], hand: rack(176) };
  return { view: 'side', keys: [stand, dipKey, top], pace: 'flow', still: 2, kit: gear };
};

/* ------------------------------------------------- shoulders, from the front */

const lateralRaise: Builder = (load, o) => {
  const y = o.seated ? 84 : UP;
  const base: Key = o.seated ? { at: [60, y], foot: { a: 14, b: 2, la: 0.32, lb: 0.8 } } : { at: [60, y], foot: [67.5, G] };
  const kit: Kit[] = [...(o.seated ? [seat(46, 90.6, 28)] : []), ...held(load, { cable: [12, 102], one: o.one, to: 'hand' })];
  const down: Limb = { a: 8, b: 10 };
  const up: Limb = { a: 86, b: 90 };
  if (o.style === 'bent') {
    const bent: Key = { ...base, spineLen: 0.42 };
    return {
      view: 'front',
      keys: [{ ...bent, hand: { a: 3, b: 4 } }, { ...bent, hand: { a: 78, b: 84 } }],
      kit: held(load, { cable: [12, 102] }),
    };
  }
  if (o.one) {
    const rest: Limb = { a: 6, b: 4 };
    return { view: 'front', keys: [{ ...base, hand: down, hand2: rest }, { ...base, hand: up, hand2: rest }], kit };
  }
  if (o.alternate) {
    return { view: 'front', keys: [{ ...base, hand: up, hand2: down }, { ...base, hand: down, hand2: up }], still: 0, kit };
  }
  return { view: 'front', keys: [{ ...base, hand: down }, { ...base, hand: up }], kit };
};

const frontRaise: Builder = (load, o) => {
  const base: Key = { at: [57, UP], foot: [58, G] };
  const top = o.style === 'overhead' ? { a: 172, b: 176 } : { a: 88, b: 92 };
  return {
    view: 'side',
    keys: [{ ...base, hand: { a: 4, b: 8 } }, { ...base, hand: top }],
    kit: held(load, { cable: [18, 102], band: 'feet' }),
  };
};

const uprightRow: Builder = (load) => {
  const base: Key = { at: [60, UP], foot: [67.5, G] };
  return {
    view: 'front',
    keys: [
      { ...base, hand: { a: -9, b: -9 } },
      { ...base, hand: { a: 105, b: -75, la: 0.75, lb: 0.9 } },
    ],
    kit: held(load === 'none' || load === 'machine' ? 'barbell' : load, { cable: [60, 104], to: 'bar', wide: 26, band: 'feet' }),
  };
};

const shrug: Builder = (load) => {
  const base: Key = { at: [60, UP], foot: [67.5, G], hand: { a: 6, b: 3 } };
  return {
    view: 'front',
    keys: [{ ...base }, { ...base, shrug: 4.8 }],
    kit: held(load === 'none' || load === 'machine' ? 'barbell' : load, { cable: [60, 104], to: 'bar', wide: 30 }),
  };
};

const rotation: Builder = (load, o) => {
  const base: Key = { at: [60, UP], foot: [67.5, G], hand2: { a: 5, b: 3 } };
  const inward = o.style === 'internal';
  const tucked: Limb = { a: 3, b: 90, lb: inward ? 1 : -0.45 };
  const turned: Limb = { a: 3, b: 90, lb: inward ? -0.45 : 1 };
  const from: Spot = inward ? [108, 56] : [12, 56];
  return {
    view: 'front',
    keys: [{ ...base, hand: tucked }, { ...base, hand: turned }],
    kit: load === 'dumbbell' ? [{ kind: 'dumbbells', one: true, along: true }] : [{ kind: 'cable', from, to: 'hand', band: load === 'band' }],
  };
};

/* ------------------------------------------------------- chest, from the front */

const fly: Builder = (load, o) => {
  const style = o.style ?? 'lying';
  if (style === 'crossover' || style === 'low') {
    const base: Key = { at: [60, UP], foot: [68, G] };
    const high = style === 'crossover';
    return {
      view: 'front',
      keys: [
        { ...base, hand: high ? { a: 112, b: 118 } : { a: 32, b: 38 } },
        { ...base, hand: high ? { a: -10, b: -22 } : { a: 62, b: -58, la: 0.8 } },
      ],
      kit: [{ kind: 'cable', from: high ? [108, 16] : [108, 102], band: load === 'band' }],
    };
  }
  if (style === 'apart') {
    const base: Key = { at: [60, UP], foot: [67.5, G] };
    return {
      view: 'front',
      keys: [{ ...base, hand: { a: 90, b: 90, la: -0.2, lb: -0.3 } }, { ...base, hand: { a: 92, b: 92 } }],
      kit: load === 'band' || load === 'none' ? [] : held(load, { cable: [60, 104] }),
    };
  }
  if (style === 'deck' || style === 'reverse') {
    const base: Key = { at: [60, 84], foot: { a: 14, b: 2, la: 0.32, lb: 0.8 } };
    const chair: Kit[] = [seat(46, 90.6, 28), { kind: 'bench', from: [60, 54], to: [60, 86] }];
    if (style === 'reverse') {
      return {
        view: 'front',
        keys: [{ ...base, hand: { a: 90, b: 90, la: -0.2, lb: -0.3 } }, { ...base, hand: { a: 92, b: 92 } }],
        kit: chair,
      };
    }
    return {
      view: 'front',
      keys: [{ ...base, hand: { a: 90, b: 180 } }, { ...base, hand: { a: 90, b: 180, la: -0.2 } }],
      still: 0,
      kit: chair,
    };
  }
  // Lying on a bench, seen from above: the arms open wide and close over the chest.
  const base: Key = { at: [60, 80], foot: { a: 24, b: 4, lb: 0.75 } };
  const open: Limb = { a: 94, b: 100 };
  const shut: Limb = { a: 94, b: 100, la: -0.25, lb: -0.25 };
  const rest: Limb = { a: 30, b: 20, la: 0.5 };
  return {
    view: 'front',
    keys: [
      { ...base, hand: open, hand2: o.one ? rest : undefined },
      { ...base, hand: shut, hand2: o.one ? rest : undefined },
    ],
    still: 0,
    floor: false,
    kit: [{ kind: 'bench', from: [60, 34], to: [60, 96] }, ...held(load, { cable: [108, 92], one: o.one })],
  };
};

/* ------------------------------------------------------------------ pulls */

const pulldown: Builder = (load, o) => {
  const base: Key = { at: [60, 85], foot: { a: 14, b: 2, la: 0.32, lb: 0.8 } };
  const close = o.style === 'close';
  const top: Spot = close ? [66, 35.4] : [81, 37.5];
  const low: Spot = close ? [66, 60] : [78, 58];
  const rest: Limb = { a: 20, b: -30 };
  const rig: Kit[] = [seat(46, 91.6, 28), { kind: 'frame', from: [40, 9], to: [80, 9] }];
  if (o.one) {
    return {
      view: 'front',
      keys: [{ ...base, hand: [72, 35.4], hand2: rest }, { ...base, hand: [76, 59], hand2: rest }],
      kit: [...rig, { kind: 'cable', from: [72, 9], to: 'hand', tower: false, band: load === 'band' }],
    };
  }
  return {
    view: 'front',
    keys: [{ ...base, hand: top }, { ...base, hand: low }],
    kit: [...rig, { kind: 'cable', from: [60, 9], to: 'bar', tower: false, band: load === 'band' }],
  };
};

const pullUp: Builder = (load, o) => {
  const close = o.style === 'close';
  const grip: Spot = close ? [67, 22] : [77, 22];
  const legs: Limb = { a: 3, b: 3 };
  const hangY = close ? 72.4 : 71.2;
  const extra: Kit[] = load === 'plate' || load === 'dumbbell' ? [{ kind: 'load', on: 'pelvis', r: 4.4, dy: 9 }] : load === 'band' ? [{ kind: 'band', from: [108, 22] }] : [];
  if (o.style === 'scapular') {
    return {
      view: 'front',
      keys: [{ at: [60, hangY], hand: grip, foot: legs }, { at: [60, hangY - 4.5], hand: grip, foot: legs, shrug: -4 }],
      floor: false,
      kit: [{ kind: 'bar', at: [60, 22], wide: 30 }],
    };
  }
  return {
    view: 'front',
    keys: [
      { at: [60, hangY], hand: grip, foot: legs },
      { at: [60, 51], hand: grip, foot: legs },
    ],
    floor: false,
    kit: [{ kind: 'bar', at: [60, 22], wide: 30 }, ...extra],
  };
};

const row: Builder = (load, o) => {
  const style = o.style ?? 'bent';
  if (style === 'seated' || style === 'machine' || style === 'high') {
    const base: Key = { at: [44, 88.5], foot: [77, 95], toe: 162 };
    const machine = style === 'machine';
    const from: Spot = style === 'high' ? [98, 30] : [98, 74];
    const start: Spot = style === 'high' ? [66, 46] : [70, 71];
    return {
      view: 'side',
      keys: [
        { ...base, spine: machine ? 180 : 174, hand: start, hand2: o.one ? { a: 20, b: 60 } : undefined },
        { ...base, spine: machine ? 180 : 186, hand: [51, 74], hand2: o.one ? { a: 20, b: 60 } : undefined },
      ],
      kit: [
        seat(33, 94.2, 24),
        ...(machine
          ? [{ kind: 'bench', from: [56, 62], to: [56, 86] } as Kit, { kind: 'frame', from: [98, 40], to: [98, FLOOR] } as Kit, { kind: 'cable', from: [98, 72], tower: false } as Kit]
          : [{ kind: 'frame', from: [81, 86], to: [81, 100] } as Kit, { kind: 'cable', from, band: load === 'band' } as Kit]),
      ],
    };
  }
  if (style === 'bench') {
    // One hand and one knee on a bench, the other arm rowing.
    const base: Key = {
      at: [50, 68],
      spine: 97,
      head: 108,
      foot: [47, G],
      foot2: { a: 25, b: -85, c: -90 },
      hand2: [74, 87],
    };
    return {
      view: 'side',
      keys: [{ ...base, hand: [72, 90] }, { ...base, hand: [63, 72] }],
      kit: [{ kind: 'bench', from: [52, 90.6], to: [86, 90.6], legs: [57, 81] }, ...held(load === 'none' ? 'dumbbell' : load, { one: true, along: true, cable: [98, 100] })],
    };
  }
  if (style === 'incline') {
    const base: Key = { at: [44, 80], spine: 128, head: 138, foot: [27, 102], toe: 25 };
    return {
      view: 'side',
      keys: [{ ...base, hand: [63, 90.5] }, { ...base, hand: [55.5, 78] }],
      kit: [{ kind: 'bench', from: [42, 88], to: [70, 66], legs: [50, 64] }, ...held(load === 'none' ? 'dumbbell' : load, { along: true })],
    };
  }
  if (style === 'inverted') {
    return {
      view: 'side',
      keys: [
        { at: [62.7, 91.6], spine: -108.5, head: -108, hand: [46, 58.6], foot: [99.5, 103], toe: 180 },
        { at: [69.5, 80.7], spine: -127.7, head: -125, hand: [46, 58.6], foot: [99.5, 103], toe: 180 },
      ],
      kit: [{ kind: 'bar', at: [46, 58], posts: true }],
    };
  }
  if (style === 'renegade') {
    const base: Key = { at: [48.5, 86], spine: 108, foot: [14.5, 101.5], toe: 20, hand2: [72, 98] };
    return {
      view: 'side',
      keys: [{ ...base, hand: [72, 98] }, { ...base, hand: [62, 82] }],
      kit: [{ kind: 'kettlebells', both: true }],
    };
  }
  const base: Key = { at: [48, 70], spine: 122, head: 134, foot: [58, G] };
  const rest: Limb = { a: 10, b: 20 };
  return {
    view: 'side',
    keys: [
      { ...base, hand: [67, 82.6], hand2: o.one ? rest : undefined },
      { ...base, hand: [57.5, 70.5], hand2: o.one ? rest : undefined },
    ],
    kit: held(load === 'none' || load === 'machine' ? 'barbell' : load, { cable: [98, 100], one: o.one, along: true }),
  };
};

const facePull: Builder = (load) => {
  const base: Key = { at: [50, UP], spine: 184, foot: [60, G], foot2: [43, G] };
  return {
    view: 'side',
    keys: [
      { ...base, hand: { a: 98, b: 100 } },
      { ...base, hand: { a: 100, b: 150, la: -0.15, lb: 0.6 } },
    ],
    kit: [{ kind: 'cable', from: [102, 32], band: load === 'band' }],
  };
};

const pullover: Builder = (load, o) => {
  if (o.style === 'standing') {
    const base: Key = { at: [50, UP], spine: 172, foot: [56, G] };
    return {
      view: 'side',
      keys: [{ ...base, hand: { a: 122, b: 118 } }, { ...base, hand: { a: 14, b: 8 } }],
      kit: [{ kind: 'cable', from: [88, 12], band: load === 'band' }],
    };
  }
  const base: Key = { at: [66, 82], spine: -90, head: -90, foot: [84, G] };
  return {
    view: 'side',
    keys: [{ ...base, hand: { a: 180, b: 184 } }, { ...base, hand: { a: 252, b: 238 } }],
    kit: [flatBench, ...held(load === 'none' ? 'dumbbell' : load, { one: true, along: true })],
  };
};

/* ------------------------------------------------------------------- arms */

const curl: Builder = (load, o) => {
  const style = o.style ?? 'stand';
  const down: Limb = { a: 2, b: 6 };
  const up: Limb = { a: 6, b: 150 };
  const gear = held(load === 'none' || load === 'machine' ? 'barbell' : load, { cable: [92, 102], one: o.one, along: style === 'hammer', band: 'feet' });
  const pair = (base: Key, low: Limb, high: Limb): Key[] => {
    if (o.alternate) return [{ ...base, hand: high, hand2: low }, { ...base, hand: low, hand2: high }];
    if (o.one) return [{ ...base, hand: low, hand2: { a: 0, b: 2 } }, { ...base, hand: high, hand2: { a: 0, b: 2 } }];
    return [{ ...base, hand: low }, { ...base, hand: high }];
  };
  if (style === 'preacher') {
    const base: Key = { at: [40, 86.6], spine: 170, foot: [58, G] };
    return {
      view: 'side',
      keys: pair(base, { a: 42, b: 48 }, { a: 42, b: 168 }),
      kit: [seat(31, 92, 18), { kind: 'bench', from: [47.5, 67], to: [60, 80.6] }, { kind: 'frame', from: [57, 80], to: [57, FLOOR] }, ...gear],
    };
  }
  if (style === 'incline') {
    const base: Key = { at: [46, 90], spine: -155, head: -155, foot: [66, G] };
    return {
      view: 'side',
      keys: pair(base, { a: -4, b: 0 }, { a: -2, b: 150 }),
      kit: [{ kind: 'bench', from: [28.5, 66], to: [41, 93] }, { kind: 'bench', from: [41, 95.6], to: [56, 95.6], legs: [44, 53] }, ...gear],
    };
  }
  if (style === 'spider') {
    const base: Key = { at: [44, 80], spine: 128, head: 138, foot: [27, 102], toe: 25 };
    return {
      view: 'side',
      keys: pair(base, { a: 4, b: 8 }, { a: 8, b: 150 }),
      kit: [{ kind: 'bench', from: [42, 88], to: [70, 66], legs: [50, 64] }, ...gear],
    };
  }
  if (style === 'seated') {
    const base: Key = { at: [44, 86.6], foot: [62, G] };
    return { view: 'side', keys: pair(base, down, up), kit: [seat(35, 92, 18), ...gear] };
  }
  if (style === 'high') {
    const base: Key = { at: [60, UP], foot: [67.5, G] };
    return {
      view: 'front',
      keys: [{ ...base, hand: { a: 95, b: 95 } }, { ...base, hand: { a: 95, b: 215 } }],
      kit: [{ kind: 'cable', from: [112, 30] }],
    };
  }
  if (style === 'lying') {
    const base: Key = { at: [66, 82], spine: -90, head: -90, foot: [84, G] };
    return { view: 'side', keys: pair(base, { a: 176, b: 180 }, { a: 176, b: 300 }), kit: [flatBench, { kind: 'cable', from: [24, 20], to: 'hands' }] };
  }
  const base: Key = { at: [57, UP], foot: [58, G] };
  return { view: 'side', keys: pair(base, down, up), kit: gear };
};

const wristCurl: Builder = (load, o) => {
  if (o.style === 'standing') {
    const base: Key = { at: [57, UP], foot: [58, G] };
    return {
      view: 'side',
      keys: [{ ...base, hand: { a: -6, b: -8, c: -8 } }, { ...base, hand: { a: -6, b: -8, c: -75 } }],
      kit: held(load === 'none' ? 'barbell' : load),
    };
  }
  const base: Key = { at: [40, 86.6], spine: 160, foot: [60, G] };
  const down = o.style === 'reverse';
  return {
    view: 'side',
    keys: [
      { ...base, hand: { a: 25, b: 88, c: down ? 60 : 128 } },
      { ...base, hand: { a: 25, b: 88, c: down ? 128 : 48 } },
    ],
    kit: [seat(31, 92, 18), ...held(load === 'none' || load === 'machine' ? 'barbell' : load, { cable: [96, 102], one: o.one })],
  };
};

const wristRoller: Builder = () => {
  const base: Key = { at: [57, UP], foot: [58, G] };
  return {
    view: 'side',
    keys: [{ ...base, hand: { a: 82, b: 88, c: 55 } }, { ...base, hand: { a: 82, b: 88, c: 125 } }],
    pace: 'walk',
    kit: [{ kind: 'load', on: 'hands', r: 3.6, dy: 16, string: true }],
  };
};

const pushdown: Builder = (load, o) => {
  const base: Key = { at: [52, UP], spine: 174, foot: [56, G] };
  return {
    view: 'side',
    keys: [
      { ...base, hand: { a: 6, b: 128 }, hand2: o.one ? { a: 0, b: 2 } : undefined },
      { ...base, hand: { a: 6, b: 8 }, hand2: o.one ? { a: 0, b: 2 } : undefined },
    ],
    kit: [{ kind: 'cable', from: [80, 12], band: load === 'band' }],
  };
};

const tricepsExtension: Builder = (load, o) => {
  const style = o.style ?? 'overhead';
  const gear = held(load === 'none' || load === 'machine' ? 'ezbar' : load, { cable: [20, 98], one: o.one, along: true, band: 'feet' });
  if (style === 'lying' || style === 'incline' || style === 'decline') {
    const flat: Key = { at: [66, 82], spine: -90, head: -90, foot: [84, G] };
    const base: Key =
      style === 'incline'
        ? { at: [66, 90], spine: -125, head: -125, foot: [86, G] }
        : style === 'decline'
          ? { at: [62, 80], spine: -75, head: -75, foot: [81, 87] }
          : flat;
    const bench: Kit[] =
      style === 'incline'
        ? [{ kind: 'bench', from: [36.5, 76.5], to: [62.6, 95], legs: [44] }, { kind: 'bench', from: [62.6, 95.6], to: [76, 95.6], legs: [72] }]
        : style === 'decline'
          ? [{ kind: 'bench', from: [31, 94.6], to: [64.5, 85.6], legs: [36, 60] }]
          : [flatBench];
    const lean = style === 'incline' ? -30 : 0;
    return {
      view: 'side',
      keys: [
        { ...base, hand: { a: -172 + lean, b: -98 + lean } },
        { ...base, hand: { a: -172 + lean, b: -176 + lean } },
      ],
      kit: [...bench, ...held(load === 'none' || load === 'machine' ? 'ezbar' : load, { cable: [14, 100], one: o.one })],
    };
  }
  if (style === 'kickback') {
    const base: Key = { at: [48, 70], spine: 105, head: 118, foot: [58, G], hand2: { a: -8, b: 30 } };
    return {
      view: 'side',
      keys: [{ ...base, hand: { a: -75, b: 5 } }, { ...base, hand: { a: -75, b: -80 } }],
      kit: held(load === 'none' ? 'dumbbell' : load, { one: true, along: true, cable: [96, 100] }),
    };
  }
  const base: Key = o.seated ? { at: [44, 86.6], foot: [62, G] } : { at: [57, UP], foot: [58, G] };
  return {
    view: 'side',
    keys: [
      { ...base, hand: { a: 172, b: -14 }, hand2: o.one ? { a: 0, b: 3 } : undefined },
      { ...base, hand: { a: 174, b: -176 }, hand2: o.one ? { a: 0, b: 3 } : undefined },
    ],
    kit: [...(o.seated ? [seat(35, 92, 18)] : []), ...gear],
  };
};

/* ------------------------------------------------------------------- core */

const crunch: Builder = (load, o) => {
  const style = o.style ?? 'floor';
  if (style === 'seated') {
    const base: Key = { at: [44, 86.6], foot: [62, G] };
    return {
      view: 'side',
      keys: [
        { ...base, spine: 180, hand: rel(180, 20, 160) },
        { ...base, spine: 156, chest: 116, head: 104, hand: rel(116, 20, 160) },
      ],
      kit: [seat(35, 92, 18), backPad(36, 60, 86)],
    };
  }
  if (style === 'cable') {
    const legs: Limb = { a: 5, b: -88, c: -90 };
    return {
      view: 'side',
      keys: [
        { at: [44, 84.5], spine: 172, foot: legs, hand: [52, 53] },
        { at: [44, 84.5], spine: 140, chest: 95, head: 80, foot: legs, hand: [71, 68.5] },
      ],
      kit: [{ kind: 'cable', from: [82, 10], band: load === 'band' }],
    };
  }
  if (style === 'situp' || style === 'decline') {
    const decline = style === 'decline';
    const at: Spot = decline ? [58, 88] : [52, 101];
    const feet: Spot = decline ? [80, 82] : [74, G];
    const flat = decline ? -74 : -90;
    const arms = (chest: number): Limb => rel(chest, 20, 160);
    return {
      view: 'side',
      keys: [
        { at, spine: flat, head: flat, foot: feet, hand: arms(flat) },
        { at, spine: -158, chest: -166, head: -170, foot: feet, hand: arms(-166) },
      ],
      kit: [
        ...(decline ? [{ kind: 'bench', from: [28, 102], to: [62, 92.8] } as Kit, { kind: 'frame', from: [62, 92], to: [80, 86] } as Kit] : []),
        ...(load === 'plate' || load === 'ball' || load === 'barbell' ? [{ kind: 'load', on: 'hands', r: 4.4 } as Kit] : []),
      ],
    };
  }
  if (style === 'ball') {
    const at: Spot = [58, 82];
    return {
      view: 'side',
      keys: [
        { at, spine: -84, chest: -76, head: -80, foot: [80, G], hand: rel(-76, 20, 160) },
        { at, spine: -110, chest: -140, head: -150, foot: [80, G], hand: rel(-140, 20, 160) },
      ],
      kit: [{ kind: 'ball', at: [45, 97], r: 11 }],
    };
  }
  if (style === 'reverse') {
    const neck: Spot = [20, 101];
    return {
      view: 'side',
      keys: [
        { at: under(neck, -90), spine: -90, head: -90, hand: { a: 88, b: 90 }, foot: { a: 140, b: 60 } },
        { at: under(neck, -76), spine: -76, head: -90, hand: { a: 88, b: 90 }, foot: { a: 195, b: 100 } },
      ],
    };
  }
  if (style === 'oblique') {
    const at: Spot = [50, 101];
    return {
      view: 'side',
      keys: [
        { at, spine: -90, head: -98, foot: [72, G], hand: rel(-90, 20, 160), hand2: { a: 96, b: 92 } },
        { at, spine: -92, chest: -126, head: -138, foot: [72, G], hand: rel(-126, 20, 160), hand2: { a: 80, b: 70 } },
      ],
    };
  }
  const at: Spot = [50, 101];
  return {
    view: 'side',
    keys: [
      { at, spine: -90, head: -98, foot: [72, G], hand: { a: 96, b: 92 } },
      { at, spine: -92, chest: -128, head: -140, foot: [72, G], hand: { a: 88, b: 86 } },
    ],
    kit: load === 'machine' ? [] : load === 'plate' || load === 'ball' ? [{ kind: 'load', on: 'hands', r: 4.2 }] : [],
  };
};

const legRaise: Builder = (_load, o) => {
  const style = o.style ?? 'lying';
  if (style === 'hanging' || style === 'knee') {
    const base: Key = { at: [59, 72], hand: [60, 22] };
    return {
      view: 'side',
      keys: [
        { ...base, foot: { a: 2, b: 2 } },
        { ...base, foot: style === 'knee' ? { a: 96, b: 6 } : { a: 86, b: 84, c: 176 } },
      ],
      floor: false,
      kit: [{ kind: 'bar', at: [60, 20.4] }],
    };
  }
  if (style === 'vup') {
    return {
      view: 'side',
      keys: [
        { at: [54, 101], spine: -90, head: -90, hand: { a: -92, b: -92 }, foot: { a: 90, b: 90, c: 180 } },
        { at: [54, 101], spine: -140, chest: -146, head: -150, hand: { a: -258, b: -255 }, foot: { a: 135, b: 135, c: 225 } },
      ],
    };
  }
  if (style === 'tuck') {
    // Sat on the edge of a bench, leaning back: the knees draw in and push out.
    const base: Key = { at: [46, 84], spine: -152, head: -150, hand: [38, 86] };
    return {
      view: 'side',
      keys: [{ ...base, foot: { a: 98, b: 94 } }, { ...base, spine: -168, foot: { a: 150, b: 70 } }],
      kit: [seat(30, 89.6, 22)],
    };
  }
  const bench = style === 'bench';
  const y = bench ? 82 : 101;
  const base: Key = { at: [44, y], spine: -90, head: -90, hand: { a: 86, b: 90 } };
  return {
    view: 'side',
    keys: [{ ...base, foot: { a: 93, b: 93, c: 181 } }, { ...base, foot: { a: 176, b: 178, c: 266 } }],
    kit: bench ? [{ kind: 'bench', from: [12, 88.4], to: [50, 88.4], legs: [18, 44] }] : [],
  };
};

const plank: Builder = (_load, o) => {
  if (o.style === 'side') {
    const base: Key = { spine: 116, head: 120, hand: { a: 8, b: 86 }, hand2: { a: 150, b: 165 }, foot: [18, 102], toe: 30, at: [50, 90] };
    return { view: 'side', keys: [{ ...base }, { ...base, at: [50, 88.6] }], pace: 'hold' };
  }
  const base: Key = { at: [47, 91], spine: 100, hand: { a: 2, b: 90 }, foot: [10.4, 101.8], toe: 20 };
  if (o.style === 'pike') {
    return { view: 'side', keys: [{ ...base }, { ...base, at: [45, 76], spine: 58, head: 40, foot: [16, 101.8] }] };
  }
  return { view: 'side', keys: [{ ...base }, { ...base, at: [47, 89.8] }], pace: 'hold' };
};

const twist: Builder = (load) => {
  const base: Key = { at: [50, 100], spine: -150, head: -152, foot: { a: 128, b: 75 } };
  return {
    view: 'side',
    keys: [
      { ...base, hand: { a: 72, b: 100 } },
      { ...base, chest: -144, hand: { a: 72, b: 100, la: 0.35, lb: 0.2 } },
    ],
    still: 0,
    kit: load === 'none' || load === 'machine' ? [] : [{ kind: 'load', on: 'hands', r: 4.4 }],
  };
};

const rollout: Builder = (load, o) => {
  const legs = (a: number): Limb => ({ a, b: -90, c: -90 });
  const strap: Kit[] = o.style === 'strap' ? [{ kind: 'cable', from: [86, 8], tower: false }] : [{ kind: 'wheel' }];
  return {
    view: 'side',
    keys: [
      { at: [47, 85], spine: 112, chest: 100, head: 112, foot: legs(-21), hand: [70, 101.5] },
      { at: [56, 91.8], spine: 97, head: 104, foot: legs(-55), hand: [103, 101] },
    ],
    kit: load === 'barbell' ? [{ kind: 'barbell', at: 'hands', small: true }] : strap,
  };
};

const sideBend: Builder = (load) => {
  const base: Key =
    load === 'barbell'
      ? { at: [60, UP], foot: [67.5, G], hand: { a: 100, b: 200, la: 0.9 } }
      : { at: [60, UP], foot: [67.5, G], hand: { a: 2, b: 2 }, hand2: { a: 100, b: 215 } };
  return {
    view: 'front',
    keys: [{ ...base }, { ...base, spine: 168, chest: 152, head: 150 }],
    kit: load === 'cable' ? [{ kind: 'cable', from: [108, 14], to: 'hand' }] : held(load === 'none' ? 'dumbbell' : load, { one: true, wide: 30 }),
  };
};

const woodchop: Builder = (load, o) => {
  const lift = o.style === 'lift';
  const high: Key = { at: [56, UP], spine: 178, foot: [62, G], foot2: [48, G], hand: { a: 138, b: 144 } };
  const low: Key = { at: [55, UP + 4], spine: 160, head: 165, foot: [62, G], foot2: [48, G], hand: { a: 22, b: 16 } };
  return {
    view: 'side',
    keys: lift ? [low, high] : [high, low],
    kit: load === 'cable' || load === 'band' ? [{ kind: 'cable', from: lift ? [98, 100] : [98, 14], band: load === 'band' }] : held(load),
  };
};

const cycle: Builder = (_load, o) => {
  if (o.style === 'flutter') {
    const base: Key = { at: [46, 101], spine: -90, head: -100, hand: { a: 86, b: 90 } };
    return {
      view: 'side',
      keys: [
        { ...base, foot: { a: 100, b: 100 }, foot2: { a: 116, b: 116 } },
        { ...base, foot: { a: 116, b: 116 }, foot2: { a: 100, b: 100 } },
      ],
      pace: 'walk',
    };
  }
  if (o.style === 'deadbug') {
    const base: Key = { at: [52, 101], spine: -90, head: -90 };
    return {
      view: 'side',
      keys: [
        { ...base, hand: { a: 180, b: 180 }, hand2: { a: 248, b: 252 }, foot: { a: 100, b: 96 }, foot2: { a: 165, b: 80 } },
        { ...base, hand: { a: 248, b: 252 }, hand2: { a: 180, b: 180 }, foot: { a: 165, b: 80 }, foot2: { a: 100, b: 96 } },
      ],
    };
  }
  const base: Key = { at: [48, 101], spine: -92, chest: -116, head: -124, hand: rel(-116, 20, 160) };
  return {
    view: 'side',
    keys: [
      { ...base, foot: { a: 152, b: 62 }, foot2: { a: 102, b: 98 } },
      { ...base, foot: { a: 102, b: 98 }, foot2: { a: 152, b: 62 } },
    ],
    pace: 'walk',
  };
};

const pallof: Builder = (load) => {
  const base: Key = { at: [57, UP], foot: [62, G], foot2: [52, G] };
  return {
    view: 'side',
    keys: [{ ...base, hand: { a: 30, b: 150 } }, { ...base, hand: { a: 84, b: 90 } }],
    kit: load === 'none' ? [] : [{ kind: 'load', on: 'hands', r: 1.8 }],
  };
};

const windmill: Builder = (load) => {
  const base: Key = { at: [60, UP], foot: [70, G], foot2: [50, G] };
  return {
    view: 'front',
    keys: [
      { ...base, hand: { a: 176, b: 178 }, hand2: { a: 6, b: 4 } },
      { ...base, spine: 205, chest: 232, head: 225, hand: { a: 178, b: 180 }, hand2: { a: 20, b: 10 } },
    ],
    kit: held(load === 'none' ? 'kettlebell' : load, { one: true }),
  };
};

const neck: Builder = (_load, o) => {
  if (o.style === 'side') {
    const base: Key = { at: [60, 84], foot: { a: 14, b: 2, la: 0.32, lb: 0.8 }, hand: { a: 8, b: -20 } };
    return { view: 'front', keys: [{ ...base, head: 162 }, { ...base, head: 198 }], kit: [seat(46, 90.6, 28)] };
  }
  const base: Key = { at: [44, 86.6], foot: [62, G], hand: [58, 84] };
  return { view: 'side', keys: [{ ...base, head: 205 }, { ...base, head: 150 }], kit: [seat(35, 92, 18)] };
};

/* ------------------------------------------------------- legs, from the front */

const thighMachine: Builder = (_load, o) => {
  const base: Key = { at: [60, 82], hand: { a: 14, b: -8 } };
  const shut: Limb = { a: 10, b: 0, la: 0.45, lb: 0.8 };
  const open: Limb = { a: 58, b: 18, la: 0.62, lb: 0.8 };
  const keys = o.style === 'adduct' ? [{ ...base, foot: open }, { ...base, foot: shut }] : [{ ...base, foot: shut }, { ...base, foot: open }];
  return { view: 'front', keys, still: o.style === 'adduct' ? 0 : 1, kit: [seat(46, 88.6, 28)] };
};

const legSwing: Builder = (load, o) => {
  const base: Key = { at: [58, UP], foot2: [52.5, G], hand2: [38, 52], hand: { a: 6, b: 4 } };
  const out: Limb = { a: 42, b: 44 };
  const across: Limb = { a: -20, b: -22 };
  const rest: Limb = { a: 16, b: 16 };
  const inward = o.style === 'adduct';
  return {
    view: 'front',
    keys: [{ ...base, foot: inward ? out : rest }, { ...base, foot: inward ? across : out }],
    kit: [
      { kind: 'frame', from: [36, 30], to: [36, FLOOR] },
      ...(load === 'cable' || load === 'band' ? [{ kind: 'cable', from: inward ? [104, 101] : [36, 101], to: 'ankle', tower: false, band: load === 'band' } as Kit] : []),
    ],
  };
};

const sideStep: Builder = () => {
  const base: Key = { hand: { a: 14, b: -20 }, at: [60, UP + 6] };
  return {
    view: 'front',
    keys: [
      { ...base, foot: [69, G], foot2: [51, G] },
      { ...base, at: [64, UP + 6], foot: [80, G], foot2: [51, G] },
      { ...base, at: [69, UP + 6], foot: [80, G], foot2: [60, G] },
    ],
    pace: 'flow',
    kit: [{ kind: 'load', on: 'pelvis', r: 0 }],
  };
};

/* ---------------------------------------------------------------- carries */

const carry: Builder = (load, o) => {
  const style = o.style ?? 'farmer';
  const stride = (key: Key): Key[] => [
    { ...key, foot: { a: 26, b: 6 }, foot2: { a: -14, b: -42 } },
    { ...key, foot: { a: -14, b: -42 }, foot2: { a: 26, b: 6 } },
  ];
  if (style === 'push') {
    return {
      view: 'side',
      keys: stride({ at: [44, UP + 2], spine: 128, head: 140, hand: { a: 96, b: 98 } }),
      pace: 'walk',
      kit: [{ kind: 'box', x: 86, y: 78, w: 24, h: FLOOR - 78 }, { kind: 'frame', from: [86, 60], to: [86, 80] }],
    };
  }
  if (style === 'drag') {
    return {
      view: 'side',
      keys: stride({ at: [58, UP + 3], spine: 198, hand: { a: -60, b: -70 } }),
      pace: 'walk',
      kit: [{ kind: 'band', from: [8, 100] }, { kind: 'box', x: 2, y: 96, w: 12, h: FLOOR - 96 }],
    };
  }
  if (style === 'yoke') {
    return {
      view: 'side',
      keys: stride({ at: [57, UP + 1.5], spine: 176, hand: rel(176, -30, 160) }),
      pace: 'walk',
      kit: [{ kind: 'barbell', at: 'back' }],
    };
  }
  if (style === 'overhead') {
    return {
      view: 'side',
      keys: stride({ at: [57, UP + 1.5], spine: 180, hand: { a: 176, b: 180 } }),
      pace: 'walk',
      kit: held(load),
    };
  }
  if (style === 'sprint') {
    const base: Key = { at: [56, UP + 1], spine: 166, head: 170 };
    return {
      view: 'side',
      keys: [
        { ...base, foot: { a: 62, b: -20 }, foot2: { a: -30, b: -95 }, hand: { a: -40, b: 40 }, hand2: { a: 50, b: 130 } },
        { ...base, foot: { a: -30, b: -95 }, foot2: { a: 62, b: -20 }, hand: { a: 50, b: 130 }, hand2: { a: -40, b: 40 } },
      ],
      pace: 'walk',
    };
  }
  return {
    view: 'side',
    keys: stride({ at: [57, UP + 1.5], spine: 178, hand: { a: 0, b: 0 } }),
    pace: 'walk',
    kit: load === 'kettlebell' ? [{ kind: 'kettlebells', both: true }] : [{ kind: 'dumbbells', along: false }],
  };
};

/* --------------------------------------------------- Olympic lifts and more */

const olympic: Builder = (load, o) => {
  const lift = o.style ?? 'clean';
  const gear = held(load === 'none' || load === 'machine' ? 'barbell' : load, { one: o.one });
  const rack = (spine: number): Limb => rel(spine, 85, -105);
  const floor: Key = { at: [44.5, 81.4], spine: 112, head: 130, foot: [58, G], hand: [65.5, 97.4] };
  const hang: Key = { at: [51, 70], spine: 140, head: 150, foot: [58, G], hand: [62, 79] };
  const pull: Key = { at: [57, UP - 2.4], spine: 186, foot: [58, G - 2.6], toe: 62, shrug: 3.4, hand: [61, 63] };
  const catchKey: Key = { at: [53, 74], spine: 170, foot: [58, G], hand: rack(170) };
  const stand: Key = { at: [57, UP], spine: 178, foot: [58, G], hand: rack(178) };
  const dipKey: Key = { at: [55, 73], spine: 177, foot: [58, G], hand: rack(177) };
  const over: Key = { at: [57, UP], spine: 180, foot: [58, G], hand: [58.5, 18.2] };
  const overSquat: Key = { at: [49, 80], spine: 156, foot: [58, G], hand: [58.5, 33] };
  const split: Key = { at: [56, 73], spine: 180, foot: [70, G], foot2: [39, G - 3], toe2: 55, hand: [57.5, 23.6] };
  const start = o.hang ? hang : floor;
  const flows: Record<string, Key[]> = {
    clean: [start, pull, catchKey, stand],
    snatch: [start, pull, overSquat, over],
    jerk: [stand, dipKey, split, over],
    cleanJerk: [start, pull, stand, dipKey, over],
    cleanPress: [start, pull, stand, over],
    highPull: [start, { ...pull, hand: { a: -120, b: -20, la: 0.8 } }],
    pull: [start, pull],
  };
  const keys = flows[lift] ?? flows.clean!;
  return { view: 'side', keys, pace: keys.length > 2 ? 'flow' : 'snap', still: keys.length > 2 ? keys.length - 2 : 1, kit: gear };
};

const getUp: Builder = () => {
  const up: Limb = { a: 180, b: 180 };
  return {
    view: 'side',
    keys: [
      { at: [56, 101], spine: -90, head: -90, hand: up, hand2: { a: -20, b: -15, la: 0.2, lb: 0.2 }, foot: [78, G], foot2: [94, 103], toe2: 180 },
      { at: [52, 100], spine: -165, head: -165, hand: up, hand2: { a: -20, b: -15 }, foot: [74, G], foot2: [88, 103], toe2: 180 },
      { at: [54, 86], spine: -180, hand: up, hand2: { a: 5, b: 10 }, foot: [67, G], foot2: [34.5, 103], toe2: 270 },
      { at: [57, UP], spine: -180, hand: up, hand2: { a: 3, b: 6 }, foot: [58, G], foot2: [56, G] },
    ],
    pace: 'flow',
    retrace: true,
    still: 2,
    kit: [{ kind: 'kettlebells', one: true }],
  };
};

const ropes: Builder = () => {
  const base: Key = { at: [46, 77], spine: 160, head: 166, foot: [56, G] };
  return {
    view: 'side',
    keys: [
      { ...base, hand: { a: 62, b: 100 }, hand2: { a: 30, b: 62 } },
      { ...base, hand: { a: 30, b: 62 }, hand2: { a: 62, b: 100 } },
    ],
    pace: 'walk',
    kit: [{ kind: 'rope', from: [110, 105], wave: true }],
  };
};

/** Something heavy picked off the floor and stood up with: stones, kegs, sandbags. */
const loadLift: Builder = () => ({
  view: 'side',
  keys: [
    { at: [45, 82], spine: 112, head: 128, foot: [58, G], hand: [64, 95] },
    { at: [57, UP], spine: 186, foot: [58, G], hand: { a: 30, b: 120 } },
  ],
  kit: [{ kind: 'load', on: 'hands', r: 8, dx: 3 }, { kind: 'box', x: 84, y: 62, w: 22, h: FLOOR - 62 }],
});

const hold: Builder = (load, o) => {
  if (o.style === 'cross') {
    const base: Key = { at: [60, UP], foot: [67.5, G], hand: { a: 90, b: 90 } };
    return { view: 'front', keys: [{ ...base }, { ...base, hand: { a: 86, b: 86 } }], pace: 'hold', kit: held(load === 'none' ? 'dumbbell' : load) };
  }
  if (o.style === 'front') {
    const base: Key = { at: [57, UP], foot: [58, G] };
    return {
      view: 'side',
      keys: [{ ...base, hand: { a: 86, b: 90, c: 60 } }, { ...base, hand: { a: 90, b: 94, c: 130 } }],
      pace: 'hold',
      kit: held(load === 'none' ? 'plate' : load),
    };
  }
  if (o.style === 'balance') {
    const base: Key = { at: [60, UP - 5], foot: [70, G - 5], hand: { a: 60, b: 70 } };
    return {
      view: 'front',
      keys: [{ ...base, spine: 176 }, { ...base, spine: 184 }],
      pace: 'hold',
      kit: [{ kind: 'bench', from: [44, 104], to: [76, 104] }],
    };
  }
  const base: Key = { at: [60, UP], foot: [67.5, G], hand: { a: 6, b: 4 } };
  return { view: 'front', keys: [{ ...base }, { ...base, shrug: 1 }], pace: 'hold', kit: [{ kind: 'plate', r: 0 }, ...held(load === 'none' ? 'plate' : load)] };
};

export const BUILDERS = {
  squat,
  kneelingSquat,
  legPress,
  lunge,
  legExtension,
  lyingLegCurl,
  standingLegCurl,
  ballLegCurl,
  calfRaise,
  deadlift,
  goodMorning,
  swing,
  pullThrough,
  backExtension,
  hipThrust,
  gluteKickback,
  gluteHamRaise,
  benchPress,
  chestPressSeated,
  pushUp,
  dip,
  overheadPress,
  pushPress,
  lateralRaise,
  frontRaise,
  uprightRow,
  shrug,
  rotation,
  fly,
  pulldown,
  pullUp,
  row,
  facePull,
  pullover,
  curl,
  wristCurl,
  wristRoller,
  pushdown,
  tricepsExtension,
  crunch,
  legRaise,
  plank,
  twist,
  rollout,
  sideBend,
  woodchop,
  cycle,
  pallof,
  windmill,
  neck,
  thighMachine,
  legSwing,
  sideStep,
  carry,
  olympic,
  getUp,
  ropes,
  loadLift,
  hold,
} satisfies Record<string, Builder>;

export type MoveName = keyof typeof BUILDERS;
