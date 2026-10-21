/**
 * Whether the training-day reminders are on, when they come, and whether the
 * streak nudge comes too. The rule is src/domain/reminders.ts.
 *
 * Device-local, in localStorage like the plan builder's choices, and kept in
 * UserDefaults inside the app (`remember`): notifications belong to this
 * phone, and a synced home would need a new column, which is a migration the
 * owner runs by hand. Both are off until switched on.
 */
import { DEFAULT_REMINDER_TIME, reminderTime } from '@/domain/reminders';
import { remember } from '@/platform/durable';

export interface ReminderPrefs {
  on: boolean;
  /** "HH:MM", local. */
  time: string;
  streak: boolean;
}

export const DEFAULT_REMINDER_PREFS: ReminderPrefs = { on: false, time: DEFAULT_REMINDER_TIME, streak: false };

const KEY = 'gymgo.reminders';

/** Where localStorage is missing or refuses: tests, private windows. */
let memory: ReminderPrefs | null = null;

export function loadReminderPrefs(): ReminderPrefs {
  try {
    const stored = globalThis.localStorage?.getItem(KEY);
    if (stored) {
      const parsed = JSON.parse(stored) as Partial<Record<keyof ReminderPrefs, unknown>>;
      return {
        on: parsed.on === true,
        time: reminderTime(typeof parsed.time === 'string' ? parsed.time : null),
        streak: parsed.streak === true,
      };
    }
  } catch {
    // Unreadable or unparseable: fall through to memory, then to the defaults.
  }
  return memory ?? DEFAULT_REMINDER_PREFS;
}

export function saveReminderPrefs(prefs: ReminderPrefs): void {
  memory = prefs;
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(prefs));
    remember(KEY, JSON.stringify(prefs));
  } catch {
    // Kept in memory for this session.
  }
}
