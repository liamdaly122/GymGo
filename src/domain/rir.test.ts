import { describe, expect, it } from 'vitest';
import type { WorkoutSet } from '@/db/schema';
import { asksForRir, loggedRir, readsRir } from './rir';
import { makeSet } from './testFactories';

/** Three working sets of one session, a minute apart, rated as given. */
function session(...rir: Array<number | null>): WorkoutSet[] {
  return rir.map((value, index) =>
    makeSet({ set_index: index, rir: value, completed_at: `2026-10-14T17:0${index}:00.000Z` }),
  );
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
    // The same answer on two of three sets is a reading, not the old stamp.
    expect(loggedRir(session(null, 2, 2))).toBe(2);
  });

  it('ignores the old stamp: the same value on every set', () => {
    expect(loggedRir(session(3, 3, 3))).toBeNull();
  });

  it('ignores the old stamp with a set added after it, which came last and unrated', () => {
    expect(loggedRir(session(3, 3, 3, null))).toBeNull();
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
    const tied = [0, 1, 2].map((index) =>
      makeSet({ set_index: index, rir: index === 2 ? 1 : null, completed_at: '2026-10-14T17:00:00.000Z' }),
    );
    expect(loggedRir([...tied].reverse())).toBe(1);
  });

  it('leaves out AMRAP sets, back-offs, warm-ups and continuations', () => {
    const sets = session(null, 2);
    const amrapLast = makeSet({ set_index: 2, is_amrap: true, rir: 4, completed_at: '2026-10-14T17:05:00.000Z' });
    expect(loggedRir([...sets, amrapLast])).toBe(2);
    const drop = makeSet({ set_index: 3, type: 'drop', parent_set_id: sets[1]!.id, rir: 0, completed_at: '2026-10-14T17:06:00.000Z' });
    expect(loggedRir([...sets, drop])).toBe(2);
    const backOff = makeSet({ set_index: 4, type: 'back_off', rir: 0, completed_at: '2026-10-14T17:07:00.000Z' });
    expect(loggedRir([...sets, backOff])).toBe(2);
    expect(readsRir(makeSet({ type: 'warmup' }))).toBe(false);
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
