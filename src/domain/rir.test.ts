import { describe, expect, it } from 'vitest';
import type { WorkoutSet } from '@/db/schema';
import { asksForRir, loggedRir, readsRir } from './rir';
import { makeSet } from './testFactories';

/** Working sets of one session, a minute apart, rated as given: made since the app stopped stamping RIR. */
function session(...rir: Array<number | null>): WorkoutSet[] {
  return rir.map((value, index) =>
    makeSet({
      set_index: index, rir: value,
      completed_at: `2026-10-14T17:0${index}:00.000Z`, created_at: '2026-10-14T16:58:00.000Z',
    }),
  );
}

/** The same, made while the app stamped the block week's target on every set it started. */
function stampingEra(...rir: Array<number | null>): WorkoutSet[] {
  return session(...rir).map((set) => ({ ...set, created_at: '2026-09-10T16:58:00.000Z' }));
}

describe('what the engine reads of RIR', () => {
  it('reads a rating on the last set alone, both ways', () => {
    expect(loggedRir(session(null, null, 3))).toBe(3);
    expect(loggedRir(session(null, null, 0))).toBe(0);
  });

  it('ignores a rating on an earlier set alone: the freshest set flatters the session', () => {
    expect(loggedRir(session(0, null, null))).toBeNull();
    expect(loggedRir(session(4, 3, null))).toBeNull();
  });

  it('takes the hardest reading once the last set is rated', () => {
    expect(loggedRir(session(4, null, 1))).toBe(1);
    expect(loggedRir(session(1, 3, 3))).toBe(1);
    expect(loggedRir(session(null, 2, 2))).toBe(2);
  });

  it('believes the same answer on every set: only the lifter writes RIR now', () => {
    expect(loggedRir(session(0, 0, 0))).toBe(0);
    expect(loggedRir(session(3, 3, 3))).toBe(3);
  });

  it('never reads one set on its own', () => {
    expect(loggedRir(session(4))).toBeNull();
  });

  it('judges "last" by when the sets were done, not by the order they came back in', () => {
    // IndexedDB returns a lift's sets in ID order, which is random.
    const [first, second, third] = session(null, null, 3);
    expect(loggedRir([third!, first!, second!])).toBe(3);
    const [a, b, c] = session(3, null, null);
    expect(loggedRir([b!, c!, a!])).toBeNull();
  });

  it('falls back to the set index, then the ID, when the times tie', () => {
    const tied = session(null, null, 1).map((set) => ({ ...set, completed_at: '2026-10-14T17:00:00.000Z' }));
    expect(loggedRir([...tied].reverse())).toBe(1);
  });

  it('leaves out AMRAP sets, back-offs, warm-ups and continuations', () => {
    // Each is done last and rated 0, so counting it would change the answer.
    const sets = session(null, 2);
    const late = (minute: number, more: Partial<WorkoutSet>) =>
      ({ ...makeSet({ rir: 0, completed_at: `2026-10-14T17:${minute}:00.000Z`, created_at: '2026-10-14T16:58:00.000Z' }), ...more });
    expect(loggedRir([...sets, late(15, { is_amrap: true })])).toBe(2);
    expect(loggedRir([...sets, late(16, { type: 'drop', parent_set_id: sets[1]!.id })])).toBe(2);
    expect(loggedRir([...sets, late(17, { type: 'back_off' })])).toBe(2);
    expect(loggedRir([...sets, late(18, { type: 'warmup' })])).toBe(2);
    expect(readsRir(makeSet({ type: 'warmup' }))).toBe(false);
  });
});

describe('a session from when the app stamped the week\'s target', () => {
  it('ignores the stamp: the same value on every set', () => {
    expect(loggedRir(stampingEra(3, 3, 3))).toBeNull();
  });

  it('ignores the stamp with a set added after it, which came last and unrated', () => {
    expect(loggedRir(stampingEra(3, 3, 3, null))).toBeNull();
  });

  it('ignores the stamp with one set cleared: the rest are still the stamp', () => {
    expect(loggedRir(stampingEra(null, 3, 3))).toBeNull();
    expect(loggedRir(stampingEra(3, null, 3))).toBeNull();
  });

  it('reads it only with every set rated, and not all the same, as it did then', () => {
    expect(loggedRir(stampingEra(4, 4, 3))).toBe(3);
    expect(loggedRir(stampingEra(null, null, 3))).toBeNull();
  });

  it('is read the old way when any of its sets is from then', () => {
    const [first, second] = stampingEra(3, 3);
    const added = session(null, null, 3)[2]!;
    expect(loggedRir([first!, second!, added])).toBeNull();
  });
});

describe('when the watch asks how many reps were left', () => {
  const [first, second, third] = session(null, null, null);

  it('asks after the last of a lift\'s working sets', () => {
    expect(asksForRir(third!, [first!, second!, third!], 0)).toBe(true);
  });

  it('waits while a set of the lift is left to do', () => {
    expect(asksForRir(second!, [first!, second!], 1)).toBe(false);
  });

  it('does not ask where the answer would never be read', () => {
    expect(asksForRir(first!, [first!], 0)).toBe(false);
    const amrap = makeSet({ is_amrap: true, completed_at: '2026-10-14T17:09:00.000Z' });
    expect(asksForRir(amrap, [first!, second!, amrap], 0)).toBe(false);
    const drop = makeSet({ type: 'drop', parent_set_id: second!.id });
    expect(asksForRir(drop, [first!, second!, drop], 0)).toBe(false);
  });
});
