/**
 * Holidays: the days the lifter is away, set ahead on Plan.
 *
 * Liam's idea. Before it, going away cost something every day: nothing is
 * ever missed (`buildSchedule`), so the session not trained rolled onto each
 * day away and came back as a pile of sessions on consecutive days; the
 * reminders named it daily; and a fortnight short of the week's sessions
 * broke the streak. A holiday pauses the block instead. Its training days
 * are skipped and the block carries on after it in its usual rhythm, ending
 * that much later; no reminder is booked on a day away; and a week away
 * neither counts towards the streak nor breaks it.
 *
 * Kept on this phone only (`src/lib/holidays.ts`), the owner's choice: a
 * synced home would need a new column, a migration run by hand.
 *
 * Pure, and free of imports: the schedule and the streak both read it.
 */

export interface Holiday {
  /** The first day away, YYYY-MM-DD, local. */
  from: string;
  /** The last day away, YYYY-MM-DD, local, inclusive. */
  to: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** `day` moved by whole days, read at noon so a clock change cannot skip one. */
function addIsoDays(day: string, days: number): string {
  const date = new Date(`${day}T12:00:00`);
  date.setDate(date.getDate() + days);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${String(date.getDate()).padStart(2, '0')}`;
}

/** Valid ones only, oldest first, merged where they overlap or meet. */
export function normaliseHolidays(holidays: readonly Holiday[]): Holiday[] {
  const valid = holidays
    .filter((holiday) => DAY.test(holiday.from) && DAY.test(holiday.to) && holiday.from <= holiday.to)
    .map((holiday) => ({ from: holiday.from, to: holiday.to }))
    .sort((a, b) => a.from.localeCompare(b.from));
  const merged: Holiday[] = [];
  for (const holiday of valid) {
    const last = merged.at(-1);
    if (last && holiday.from <= addIsoDays(last.to, 1)) {
      if (holiday.to > last.to) last.to = holiday.to;
    } else {
      merged.push(holiday);
    }
  }
  return merged;
}

/** The holiday `day` falls in, or null. */
export function holidayOn(day: string, holidays: readonly Holiday[]): Holiday | null {
  return holidays.find((holiday) => holiday.from <= day && day <= holiday.to) ?? null;
}

export function isAway(day: string, holidays: readonly Holiday[]): boolean {
  return holidayOn(day, holidays) !== null;
}

/** `day`, or the day after the holiday it falls in: the first day back. */
export function firstDayHome(day: string, holidays: readonly Holiday[]): string {
  let next = day;
  for (let holiday = holidayOn(next, holidays); holiday; holiday = holidayOn(next, holidays)) {
    next = addIsoDays(holiday.to, 1);
  }
  return next;
}

/**
 * The holiday that matters on `today`: the one under way, else the next to
 * come. Null with neither. Past ones stay stored, since the block's dates
 * after them were shifted by them, but nothing shows them.
 */
export function currentHoliday(today: string, holidays: readonly Holiday[]): Holiday | null {
  return normaliseHolidays(holidays).find((holiday) => holiday.to >= today) ?? null;
}

/**
 * Coming home early, on `today`: a holiday under way ends yesterday, or goes
 * altogether if it only began today. Every other holiday is left alone.
 */
export function endHolidayEarly(holidays: readonly Holiday[], today: string): Holiday[] {
  return normaliseHolidays(holidays).flatMap((holiday) => {
    if (holiday.from > today || holiday.to < today) return [holiday];
    if (holiday.from === today) return [];
    return [{ from: holiday.from, to: addIsoDays(today, -1) }];
  });
}

/**
 * Sets the holiday the Plan screen shows: `next` replaces the one under way
 * or to come (`currentHoliday`), or is removed when null. Past holidays are
 * kept, for the dates they shifted.
 */
export function replaceCurrentHoliday(
  holidays: readonly Holiday[],
  today: string,
  next: Holiday | null,
): Holiday[] {
  const current = currentHoliday(today, holidays);
  const kept = normaliseHolidays(holidays).filter((holiday) => holiday.from !== current?.from);
  return normaliseHolidays(next ? [...kept, next] : kept);
}
