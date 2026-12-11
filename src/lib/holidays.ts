/**
 * The holidays set on Plan. The rules are src/domain/holidays.ts.
 *
 * Device-local, in localStorage like the reminder settings, and kept in
 * UserDefaults inside the app (`remember`): the owner chose this phone only
 * over a synced home, which would need a new column, a migration run by
 * hand. Past holidays stay: the block's dates after them were shifted by them.
 *
 * Unlike the reminder settings, the schedule is worked out from these, so a
 * change has to reach everything built on it: the screens (`useHolidays`),
 * the reminders and the watch (`subscribeHolidays`).
 */
import { normaliseHolidays, type Holiday } from '@/domain/holidays';
import { remember } from '@/platform/durable';

const KEY = 'gymgo.holidays';

/** One array until the holidays change, so React can compare it. */
let snapshot: Holiday[] | null = null;
const listeners = new Set<() => void>();

function read(): Holiday[] {
  try {
    const stored = globalThis.localStorage?.getItem(KEY);
    if (stored) {
      const parsed: unknown = JSON.parse(stored);
      if (Array.isArray(parsed)) {
        return normaliseHolidays(
          parsed.flatMap((entry) =>
            entry && typeof entry.from === 'string' && typeof entry.to === 'string' ? [{ from: entry.from, to: entry.to }] : [],
          ),
        );
      }
    }
  } catch {
    // Unreadable or unparseable: no holidays.
  }
  return [];
}

export function storedHolidays(): Holiday[] {
  snapshot ??= read();
  return snapshot;
}

export function saveHolidays(holidays: readonly Holiday[]): void {
  snapshot = normaliseHolidays(holidays);
  const value = JSON.stringify(snapshot);
  try {
    globalThis.localStorage?.setItem(KEY, value);
    remember(KEY, value);
  } catch {
    // Kept in memory for this session.
  }
  for (const listener of listeners) listener();
}

/** Calls `listener` whenever the holidays change. Returns the way to stop. */
export function subscribeHolidays(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
