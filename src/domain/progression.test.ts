import { describe, expect, it } from 'vitest';
import type { WorkoutSet } from '@/db/schema';
import { carryForward } from './carry';
import { describeStall, incrementFor, liftTrend, suggestNextSet } from './progression';
import type { LoadingProfile } from './plates';
import { makeDropSet, makeExercise, makeSet } from './testFactories';
import type { ExerciseSession } from './previousPerformance';
import type { Readiness } from './types';

const BAR = { mode: 'barbell' as const, barWeight: 20, plates: [25, 20, 15, 10, 5, 2.5, 1.25] };
const RANGE = { low: 5, high: 8 };

const squat = makeExercise({ name: 'Barbell Squat', movement_pattern: 'squat', is_compound: true });
const curl = makeExercise({
  name: 'Dumbbell Curl',
  movement_pattern: 'isolation',
  primary_muscle: 'biceps',
  is_compound: false,
});

let day = 0;
function session(
  sets: Array<{ weight: number; reps: number }>,
  options: { readiness?: Readiness | null } = {},
): ExerciseSession {
  day += 1;
  return {
    workout_id: `w-${day}`,
    performed_at: new Date(Date.UTC(2026, 6, day)).toISOString(),
    sets: sets.map((set, index) =>
      makeSet({ weight_kg: set.weight, reps: set.reps, set_index: index }),
    ),
    readiness: options.readiness ?? null,
  };
}

describe('increments', () => {
  it('uses the brief\'s defaults: 2.5kg lower body compound, 1.25kg otherwise', () => {
    expect(incrementFor(squat)).toBe(2.5);
    expect(incrementFor(curl)).toBe(1.25);
  });

  it('lets a per-exercise override win', () => {
    expect(incrementFor(makeExercise({ increment_kg: 5 }))).toBe(5);
  });
});

describe('double progression', () => {
  it('adds an increment once every set hit the top of the range', () => {
    const suggestion = suggestNextSet({
      exercise: squat,
      repRange: RANGE,
      loading: BAR,
      history: [session([{ weight: 100, reps: 8 }, { weight: 100, reps: 8 }, { weight: 100, reps: 8 }])],
    })!;
    expect(suggestion.kind).toBe('add_weight');
    expect(suggestion.weight_kg).toBe(102.5);
    expect(suggestion.reps).toBe(RANGE.low);
    expect(suggestion.reason).toMatch(/hit 8 on every set/i);
  });

  it('holds the weight and asks for one more rep when short of the top', () => {
    const suggestion = suggestNextSet({
      exercise: squat,
      repRange: RANGE,
      loading: BAR,
      history: [session([{ weight: 100, reps: 6 }, { weight: 100, reps: 6 }])],
    })!;
    expect(suggestion.kind).toBe('add_reps');
    expect(suggestion.weight_kg).toBe(100);
    expect(suggestion.reps).toBe(7);
  });

  it('does not add weight when only the first set hit the top', () => {
    const suggestion = suggestNextSet({
      exercise: squat,
      repRange: RANGE,
      loading: BAR,
      history: [session([{ weight: 100, reps: 8 }, { weight: 100, reps: 6 }, { weight: 100, reps: 5 }])],
    })!;
    expect(suggestion.kind).not.toBe('add_weight');
    expect(suggestion.weight_kg).toBe(100);
  });
});

describe('the deload rule', () => {
  it('takes 10% off after two sessions short of the bottom of the range', () => {
    const suggestion = suggestNextSet({
      exercise: squat,
      repRange: RANGE,
      loading: BAR,
      history: [session([{ weight: 120, reps: 4 }]), session([{ weight: 120, reps: 3 }])],
    })!;
    expect(suggestion.kind).toBe('deload');
    // 120 x 0.9 = 108, rounded down to something the bar can make.
    expect(suggestion.weight_kg).toBeLessThanOrEqual(108);
    expect(suggestion.weight_kg).toBeGreaterThan(100);
    expect(suggestion.reason).toMatch(/short of 5 reps twice/i);
    expect(suggestion.reason).toMatch(/build back up/i);
  });

  it('does not deload after a single bad session', () => {
    const suggestion = suggestNextSet({
      exercise: squat,
      repRange: RANGE,
      loading: BAR,
      history: [session([{ weight: 100, reps: 6 }]), session([{ weight: 120, reps: 3 }])],
    })!;
    expect(suggestion.kind).not.toBe('deload');
  });

  /**
   * The brief is explicit: a low-readiness session must not count toward the
   * failure counter, or one bad night's sleep triggers a deload.
   */
  it('ignores a bad day when counting failures', () => {
    const suggestion = suggestNextSet({
      exercise: squat,
      repRange: RANGE,
      loading: BAR,
      history: [
        session([{ weight: 120, reps: 6 }]),
        session([{ weight: 120, reps: 3 }], { readiness: 'low' }),
        session([{ weight: 120, reps: 3 }], { readiness: 'low' }),
      ],
    })!;
    expect(suggestion.kind).not.toBe('deload');
  });
});

describe('readiness', () => {
  it('scales the suggestion down 10% when today is a bad day', () => {
    const history = [session([{ weight: 100, reps: 8 }, { weight: 100, reps: 8 }])];
    const normal = suggestNextSet({ exercise: squat, repRange: RANGE, loading: BAR, history })!;
    const rough = suggestNextSet({
      exercise: squat,
      repRange: RANGE,
      loading: BAR,
      history,
      readiness: 'low',
    })!;
    expect(rough.weight_kg).toBeLessThan(normal.weight_kg);
    expect(rough.scaled_down).toBe(true);
    expect(rough.reason).toMatch(/low readiness/i);
  });
});

describe('loadability', () => {
  it('never suggests a weight the gym cannot make', () => {
    const awkward = { mode: 'barbell' as const, barWeight: 20, plates: [20] };
    const suggestion = suggestNextSet({
      exercise: squat,
      repRange: RANGE,
      loading: awkward,
      history: [session([{ weight: 60, reps: 8 }, { weight: 60, reps: 8 }])],
    })!;
    // Only 20, 60, 100... are possible with a 20kg bar and 20kg plates.
    expect([20, 60, 100]).toContain(suggestion.weight_kg);
  });

  it('steps a dumbbell lift in dumbbell increments', () => {
    const suggestion = suggestNextSet({
      exercise: curl,
      repRange: RANGE,
      loading: { mode: 'fixed_step', step: 2.5 },
      history: [session([{ weight: 20, reps: 8 }, { weight: 20, reps: 8 }])],
    })!;
    expect(suggestion.weight_kg % 2.5).toBe(0);
  });
});

describe('what cannot drive a suggestion', () => {
  it('returns nothing for an exercise never performed', () => {
    expect(
      suggestNextSet({ exercise: squat, repRange: RANGE, loading: BAR, history: [] }),
    ).toBeNull();
  });

  it('ignores drop sets entirely', () => {
    const { parent, children } = makeDropSet({ weight_kg: 100, reps: 8 }, [60, 40]);
    const suggestion = suggestNextSet({
      exercise: squat,
      repRange: RANGE,
      loading: BAR,
      history: [
        {
          workout_id: 'w-drop',
          performed_at: '2026-07-20T10:00:00.000Z',
          sets: [parent, ...children],
          readiness: null,
        },
      ],
    })!;
    // Driven by the 100kg top set, not the 40kg drop.
    expect(suggestion.weight_kg).toBeGreaterThanOrEqual(100);
  });

  it('ignores warm-ups and sets that were never completed', () => {
    const suggestion = suggestNextSet({
      exercise: squat,
      repRange: RANGE,
      loading: BAR,
      history: [
        {
          workout_id: 'w-mixed',
          performed_at: '2026-07-20T10:00:00.000Z',
          sets: [
            makeSet({ type: 'warmup', weight_kg: 200, reps: 1 }),
            makeSet({ weight_kg: 300, reps: 10, completed: false }),
            makeSet({ weight_kg: 100, reps: 6 }),
          ],
          readiness: null,
        },
      ],
    })!;
    expect(suggestion.weight_kg).toBe(100);
  });
});

describe('block weeks', () => {
  it('goes lighter on a deload week and says why', () => {
    const history = [session([{ weight: 100, reps: 8 }, { weight: 100, reps: 8 }])];
    const suggestion = suggestNextSet({
      exercise: squat,
      repRange: RANGE,
      loading: BAR,
      history,
      week: { loadMultiplier: 0.9, isDeload: true },
    })!;
    expect(suggestion.weight_kg).toBeLessThan(102.5);
    expect(suggestion.reason).toMatch(/deload week/i);
    expect(suggestion.scaled_down).toBe(true);
  });
});

describe('every suggestion explains itself', () => {
  it('carries a readable reason, always', () => {
    const cases: ExerciseSession[][] = [
      [session([{ weight: 100, reps: 8 }, { weight: 100, reps: 8 }])],
      [session([{ weight: 100, reps: 6 }])],
      [session([{ weight: 120, reps: 3 }]), session([{ weight: 120, reps: 2 }])],
    ];
    for (const history of cases) {
      const suggestion = suggestNextSet({ exercise: squat, repRange: RANGE, loading: BAR, history })!;
      expect(suggestion.reason.length).toBeGreaterThan(15);
      expect(suggestion.reason).toMatch(/[.!]$/);
    }
  });
});

/**
 * Found by driving the real app: on a cable stack that moves in 5kg plates, a
 * 1.25kg increment rounded straight back to the weight you already lifted. The
 * suggestion read "Add 1.25kg" next to an unchanged number, and progression
 * would have stalled for ever on every machine and cable lift without once
 * saying so.
 */
describe('coarse equipment', () => {
  const cable = { mode: 'fixed_step' as const, step: 5 };

  it('raises the increment to the equipment\'s own step rather than stalling', () => {
    const suggestion = suggestNextSet({
      exercise: curl,
      repRange: RANGE,
      loading: cable,
      history: [session([{ weight: 100, reps: 8 }, { weight: 100, reps: 8 }])],
    })!;
    expect(suggestion.kind).toBe('add_weight');
    expect(suggestion.weight_kg).toBeGreaterThan(100);
    expect(suggestion.weight_kg).toBe(105);
  });

  it('never claims a jump it did not make', () => {
    const suggestion = suggestNextSet({
      exercise: curl,
      repRange: RANGE,
      loading: cable,
      history: [session([{ weight: 100, reps: 8 }, { weight: 100, reps: 8 }])],
    })!;
    const claimed = /Add ([\d.]+)kg/.exec(suggestion.reason);
    expect(claimed, 'the reason should state the increment').not.toBeNull();
    expect(Number(claimed![1])).toBe(suggestion.weight_kg - 100);
  });

  it('makes a deload actually land lighter on a coarse stack', () => {
    const suggestion = suggestNextSet({
      exercise: curl,
      repRange: RANGE,
      loading: cable,
      history: [session([{ weight: 50, reps: 3 }]), session([{ weight: 50, reps: 2 }])],
    })!;
    expect(suggestion.kind).toBe('deload');
    expect(suggestion.weight_kg).toBeLessThan(50);
  });

  it('still adds the full increment when the bar is finer than it', () => {
    const suggestion = suggestNextSet({
      exercise: squat,
      repRange: RANGE,
      loading: BAR,
      history: [session([{ weight: 100, reps: 8 }, { weight: 100, reps: 8 }])],
    })!;
    expect(suggestion.weight_kg).toBe(102.5);
  });
});

/**
 * Found by driving the app: a freestyle session has no prescribed rep range, so
 * a default of 8-12 was assumed. Log heavy fives twice and the engine read it as
 * two failures and suggested a deload off the back of a perfectly good session.
 */
describe('freestyle sessions', () => {
  it('never deloads against a range nobody prescribed', () => {
    const suggestion = suggestNextSet({
      exercise: squat,
      repRange: null,
      loading: BAR,
      history: [session([{ weight: 100, reps: 5 }]), session([{ weight: 110, reps: 5 }])],
    })!;
    expect(suggestion.kind).not.toBe('deload');
    expect(suggestion.weight_kg).toBeGreaterThanOrEqual(110);
  });

  it('judges against what was actually done last time', () => {
    const suggestion = suggestNextSet({
      exercise: squat,
      repRange: null,
      loading: BAR,
      history: [session([{ weight: 100, reps: 5 }, { weight: 100, reps: 5 }])],
    })!;
    // Every set matched last time's reps, so the weight goes up.
    expect(suggestion.kind).toBe('add_weight');
    expect(suggestion.weight_kg).toBe(102.5);
  });

  it('still deloads when a routine DID prescribe a range', () => {
    const suggestion = suggestNextSet({
      exercise: squat,
      repRange: { low: 8, high: 12 },
      loading: BAR,
      history: [session([{ weight: 100, reps: 5 }]), session([{ weight: 110, reps: 5 }])],
    })!;
    expect(suggestion.kind).toBe('deload');
  });
});

describe('judging a session that had a heavy top set', () => {
  it('does not read a top single plus good back-offs as a failure', () => {
    // Work up to a heavy triple, then four back-off sets that clear the range
    // comfortably. Reading only the heaviest set called this a failed session.
    const topSingleThenBackOffs = () =>
      session([
        { weight: 120, reps: 3 },
        { weight: 100, reps: 8 },
        { weight: 100, reps: 8 },
        { weight: 100, reps: 8 },
      ]);

    const suggestion = suggestNextSet({
      exercise: squat,
      repRange: RANGE,
      loading: BAR,
      history: [topSingleThenBackOffs(), topSingleThenBackOffs()],
    })!;

    expect(suggestion.kind).not.toBe('deload');
    // Back-offs well below the app's own step-down are a plan, not a step
    // down: the top set is still the thing to build on.
    expect(suggestion.weight_kg).toBe(120);
    expect(suggestion.reps).toBe(4);
  });

  it('builds from a lighter set only when it is about the step-down the app would give', () => {
    const STEPS = { low: 8, high: 10 };
    const at = (sets: Array<{ weight: number; reps: number }>) =>
      suggestNextSet({ exercise: squat, repRange: STEPS, loading: BAR, history: [session(sets)] })!;

    // A burnout at 60% after three short sets is not a step-down.
    const burnout = at([
      { weight: 100, reps: 6 },
      { weight: 100, reps: 6 },
      { weight: 100, reps: 6 },
      { weight: 60, reps: 20 },
    ]);
    expect([burnout.weight_kg, burnout.reps]).toEqual([100, 7]);

    // Ramp-up sets logged as working, below the top set, are not either.
    const ramp = at([
      { weight: 80, reps: 10 },
      { weight: 90, reps: 10 },
      { weight: 100, reps: 7 },
    ]);
    expect(ramp.weight_kg).toBe(100);

    // The step-down itself, run past the top of the range: the target stays
    // inside the prescription.
    const stepped = at([
      { weight: 100, reps: 6 },
      { weight: 90, reps: 12 },
      { weight: 90, reps: 12 },
      { weight: 90, reps: 12 },
    ]);
    expect([stepped.weight_kg, stepped.reps]).toEqual([90, 10]);

    // Two steps down in one session: each from the short set before it.
    const twice = at([
      { weight: 100, reps: 5 },
      { weight: 90, reps: 6 },
      { weight: 85, reps: 8 },
      { weight: 85, reps: 8 },
    ]);
    expect([twice.weight_kg, twice.reps]).toEqual([85, 9]);
    const threeTimes = at([
      { weight: 100, reps: 7 },
      { weight: 95, reps: 7 },
      { weight: 92.5, reps: 7 },
      { weight: 90, reps: 8 },
    ]);
    expect([threeTimes.weight_kg, threeTimes.reps]).toEqual([90, 9]);

    // Ramp-up sets before the set that missed are not a step-down, even
    // within a step of it.
    const rampClose = at([
      { weight: 95, reps: 10 },
      { weight: 97.5, reps: 9 },
      { weight: 100, reps: 7 },
    ]);
    expect([rampClose.weight_kg, rampClose.reps]).toEqual([100, 8]);
    expect(stepped.reason).toBe('100kg × 6 was under 8; 90kg × 12 worked. Match 10 on every set to earn the next jump.');
  });

  it('still deloads when every working set fell short, twice running', () => {
    const missed = () => session([{ weight: 100, reps: 3 }, { weight: 100, reps: 2 }]);

    const suggestion = suggestNextSet({
      exercise: squat,
      repRange: RANGE,
      loading: BAR,
      history: [missed(), missed()],
    })!;

    expect(suggestion.kind).toBe('deload');
  });

  it('one good set in the session is enough to end the streak', () => {
    const suggestion = suggestNextSet({
      exercise: squat,
      repRange: RANGE,
      loading: BAR,
      history: [
        session([{ weight: 100, reps: 2 }, { weight: 100, reps: 2 }]),
        session([{ weight: 100, reps: 2 }, { weight: 100, reps: 5 }]),
      ],
    })!;

    expect(suggestion.kind).not.toBe('deload');
  });
});

/**
 * The step-down after a short set (`carryForward`) drops the rest of the
 * session to a weight that reaches the bottom of the range. Judged from the
 * set that missed, every session after asked for one more rep at the weight
 * just missed: the stepped sets ended the failure streak, so no deload came
 * either, and the weight that worked never became the working weight.
 */
describe('after a step-down', () => {
  const STEP_RANGE = { low: 8, high: 10 };

  /**
   * A session as the phone lays it out: the first set at the target, every
   * set after it at `carryForward`'s placeholder, each logged at the reps
   * asked for or as many as the lifter manages at that weight.
   */
  const perform = (target: { weight_kg: number; reps: number }, manages: (weight: number) => number) => {
    const sets: WorkoutSet[] = [];
    let next = target;
    for (let index = 0; index < 4; index += 1) {
      sets.push(makeSet({ weight_kg: next.weight_kg, reps: Math.min(next.reps, manages(next.weight_kg)), set_index: index }));
      next = carryForward(sets, STEP_RANGE.low, BAR)!;
    }
    day += 1;
    return {
      workout_id: `w-${day}`,
      performed_at: new Date(Date.UTC(2026, 6, day)).toISOString(),
      sets,
      readiness: null,
    } satisfies ExerciseSession;
  };
  const suggest = (history: ExerciseSession[]) =>
    suggestNextSet({ exercise: squat, repRange: STEP_RANGE, loading: BAR, history })!;
  const numbers = (session: ExerciseSession) => session.sets.map((set) => `${set.weight_kg}x${set.reps}`);

  it('progresses from the weight that worked, not the set that missed', () => {
    // Five at 100kg, ten at anything up to 95.
    const manages = (weight: number) => (weight > 95 ? 5 : 10);

    const first = perform({ weight_kg: 100, reps: 8 }, manages);
    expect(numbers(first)).toEqual(['100x5', '90x8', '90x8', '90x8']);
    const afterFirst = suggest([first]);
    expect(afterFirst).toMatchObject({ kind: 'add_reps', weight_kg: 90, reps: 9 });
    expect(afterFirst.reason).toBe('100kg × 5 was under 8; 90kg × 8 worked. Go for 9.');

    const second = perform(afterFirst, manages);
    expect(numbers(second)).toEqual(['90x9', '90x9', '90x9', '90x9']);
    expect(suggest([first, second])).toMatchObject({ kind: 'add_reps', weight_kg: 90, reps: 10 });

    // Double progression from there: the top of the range on every set, then up.
    const third = perform(suggest([first, second]), manages);
    expect(suggest([first, second, third])).toMatchObject({ kind: 'add_weight', weight_kg: 92.5, reps: 8 });
  });

  it('still deloads when even the stepped sets fell short, twice running', () => {
    // Five at 100kg, and only six at anything lighter.
    const manages = (weight: number) => (weight > 95 ? 5 : 6);

    const first = perform({ weight_kg: 100, reps: 8 }, manages);
    expect(first.sets.every((set) => set.reps < STEP_RANGE.low)).toBe(true);
    const second = perform(suggest([first]), manages);
    const suggestion = suggest([first, second]);
    expect(suggestion.kind).toBe('deload');
    expect(suggestion.weight_kg).toBe(90);
  });

  it('never steps the reference up: effort cannot add load', () => {
    // Every set reported easy, but the 100kg set still missed: the lighter
    // weight that worked is held and its reps climb, with no jump.
    day += 1;
    const easy: ExerciseSession = {
      workout_id: `w-${day}`,
      performed_at: new Date(Date.UTC(2026, 6, day)).toISOString(),
      sets: [
        makeSet({ weight_kg: 100, reps: 5, set_index: 0, rir: 3 }),
        makeSet({ weight_kg: 90, reps: 10, set_index: 1, rir: 4 }),
        makeSet({ weight_kg: 90, reps: 10, set_index: 2, rir: 5 }),
      ],
      readiness: null,
    };
    const suggestion = suggest([easy]);
    expect(suggestion.weight_kg).toBe(90);
    expect(suggestion.reps).toBe(10);
    expect(suggestion.kind).toBe('add_reps');
  });
});

describe('reading back what the lifter logged', () => {
  /**
   * A session where every set hit the top of the range.
   *
   * The two RIR values differ on purpose: an identical reading across every set
   * is the fingerprint of the old prescription stamping and is deliberately not
   * believed, so a fixture that used one number would be testing the guard
   * rather than the rule.
   */
  const topOfRange = (rir: number | null, harder = rir) => {
    day += 1;
    return {
      workout_id: `w-${day}`,
      performed_at: new Date(Date.UTC(2026, 6, day)).toISOString(),
      sets: [
        makeSet({ weight_kg: 100, reps: 8, set_index: 0, rir: harder }),
        makeSet({ weight_kg: 100, reps: 8, set_index: 1, rir }),
      ],
      readiness: null,
    };
  };

  it('adds one increment when nothing was logged about effort', () => {
    const suggestion = suggestNextSet({
      exercise: squat,
      repRange: RANGE,
      loading: BAR,
      history: [topOfRange(null)],
    })!;

    // Beginner mode logs no RIR, so the unaided behaviour must be the default.
    expect(suggestion.kind).toBe('add_weight');
    expect(suggestion.weight_kg).toBe(102.5);
  });

  it('adds two when you finished with reps to spare', () => {
    const suggestion = suggestNextSet({
      exercise: squat,
      repRange: RANGE,
      loading: BAR,
      history: [topOfRange(4, 3)],
    })!;

    expect(suggestion.weight_kg).toBe(105);
    expect(suggestion.reason).toMatch(/double jump/i);
    expect(suggestion.reason).toMatch(/3 left in the tank/i);
  });

  it('still adds one when you only just finished the range', () => {
    const suggestion = suggestNextSet({
      exercise: squat,
      repRange: RANGE,
      loading: BAR,
      history: [topOfRange(2, 1)],
    })!;

    expect(suggestion.weight_kg).toBe(102.5);
    expect(suggestion.reason).not.toMatch(/double jump/i);
  });

  it('judges the session on its hardest set, not its easiest', () => {
    day += 1;
    const mixed = {
      workout_id: `w-${day}`,
      performed_at: new Date(Date.UTC(2026, 6, day)).toISOString(),
      sets: [
        makeSet({ weight_kg: 100, reps: 8, set_index: 0, rir: 4 }),
        makeSet({ weight_kg: 100, reps: 8, set_index: 1, rir: 0 }),
      ],
      readiness: null,
    };

    const suggestion = suggestNextSet({
      exercise: squat, repRange: RANGE, loading: BAR, history: [mixed],
    })!;

    // The easy first set does not make this an easy session: the last one went
    // to failure to reach the top of the range, so the weight is held rather
    // than added to — and certainly not jumped twice.
    expect(suggestion.kind).toBe('repeat');
    expect(suggestion.weight_kg).toBe(100);
    expect(suggestion.reason).not.toMatch(/double jump/i);
  });

  it('takes an AMRAP well past the range as earning a double jump', () => {
    day += 1;
    const amrap = {
      workout_id: `w-${day}`,
      performed_at: new Date(Date.UTC(2026, 6, day)).toISOString(),
      sets: [
        makeSet({ weight_kg: 100, reps: 8, set_index: 0 }),
        makeSet({ weight_kg: 100, reps: 13, set_index: 1, is_amrap: true }),
      ],
      readiness: null,
    };

    const suggestion = suggestNextSet({
      exercise: squat, repRange: RANGE, loading: BAR, history: [amrap],
    })!;

    expect(suggestion.weight_kg).toBe(105);
    expect(suggestion.reason).toMatch(/AMRAP beat the range by 5/i);
  });

  it('holds instead of adding when you had nothing left and still fell short', () => {
    day += 1;
    const ground = {
      workout_id: `w-${day}`,
      performed_at: new Date(Date.UTC(2026, 6, day)).toISOString(),
      sets: [
        makeSet({ weight_kg: 100, reps: 4, set_index: 0, rir: 1 }),
        makeSet({ weight_kg: 100, reps: 4, set_index: 1, rir: 0 }),
      ],
      readiness: null,
    };

    const suggestion = suggestNextSet({
      exercise: squat, repRange: RANGE, loading: BAR, history: [ground],
    })!;

    expect(suggestion.weight_kg).toBe(100);
    expect(suggestion.reason).toMatch(/nothing left in the tank/i);
  });
});

/**
 * The watch asks once per lift, on the rest after its last set, so a session
 * from the wrist carries one rating: on the last set done. That counts on its
 * own, both ways (`loggedRir` in rir.ts).
 */
describe('a rating on the last set alone', () => {
  /**
   * One session, its sets a minute apart in the order given, rated as given:
   * from October, after the app stopped stamping a target on every set.
   */
  const rated = (reps: number[], rir: Array<number | null>) => {
    day += 1;
    return {
      workout_id: `w-${day}`,
      performed_at: new Date(Date.UTC(2026, 9, day)).toISOString(),
      sets: reps.map((count, index) =>
        makeSet({
          weight_kg: 100,
          reps: count,
          set_index: index,
          rir: rir[index] ?? null,
          completed_at: new Date(Date.UTC(2026, 9, day, 18, index)).toISOString(),
          created_at: new Date(Date.UTC(2026, 9, day, 17, 50)).toISOString(),
        }),
      ),
      readiness: null,
    };
  };
  const next = (history: ExerciseSession[]) =>
    suggestNextSet({ exercise: squat, repRange: RANGE, loading: BAR, history })!;

  it('earns the double jump with 3 left, when every set hit the top of the range', () => {
    const suggestion = next([rated([8, 8, 8], [null, null, 3])]);
    expect(suggestion.kind).toBe('add_weight');
    expect(suggestion.weight_kg).toBe(105);
    expect(suggestion.reason).toMatch(/3 left in the tank, so this is a double jump/i);
  });

  it('holds the weight with 0 left at the top of the range', () => {
    const suggestion = next([rated([8, 8, 8], [null, null, 0])]);
    expect(suggestion.kind).toBe('repeat');
    expect(suggestion.weight_kg).toBe(100);
    expect(suggestion.reason).toMatch(/went to failure/i);
  });

  it('holds with 0 left short of the range, and asks for the bottom of it', () => {
    const suggestion = next([rated([3, 3, 3], [null, null, 0])]);
    expect(suggestion).toMatchObject({ kind: 'add_reps', weight_kg: 100, reps: RANGE.low });
    expect(suggestion.reason).toMatch(/nothing left in the tank/i);
    // Unrated, it would ask for one more rep, not the bottom of the range.
    expect(next([rated([3, 3, 3], [])]).reps).toBe(4);
  });

  it('ignores a rating on the first set alone, either way', () => {
    for (const rir of [0, 4]) {
      const suggestion = next([rated([8, 8, 8], [rir, null, null])]);
      expect(suggestion.kind, `first set rated ${rir}`).toBe('add_weight');
      expect(suggestion.weight_kg, `first set rated ${rir}`).toBe(102.5);
      expect(suggestion.reason).not.toMatch(/double jump|failure/i);
    }
  });

  it('believes the same answer on every set, now that only the lifter writes RIR', () => {
    expect(next([rated([8, 8, 8], [3, 3, 3])]).weight_kg).toBe(105);
    // Every set to failure holds the weight, as the last one alone does.
    expect(next([rated([8, 8, 8], [0, 0, 0])])).toMatchObject({ kind: 'repeat', weight_kg: 100 });
  });

  it('still ignores the old stamp, with a set added after it unrated or one cleared', () => {
    const fromThen = (session: ReturnType<typeof rated>) => ({
      ...session,
      sets: session.sets.map((set) => ({ ...set, created_at: '2026-09-10T17:50:00.000Z' })),
    });
    for (const rir of [[3, 3, 3], [3, 3, 3, null], [null, 3, 3]]) {
      const suggestion = next([fromThen(rated(rir.map(() => 8), rir))]);
      expect(suggestion.weight_kg, JSON.stringify(rir)).toBe(102.5);
      expect(suggestion.reason).not.toMatch(/double jump/i);
    }
  });

  it('reads the last set done, whatever order the sets come back in', () => {
    const session = rated([8, 8, 8], [null, null, 3]);
    const [first, second, third] = session.sets;
    expect(next([{ ...session, sets: [third!, first!, second!] }]).weight_kg).toBe(105);

    // Rated on the set done first: shuffled to the end, it is still not the last.
    const early = rated([8, 8, 8], [3, null, null]);
    const [a, b, c] = early.sets;
    expect(next([{ ...early, sets: [b!, c!, a!] }]).weight_kg).toBe(102.5);
  });
});

describe('not believing an RIR the lifter never assessed', () => {
  /** A plan session as the old code wrote it: the week's target on every set. */
  const stamped = (rir: number) => {
    day += 1;
    return {
      workout_id: `w-${day}`,
      performed_at: new Date(Date.UTC(2026, 6, day)).toISOString(),
      sets: [
        makeSet({ weight_kg: 100, reps: 8, set_index: 0, rir }),
        makeSet({ weight_kg: 100, reps: 8, set_index: 1, rir }),
        makeSet({ weight_kg: 100, reps: 8, set_index: 2, rir }),
      ],
      readiness: null,
    };
  };

  it('ignores an identical reading across every set', () => {
    // startWorkoutFromRoutine used to stamp the block week's prescribed RIR on
    // every planned set. Believing it would hand a double jump to every
    // exercise in week one on the strength of a number the app wrote itself.
    const stampedAtThree = suggestNextSet({
      exercise: squat, repRange: RANGE, loading: BAR, history: [stamped(3)],
    })!;
    const unlogged = suggestNextSet({
      exercise: squat, repRange: RANGE, loading: BAR, history: [stamped(null as never)],
    })!;

    expect(stampedAtThree.weight_kg).toBe(unlogged.weight_kg);
    expect(stampedAtThree.reason).not.toMatch(/double jump/i);
  });

  it('ignores a single set, which cannot show a pattern either way', () => {
    day += 1;
    const one = {
      workout_id: `w-${day}`,
      performed_at: new Date(Date.UTC(2026, 6, day)).toISOString(),
      sets: [makeSet({ weight_kg: 100, reps: 8, set_index: 0, rir: 4 })],
      readiness: null,
    };

    const suggestion = suggestNextSet({
      exercise: squat, repRange: RANGE, loading: BAR, history: [one],
    })!;

    expect(suggestion.weight_kg).toBe(102.5);
    expect(suggestion.reason).not.toMatch(/double jump/i);
  });
});

describe('an open-ended set is not a target', () => {
  const amrapOnly = () => {
    day += 1;
    return {
      workout_id: `w-${day}`,
      performed_at: new Date(Date.UTC(2026, 6, day)).toISOString(),
      sets: [
        makeSet({ weight_kg: 100, reps: 8, set_index: 0 }),
        makeSet({ weight_kg: 100, reps: 15, set_index: 1, is_amrap: true }),
      ],
      readiness: null,
    };
  };

  it('never becomes the rep target of a freestyle session', () => {
    // With no prescribed range the engine builds one from last time. Built from
    // an AMRAP that got 15, it would demand 15 of every set forever — a target
    // nobody set, that gets harder the better the session went.
    const suggestion = suggestNextSet({
      exercise: squat, repRange: null, loading: BAR, history: [amrapOnly()],
    })!;

    expect(suggestion.reps).not.toBe(15);
    expect(suggestion.reps).toBeLessThanOrEqual(8);
  });

  it('is not read as a set taken to failure', () => {
    day += 1;
    const withAmrap = {
      workout_id: `w-${day}`,
      performed_at: new Date(Date.UTC(2026, 6, day)).toISOString(),
      sets: [
        makeSet({ weight_kg: 100, reps: 8, set_index: 0, rir: 2 }),
        makeSet({ weight_kg: 100, reps: 8, set_index: 1, rir: 1 }),
        makeSet({ weight_kg: 100, reps: 12, set_index: 2, is_amrap: true, rir: 0 }),
      ],
      readiness: null,
    };

    const suggestion = suggestNextSet({
      exercise: squat, repRange: RANGE, loading: BAR, history: [withAmrap],
    })!;

    // An AMRAP is taken to failure by definition, so its RIR 0 says nothing
    // about how the prescribed work felt. The weight should still go up.
    expect(suggestion.kind).toBe('add_weight');
  });
});

/**
 * A lift that stalls without failing used to say "Match 100kg × 8" forever:
 * never short of the range, so no deload, and never the top of it on every
 * set, so no jump. Three judgeable sessions at one weight with no new best is
 * a stall, and the suggestion says so and offers a way out.
 */
describe('a stalled lift', () => {
  const HYPERTROPHY = { low: 6, high: 10 };
  const ACCESSORY = { low: 10, high: 15 };
  const STACK = { mode: 'fixed_step' as const, step: 5 };
  const FREE = { mode: 'free' as const };
  const pushdown = makeExercise({ name: 'Cable Pushdown', equipment: 'cable', movement_pattern: 'isolation', is_compound: false });
  const pullUp = makeExercise({ name: 'Pull-up', equipment: 'bodyweight', movement_pattern: 'vertical_pull' });

  /** A session of straight sets at one weight. */
  const at = (weight: number, reps: number[], options: { readiness?: Readiness | null; deload?: boolean } = {}) => {
    const done = session(reps.map((count) => ({ weight, reps: count })), options);
    return options.deload ? { ...done, deload: true } : done;
  };
  const suggest = (history: ExerciseSession[], overrides: Partial<Parameters<typeof suggestNextSet>[0]> = {}) =>
    suggestNextSet({ exercise: squat, repRange: HYPERTROPHY, loading: BAR, history, ...overrides })!;
  const trend = (history: ExerciseSession[], range: typeof HYPERTROPHY | null = HYPERTROPHY, loading: LoadingProfile = BAR) =>
    liftTrend(history, range, loading);

  it('says so after three sessions at one weight with nothing gained, and resets', () => {
    const history = [at(100, [8, 8, 8]), at(100, [8, 8, 8]), at(100, [8, 8, 8])];
    expect(trend(history)).toEqual({ mark: { weight_kg: 100, reps: 8 }, sessions: 3, stalled: true, climbing: false });

    const suggestion = suggest(history);
    expect(suggestion).toMatchObject({ kind: 'reset', weight_kg: 90, reps: 8, scaled_down: false });
    expect(suggestion.reason).toBe('Stuck at 100kg × 8 for 3 sessions. Reset to 90kg × 8 and build back up, or swap it.');
  });

  it('is not a stall after two', () => {
    const suggestion = suggest([at(100, [8, 8, 8]), at(100, [8, 8, 8])]);
    expect(suggestion).toMatchObject({ kind: 'add_reps', weight_kg: 100, reps: 9 });
    expect(suggestion.reason).toBe('Last time 100kg × 8. Go for 9.');
  });

  it('keeps counting while nothing moves', () => {
    const history = [at(100, [8, 8, 8]), at(100, [8, 8, 8]), at(100, [8, 8, 7]), at(100, [8, 8, 8])];
    expect(suggest(history).reason).toMatch(/^Stuck at 100kg × 8 for 4 sessions\./);
  });

  describe('a slow climber is not stuck', () => {
    it('one more rep on any set is movement', () => {
      const history = [at(100, [8, 8, 7]), at(100, [8, 8, 8]), at(100, [9, 8, 8])];
      expect(trend(history)).toMatchObject({ sessions: 1, stalled: false, climbing: true });
      expect(suggest(history).kind).toBe('add_reps');
    });

    it('even when the top set holds and the sets behind it catch up', () => {
      // "Match 100kg × 10 on every set": the top set cannot climb, the others can.
      const history = [at(100, [10, 9, 8]), at(100, [10, 10, 8]), at(100, [10, 10, 9])];
      expect(trend(history)?.stalled).toBe(false);
      expect(suggest(history).reason).toBe('Match 100kg × 10 on every set to earn the next jump.');
    });

    it('or gains a rep every other session', () => {
      const history = [at(100, [8, 8, 7]), at(100, [8, 8, 7]), at(100, [8, 8, 8])];
      expect(trend(history)).toMatchObject({ sessions: 1, stalled: false });
    });

    it('and a heavier weight is movement by itself', () => {
      const history = [at(100, [10, 10, 10]), at(100, [10, 10, 10]), at(102.5, [6, 6, 6])];
      expect(trend(history)).toMatchObject({ mark: { weight_kg: 102.5, reps: 6 }, sessions: 1, climbing: true });
    });
  });

  it('judges over the sets both sessions have, as a block adds sets each week', () => {
    // Weeks 1 to 3 add a set each, and the extra ones come out shorter.
    const flat = [at(100, [8, 8, 8]), at(100, [8, 8, 8, 7]), at(100, [8, 8, 8, 7, 7])];
    expect(trend(flat)?.stalled).toBe(true);
    // The same week 2 with one more rep on its best three sets is movement.
    const climbing = [at(100, [8, 8, 8]), at(100, [9, 8, 8, 6]), at(100, [9, 9, 8, 7, 6])];
    expect(trend(climbing)?.stalled).toBe(false);
  });

  it('names the best set since anything moved, and resets from it', () => {
    const history = [at(100, [9, 8, 8]), at(100, [8, 8, 8]), at(100, [8, 8, 8])];
    const suggestion = suggest(history);
    expect(suggestion.reason).toMatch(/^Stuck at 100kg × 9 for 3 sessions\. Reset to 90kg × 9/);
    expect(suggestion.reps).toBe(9);
  });

  it('starts counting again from a lighter weight: the reset already happened', () => {
    const history = [at(100, [8, 8, 8]), at(100, [8, 8, 8]), at(100, [8, 8, 8]), at(90, [8, 8, 8])];
    expect(trend(history)).toEqual({ mark: { weight_kg: 90, reps: 8 }, sessions: 1, stalled: false, climbing: false });
    expect(suggest(history).reason).toBe('Last time 90kg × 8. Go for 9.');
  });

  describe('what is not a judgeable session', () => {
    it('a deload week neither counts towards a stall', () => {
      const history = [at(100, [8, 8, 8]), at(100, [8, 8, 8]), at(100, [8, 8], { deload: true })];
      expect(trend(history)).toMatchObject({ sessions: 2, stalled: false });
    });

    it('nor ends one', () => {
      const history = [at(100, [8, 8, 8]), at(100, [8, 8, 8]), at(90, [10, 10], { deload: true }), at(100, [8, 8, 8])];
      expect(trend(history)).toMatchObject({ mark: { weight_kg: 100, reps: 8 }, sessions: 3, stalled: true });
    });

    it('a bad day neither counts towards a stall', () => {
      const history = [at(100, [8, 8, 8]), at(100, [8, 8, 8]), at(100, [8, 8, 8], { readiness: 'low' })];
      expect(trend(history)?.stalled).toBe(false);
      expect(suggest(history).kind).toBe('add_reps');
    });

    it('nor ends one', () => {
      const history = [at(100, [8, 8, 8]), at(90, [8, 8, 8], { readiness: 'low' }), at(100, [8, 8, 8]), at(100, [8, 8, 8])];
      expect(trend(history)).toMatchObject({ sessions: 3, stalled: true });
    });
  });

  describe('the deload week, as history', () => {
    it('is not what the next block builds on', () => {
      // Week 4 at 100kg, then the deload's lighter half: block two opens on week 4.
      const history = [at(100, [8, 8, 8, 8]), at(90, [8, 8], { deload: true })];
      expect(suggest(history)).toMatchObject({ kind: 'add_reps', weight_kg: 100, reps: 9 });
    });

    it('is still built on when there is nothing else', () => {
      // A lift first done in a deload week, or only ever on bad days.
      expect(suggest([at(90, [8, 8], { deload: true })])).toMatchObject({ weight_kg: 90, reps: 9 });
      expect(suggest([at(90, [8, 8], { readiness: 'low' })])).toMatchObject({ weight_kg: 90, reps: 9 });
      expect(trend([at(90, [8, 8], { deload: true })])).toBeNull();
    });
  });

  describe('the way out on coarse kit is reps', () => {
    it('chases two more reps first where the next plate is a big jump', () => {
      const history = [at(30, [12, 12, 11]), at(30, [12, 12, 11]), at(30, [12, 12, 11])];
      const suggestion = suggest(history, { exercise: pushdown, repRange: ACCESSORY, loading: STACK });
      expect(suggestion).toMatchObject({ kind: 'add_reps', weight_kg: 30, reps: 14 });
      expect(suggestion.reason).toBe('Stuck at 30kg × 12 for 3 sessions. 35kg is a big jump from 30kg, so chase 14 first, or swap it.');
    });

    it('past the top of the range, when the jump is what keeps not coming', () => {
      // Every set at the top, three times, and the 5kg jump never taken.
      const history = [at(30, [15, 15, 15]), at(30, [15, 15, 15]), at(30, [15, 15, 15])];
      const suggestion = suggest(history, { exercise: pushdown, repRange: ACCESSORY, loading: STACK });
      expect(suggestion).toMatchObject({ kind: 'add_reps', weight_kg: 30, reps: 17 });
    });

    it('catches a jump that failed and stepped back down to the same weight', () => {
      // 30kg × 15 earned the jump; 35kg × 9 fell short and stepped down to 30kg,
      // which then asked for 11. Back where it was, and climbing towards the
      // same wall: a stall, and the way past it is reps.
      const earned = at(30, [15, 15, 15]);
      const failedJump = session([{ weight: 35, reps: 9 }, { weight: 30, reps: 10 }, { weight: 30, reps: 10 }]);
      const history = [earned, failedJump, at(30, [11, 11, 11])];
      const suggestion = suggest(history, { exercise: pushdown, repRange: ACCESSORY, loading: STACK });
      expect(suggestion.reason).toMatch(/^Stuck at 30kg × 15 for 3 sessions\. 35kg is a big jump from 30kg, so chase 17 first/);
    });

    it('where there is nothing lighter to reset to', () => {
      const tiny = { mode: 'barbell' as const, barWeight: 20, plates: [1] };
      const history = [at(20, [8, 8, 8]), at(20, [8, 8, 8]), at(20, [8, 8, 8])];
      const suggestion = suggest(history, { loading: tiny });
      expect(suggestion).toMatchObject({ kind: 'add_reps', weight_kg: 20, reps: 10 });
      expect(suggestion.reason).toBe('Stuck at 20kg × 8 for 3 sessions. Nothing lighter to reset to, so chase 10 at 20kg first, or swap it.');
    });

    it('and on unloaded bodyweight work', () => {
      const history = [at(0, [8, 8, 8]), at(0, [8, 8, 8]), at(0, [8, 8, 8])];
      const suggestion = suggest(history, { exercise: pullUp, loading: FREE });
      expect(suggestion).toMatchObject({ kind: 'add_reps', weight_kg: 0, reps: 10 });
      expect(suggestion.reason).toBe('Stuck at 8 reps for 3 sessions. Chase 10 first, or swap it.');
    });

    it('but a fine barbell resets instead', () => {
      expect(suggest([at(60, [8, 8, 8]), at(60, [8, 8, 8]), at(60, [8, 8, 8])]).kind).toBe('reset');
    });
  });

  describe('what a stall never does', () => {
    it('reset a fine lift that hit the top of the range on every set: the jump is the way on', () => {
      const history = [at(100, [10, 10, 10]), at(100, [10, 10, 10]), at(100, [10, 10, 10])];
      expect(suggest(history)).toMatchObject({ kind: 'add_weight', weight_kg: 102.5 });
    });

    it('take over from the deload when the lift is failing', () => {
      const history = [at(100, [5, 5, 5]), at(100, [5, 5, 5]), at(100, [5, 5, 5])];
      const suggestion = suggest(history);
      expect(suggestion.kind).toBe('deload');
      expect(suggestion.reason).not.toMatch(/stuck/i);
    });

    it('speak on a day that is lighter on purpose', () => {
      const history = [at(100, [8, 8, 8]), at(100, [8, 8, 8]), at(100, [8, 8, 8])];
      const rough = suggest(history, { readiness: 'low' });
      expect(rough.reason).not.toMatch(/stuck/i);
      expect(rough.weight_kg).toBe(90);
      const deload = suggest(history, { week: { loadMultiplier: 0.9, isDeload: true } });
      expect(deload.reason).not.toMatch(/stuck/i);
    });

    it('add load: a reset is lighter and a chase holds the weight', () => {
      const fine = suggest([at(100, [8, 8, 8]), at(100, [8, 8, 8]), at(100, [8, 8, 8])]);
      expect(fine.weight_kg).toBeLessThan(100);
      const coarse = suggest([at(30, [12, 12, 11]), at(30, [12, 12, 11]), at(30, [12, 12, 11])], {
        exercise: pushdown,
        repRange: ACCESSORY,
        loading: STACK,
      });
      expect(coarse.weight_kg).toBe(30);
    });

    it('read a drop set as the session it hangs off', () => {
      // The same top set three times, with drops off the last one at 40kg.
      const { parent, children } = makeDropSet({ weight_kg: 100, reps: 8, set_index: 2 }, [80, 60]);
      day += 1;
      const withDrops: ExerciseSession = {
        workout_id: `w-${day}`,
        performed_at: new Date(Date.UTC(2026, 6, day)).toISOString(),
        sets: [makeSet({ weight_kg: 100, reps: 8, set_index: 0 }), makeSet({ weight_kg: 100, reps: 8, set_index: 1 }), parent, ...children],
        readiness: null,
      };
      expect(trend([at(100, [8, 8, 8]), at(100, [8, 8, 8]), withDrops])).toMatchObject({ mark: { weight_kg: 100, reps: 8 }, stalled: true });
    });
  });

  it('keeps a reset inside the prescribed range', () => {
    const NARROW = { low: 8, high: 12 };
    const history = [at(100, [12, 11, 11]), at(100, [12, 11, 11]), at(100, [12, 11, 11])];
    expect(suggest(history, { repRange: NARROW })).toMatchObject({ kind: 'reset', weight_kg: 90, reps: 12 });
  });

  it('works without a prescribed range too', () => {
    const history = [at(100, [8, 8, 7]), at(100, [8, 8, 7]), at(100, [8, 8, 7])];
    const suggestion = suggest(history, { repRange: null });
    expect(suggestion).toMatchObject({ kind: 'reset', weight_kg: 90, reps: 8 });
    expect(trend(history, null)?.stalled).toBe(true);
  });

  it('describes a stall in one line', () => {
    expect(describeStall({ mark: { weight_kg: 32.5, reps: 12 }, sessions: 4 })).toBe('Stuck at 32.5kg × 12 for 4 sessions.');
  });
});

/**
 * The first session back after a long break (`comeback.ts`): 10% lighter and
 * saying why, as a bad day is, and never judged afterwards.
 */
describe('coming back after a long break', () => {
  const evenSets = (weight: number, reps: number) => [{ weight, reps }, { weight, reps }, { weight, reps }];

  it('eases the first session back in 10% lighter, and says why', () => {
    const history = [session(evenSets(100, 8))];
    const normal = suggestNextSet({ exercise: squat, repRange: RANGE, loading: BAR, history })!;
    const back = suggestNextSet({ exercise: squat, repRange: RANGE, loading: BAR, history, comeback: 16 })!;
    expect(normal.weight_kg).toBe(102.5);
    // 10% off 102.5 is 92.25, rounded down to what the bar can make: 90.
    expect(back.weight_kg).toBe(90);
    expect(back.scaled_down).toBe(true);
    expect(back.reason).toMatch(/Back after 16 days, so 10% lighter to ease back in\.$/);
  });

  it('takes no step off a shorter break', () => {
    const history = [session(evenSets(100, 8))];
    const week = suggestNextSet({ exercise: squat, repRange: RANGE, loading: BAR, history, comeback: 13 })!;
    expect(week.weight_kg).toBe(102.5);
    expect(week.scaled_down).toBe(false);
  });

  it('takes one step, not two, on a rough day back', () => {
    const history = [session(evenSets(100, 8))];
    const rough = suggestNextSet({ exercise: squat, repRange: RANGE, loading: BAR, history, readiness: 'low', comeback: 20 })!;
    expect(rough.weight_kg).toBe(90);
    expect(rough.reason).not.toMatch(/low readiness/i);
  });

  it('is never judged: a short first session back counts towards no deload', () => {
    const history = (comeback: boolean) => [
      session([{ weight: 120, reps: 6 }]),
      { ...session([{ weight: 120, reps: 3 }]), comeback },
      session([{ weight: 120, reps: 4 }]),
    ];
    const suggest = (comeback: boolean) =>
      suggestNextSet({ exercise: squat, repRange: RANGE, loading: BAR, history: history(comeback) })!;
    // Short twice running would call the deload; with the first one back eased in, it is once.
    expect(suggest(false).kind).toBe('deload');
    expect(suggest(true).kind).not.toBe('deload');
  });
});
