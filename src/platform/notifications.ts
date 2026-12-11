import { App } from '@capacitor/app';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Preferences } from '@capacitor/preferences';
import { liveQuery } from 'dexie';
import { db } from '@/db/db';
import { reminderPlanFor } from '@/db/reminders';
import {
  isReminderId,
  REMINDER_PLAN_VERSION,
  type ReminderPlan,
  type StoredReminderPlan,
} from '@/domain/reminders';
import { subscribeHolidays } from '@/lib/holidays';
import { loadReminderPrefs } from '@/lib/reminderPrefs';
import { isNativeApp } from './native';

/**
 * Training-day reminders, as local notifications on the phone. Which ones, and
 * why, is the rule in src/domain/reminders.ts.
 *
 * Inside the app they are worked out again and booked afresh whenever what
 * they are built from may have changed: at launch, on resume, at local
 * midnight, a moment after the database changes, and when Settings changes
 * them. Each time every reminder waiting is cancelled and the new ones are
 * booked, so a session trained on the phone takes its reminders with it.
 *
 * The plan is also left in UserDefaults for native code. A session started on
 * the watch while the phone is locked never reaches this JavaScript, which iOS
 * has frozen, so WatchLink hands the watch's start to `TrainingReminders` in
 * GymGoKit, which swaps in the plan's reminders for after it.
 *
 * Reminders delivered and still on the Lock Screen are cleared when the app
 * comes to the front, and tapping one opens Today. With the app in front none
 * is shown (`presentationOptions` in capacitor.config.ts): Today says it.
 *
 * Outside the app nothing is booked or asked, and every function here does
 * nothing.
 */

/**
 * Where native code finds the plan. Preferences keeps it in UserDefaults as
 * "CapacitorStorage." + this, which is the key GymGoKit reads.
 */
export const REMINDER_PLAN_KEY = 'gymgo.reminderPlan';

/** A burst of database writes books once, this long after the last of them. */
const BOOK_DELAY_MS = 1000;

const warn = (what: string) => (cause: unknown) => console.warn(`GymGo: ${what}`, cause);

export type ReminderPermission = 'granted' | 'denied' | 'prompt' | 'unavailable';

const asPermission = (state: string): ReminderPermission =>
  state === 'granted' ? 'granted' : state === 'denied' ? 'denied' : 'prompt';

/** Whether iOS lets GymGo notify. `unavailable` on the website, where nothing is ever booked. */
export async function reminderPermission(): Promise<ReminderPermission> {
  if (!isNativeApp()) return 'unavailable';
  try {
    return asPermission((await LocalNotifications.checkPermissions()).display);
  } catch {
    return 'prompt';
  }
}

/** Asks iOS the first time. After that iOS answers as it was told, and only its Settings can change it. */
export async function askForReminders(): Promise<ReminderPermission> {
  if (!isNativeApp()) return 'unavailable';
  try {
    return asPermission((await LocalNotifications.requestPermissions()).display);
  } catch {
    return 'denied';
  }
}

// ---------------------------------------------------------------------------
// Booking
// ---------------------------------------------------------------------------

let bookChain: Promise<void> = Promise.resolve();
let bookTimer: ReturnType<typeof setTimeout> | null = null;

/** Works the reminders out again and books them, soon. Calls within the delay book once. */
export function refreshReminders(delay = BOOK_DELAY_MS): void {
  if (!isNativeApp()) return;
  if (bookTimer) clearTimeout(bookTimer);
  bookTimer = setTimeout(() => {
    bookTimer = null;
    // One booking at a time, so an older plan can never be booked after a newer one.
    bookChain = bookChain.then(bookNow).catch(warn('could not book the reminders'));
  }, delay);
}

async function bookNow(): Promise<void> {
  const prefs = loadReminderPrefs();
  const allowed = prefs.on && (await reminderPermission()) === 'granted';
  await book(allowed ? await reminderPlanFor(new Date(), prefs) : null);
}

async function book(plan: ReminderPlan | null): Promise<void> {
  // The plan for native code first, so a start on the watch that lands while
  // this books swaps against the new plan rather than the old.
  if (plan) {
    const stored: StoredReminderPlan = { v: REMINDER_PLAN_VERSION, madeAt: new Date().toISOString(), ...plan };
    await Preferences.set({ key: REMINDER_PLAN_KEY, value: JSON.stringify(stored) });
  } else {
    await Preferences.remove({ key: REMINDER_PLAN_KEY });
  }

  const { notifications } = await LocalNotifications.getPending();
  const waiting = notifications.filter((notification) => isReminderId(notification.id));
  if (waiting.length > 0) await LocalNotifications.cancel({ notifications: waiting.map(({ id }) => ({ id })) });
  if (!plan || plan.pending.length === 0) return;

  await LocalNotifications.schedule({
    notifications: plan.pending.map((reminder) => ({
      id: reminder.id,
      title: reminder.title,
      body: reminder.body,
      schedule: { at: new Date(reminder.at) },
      // There is no such file, so iOS plays its own notification sound. Left
      // out, the plugin books the notification silent.
      sound: 'default',
    })),
  });
}

/** Takes the reminders already delivered off the Lock Screen: the app is open, and Today says it. */
async function clearDelivered(): Promise<void> {
  const { notifications } = await LocalNotifications.getDeliveredNotifications();
  const ids = notifications.map((notification) => notification.id).filter(isReminderId);
  if (ids.length > 0) await LocalNotifications.removeDeliveredNotificationsById({ ids });
}

// ---------------------------------------------------------------------------
// Taps
// ---------------------------------------------------------------------------

const tapListeners = new Set<() => void>();
/** A tap that opened the app before anything listened: heard by the first listener. */
let tapWaiting = false;

/** Calls `listener` when a reminder is tapped. Returns the way to stop. */
export function onReminderTapped(listener: () => void): () => void {
  tapListeners.add(listener);
  if (tapWaiting) {
    tapWaiting = false;
    listener();
  }
  return () => {
    tapListeners.delete(listener);
  };
}

function tapped(): void {
  if (tapListeners.size === 0) tapWaiting = true;
  for (const listener of tapListeners) listener();
}

// ---------------------------------------------------------------------------
// Starting
// ---------------------------------------------------------------------------

function watchTheDatabase(): void {
  // What the reminders are built from: the sessions trained, the block, its
  // routines and what they hold, and the week's first day. Not the sets: a
  // session that counts is finished, which changes its workout. Returning a
  // new value every time makes every change count.
  liveQuery(async () => {
    await Promise.all([
      db.workouts.count(),
      db.plans.count(),
      db.routines.count(),
      db.routine_exercises.count(),
      db.settings.count(),
    ]);
    return Date.now();
  }).subscribe({
    next: () => refreshReminders(),
    error: warn('the reminders stopped watching the database'),
  });
}

function armMidnight(): void {
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5);
  setTimeout(() => {
    refreshReminders(0);
    armMidnight();
  }, next.getTime() - now.getTime());
}

function cameToFront(): void {
  void clearDelivered().catch(warn('could not clear the delivered reminders'));
  refreshReminders(0);
}

let started = false;

/** Starts the reminders. Inside the app only, once. */
export function startReminders(): void {
  if (!isNativeApp() || started) return;
  started = true;
  void Promise.all([
    App.addListener('resume', cameToFront),
    LocalNotifications.addListener('localNotificationActionPerformed', (action) => {
      if (isReminderId(action.notification.id)) tapped();
    }),
  ]).catch(warn('could not listen for the reminders'));
  watchTheDatabase();
  // A holiday set or ended moves the calendar the reminders are booked from.
  subscribeHolidays(() => refreshReminders());
  armMidnight();
  cameToFront();
}
