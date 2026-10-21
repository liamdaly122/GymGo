import { describe, expect, it } from 'vitest';
import { COMEBACK_DAYS, comebackWorkoutIds, daysAwayBefore, isComeback } from './comeback';

describe('days away before a session', () => {
  it('counts from the newest session on or before it', () => {
    expect(daysAwayBefore('2026-10-20', ['2026-09-01', '2026-10-04', '2026-10-25'])).toBe(16);
    expect(daysAwayBefore('2026-10-20', ['2026-10-20'])).toBe(0);
  });

  it('says nothing before a first session ever', () => {
    expect(daysAwayBefore('2026-10-20', [])).toBeNull();
    expect(daysAwayBefore('2026-10-20', ['2026-10-25'])).toBeNull();
  });

  it('makes a first session back from a fortnight on', () => {
    expect(isComeback(COMEBACK_DAYS)).toBe(true);
    expect(isComeback(COMEBACK_DAYS - 1)).toBe(false);
    expect(isComeback(null)).toBe(false);
  });
});

describe('the sessions that were a first session back', () => {
  it('are each one a fortnight or more after the one before', () => {
    const ids = comebackWorkoutIds([
      { id: 'c', started_at: '2026-10-20T10:00:00.000Z' },
      { id: 'a', started_at: '2026-09-01T10:00:00.000Z' },
      { id: 'b', started_at: '2026-09-10T10:00:00.000Z' },
      { id: 'd', started_at: '2026-10-21T10:00:00.000Z' },
    ]);
    // a is the first ever, b came 9 days after it, c 40 days after b, d the day after c.
    expect([...ids]).toEqual(['c']);
  });
});
