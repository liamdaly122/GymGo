import { describe, expect, it } from 'vitest';
import {
  currentHoliday,
  endHolidayEarly,
  firstDayHome,
  holidayOn,
  normaliseHolidays,
  replaceCurrentHoliday,
} from './holidays';

const august = { from: '2026-08-10', to: '2026-08-16' };

describe('normaliseHolidays', () => {
  it('drops what is not a holiday, orders them and merges the ones that meet', () => {
    expect(
      normaliseHolidays([
        { from: '2026-09-01', to: '2026-09-03' },
        { from: '2026-08-17', to: '2026-08-20' },
        august,
        { from: '2026-08-30', to: '2026-08-29' },
        { from: 'soon', to: '2026-08-20' },
      ]),
    ).toEqual([
      { from: '2026-08-10', to: '2026-08-20' },
      { from: '2026-09-01', to: '2026-09-03' },
    ]);
  });
});

describe('the days away', () => {
  it('include both ends', () => {
    expect(holidayOn('2026-08-10', [august])).toEqual(august);
    expect(holidayOn('2026-08-16', [august])).toEqual(august);
    expect(holidayOn('2026-08-17', [august])).toBeNull();
  });

  it('end on the first day back', () => {
    expect(firstDayHome('2026-08-12', [august])).toBe('2026-08-17');
    expect(firstDayHome('2026-08-09', [august])).toBe('2026-08-09');
    // Back to back, the second straight after the first.
    expect(firstDayHome('2026-08-12', [august, { from: '2026-08-17', to: '2026-08-18' }])).toBe('2026-08-19');
  });
});

describe('the holiday Plan shows', () => {
  it('is the one under way, else the next, never one that is over', () => {
    const past = { from: '2026-07-01', to: '2026-07-05' };
    expect(currentHoliday('2026-08-12', [past, august])).toEqual(august);
    expect(currentHoliday('2026-08-01', [past, august])).toEqual(august);
    expect(currentHoliday('2026-08-17', [past, august])).toBeNull();
  });

  it('is replaced or removed without touching the ones that are over', () => {
    const past = { from: '2026-07-01', to: '2026-07-05' };
    const later = { from: '2026-08-12', to: '2026-08-20' };
    expect(replaceCurrentHoliday([past, august], '2026-08-01', later)).toEqual([past, later]);
    expect(replaceCurrentHoliday([past, august], '2026-08-01', null)).toEqual([past]);
    expect(replaceCurrentHoliday([past], '2026-08-01', august)).toEqual([past, august]);
  });
});

describe('ending a holiday early', () => {
  it('ends it yesterday, so today is a day back', () => {
    expect(endHolidayEarly([august], '2026-08-13')).toEqual([{ from: '2026-08-10', to: '2026-08-12' }]);
  });

  it('takes it away altogether on its first day', () => {
    expect(endHolidayEarly([august], '2026-08-10')).toEqual([]);
  });

  it('leaves one that has not begun, or is over, alone', () => {
    expect(endHolidayEarly([august], '2026-08-01')).toEqual([august]);
    expect(endHolidayEarly([august], '2026-08-20')).toEqual([august]);
  });
});
