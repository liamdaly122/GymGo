/**
 * Coming back after a long break.
 *
 * After any break of `COMEBACK_DAYS` or more, holiday or not (the owner's
 * choice), the first session back starts 10% lighter and says why, as a bad
 * day does (`progression.ts`). Strength fades a little over a fortnight off,
 * and the numbers left behind would otherwise ask for the next jump. That
 * session is lighter on purpose, so the engine never judges it: it counts
 * towards neither a deload nor a stall. The rewards welcome the same session
 * back with XP.
 *
 * Pure.
 */
import { localIsoDate } from './schedule';

/** Days away that make the next session a first session back. */
export const COMEBACK_DAYS = 14;

/** Whole days from one local day to another, YYYY-MM-DD; negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T12:00:00`) - Date.parse(`${from}T12:00:00`)) / 86_400_000);
}

/**
 * Days away before a session on `day`: since the newest of `trainedDays` on
 * or before it. Null with none, since a first session ever is no comeback.
 */
export function daysAwayBefore(day: string, trainedDays: readonly string[]): number | null {
  let newest: string | null = null;
  for (const trained of trainedDays) {
    if (trained <= day && (newest === null || trained > newest)) newest = trained;
  }
  return newest === null ? null : daysBetween(newest, day);
}

/** Whether a break is long enough to ease back in after. */
export const isComeback = (daysAway: number | null | undefined): daysAway is number =>
  typeof daysAway === 'number' && daysAway >= COMEBACK_DAYS;

/**
 * The workouts that were a first session back, by id: each began
 * `COMEBACK_DAYS` or more after the one before it, on the lifter's calendar.
 */
export function comebackWorkoutIds(workouts: ReadonlyArray<{ id: string; started_at: string }>): Set<string> {
  const ordered = [...workouts].sort((a, b) => a.started_at.localeCompare(b.started_at));
  const comebacks = new Set<string>();
  for (let index = 1; index < ordered.length; index += 1) {
    const away = daysBetween(localIsoDate(new Date(ordered[index - 1]!.started_at)), localIsoDate(new Date(ordered[index]!.started_at)));
    if (away >= COMEBACK_DAYS) comebacks.add(ordered[index]!.id);
  }
  return comebacks;
}
