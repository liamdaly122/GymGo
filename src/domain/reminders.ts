/**
 * Training-day reminders: which notifications to have waiting on the phone.
 *
 * A reminder names the session actually due that day, as the calendar has
 * it. Nothing is ever missed (`buildSchedule`): a session not trained rolls
 * onto the next day, so its reminder comes again the next day, and every day
 * until it is done, which is the owner's choice. None comes on a day with
 * nothing due, and none once that day's session is under way or done.
 *
 * A notification has to be booked ahead, while the app runs, and it comes
 * whether the app runs or not. So the reminders are worked out on the one
 * assumption that holds until the app next runs: nothing more is trained.
 * Then the session up next stays up next, rolling a day at a time, so it is
 * due every day from its date on and nothing after it ever is. Training on
 * the phone changes the database, and the app works them out again.
 *
 * Training on the watch while the phone is locked runs none of this: iOS
 * freezes the web app. So the plan also carries what to have waiting once the
 * session up next is under way: the session after it, every day from its
 * date. Under the rollover rule that date does not move with the day the
 * session up next is trained, so native code swaps the list in when the
 * watch's start lands, leaving out the days up to the start, and swaps back
 * if the watch throws that workout away. That is `remindersAfterWatchEvent`,
 * the one rule native code keeps, ported to GymGoKit (`ReminderRules`) and
 * held to this one by fixtures/watch/reminders.json.
 *
 * The streak nudge, switched on separately: with a streak going and the week
 * short of its target, one notification on the last day the week can still
 * be made at a session a day. On a day a session is due it rides on that
 * session's reminder, so the phone never buzzes twice at once.
 *
 * Nothing is booked on a day away (`src/domain/holidays.ts`): the schedule
 * already keeps sessions off those days, the session up next is not named on
 * them while it waits, and the nudge counts only the days at home.
 *
 * Pure: the database layer supplies the schedule, the sessions' sizes and the
 * streak.
 */
import { isAway, type Holiday } from './holidays';
import { addIsoDays } from './rewards/streak';
import { localIsoDate, type ScheduledSession } from './schedule';
import type { WatchEvent } from './watchProtocol';

/** How far ahead reminders are booked. Two weeks after the app last ran, they stop. */
export const REMINDER_DAYS = 14;
/** A reminder closer than this is left out: booked after its time, iOS would deliver it at once. */
export const REMINDER_LEAD_MS = 60_000;
/** The owner's choice of time, until it is changed in Settings. */
export const DEFAULT_REMINDER_TIME = '12:00';

export type ReminderKind = 'session' | 'streak';

export interface Reminder {
  /**
   * The day as a number, times ten, plus 1 for a session or 2 for the streak:
   * one of each a day at most, so booking one again replaces it. The plugin
   * and native code both use it, as a string, for iOS's request identifier.
   */
  id: number;
  kind: ReminderKind;
  /** The local day it comes on, YYYY-MM-DD. */
  day: string;
  /** When, as an ISO instant: the reminder time on that day, local. */
  at: string;
  title: string;
  body: string;
}

/** What a session holds, the same numbers Today shows. */
export interface SessionSize {
  exercises: number;
  minutes: number;
}

export interface ReminderStreak {
  /** Weeks in a row that hit their target. */
  current: number;
  /** This week's first day, YYYY-MM-DD. */
  weekStart: string;
  /** What this week asks for. */
  target: number;
  /** Sessions that count this week so far, one under way included. */
  sessions: number;
}

export interface ReminderInput {
  now: Date;
  /** "HH:MM", local. Anything else reads as the default. */
  time: string;
  /** The running block on the calendar as it stands today; empty with none running. */
  schedule: readonly ScheduledSession[];
  /** What each session holds, by `sessionKey`. One missing is named without its size. */
  sizes: ReadonlyMap<string, SessionSize>;
  /** This week's streak while the nudge is switched on; null while it is off. */
  streak: ReminderStreak | null;
  /** The block's workout under way, if there is one: the schedule counts its session trained already. */
  underWay: string | null;
  /** Days away, when nothing is booked. */
  holidays?: readonly Holiday[];
}

export interface ReminderPlan {
  /** What to have waiting now. */
  pending: Reminder[];
  /** What to have waiting once the session up next is under way. */
  afterStart: Reminder[];
  /** The routine of the session up next: what the watch is offered to start. Null with none. */
  routineId: string | null;
  /**
   * The block's workout under way as the plan was made. Thrown away on the
   * watch, its session is due again, and nothing in the plan names it.
   */
  underWay: string | null;
}

/** The shape of `StoredReminderPlan`, which GymGoKit's `ReminderPlan` decodes field for field. */
export const REMINDER_PLAN_VERSION = 1;

/** The plan as it is left for native code, stamped so a swap can tell which plan it was made against. */
export interface StoredReminderPlan extends ReminderPlan {
  v: typeof REMINDER_PLAN_VERSION;
  /** When it was made, ISO. */
  madeAt: string;
}

/** Native code's note of a swap: the plan, and the workout whose start on the watch made it. */
export interface ReminderSwap {
  madeAt: string;
  workoutId: string;
}

/** Which slot of the block a session is, for `ReminderInput.sizes`. */
export const sessionKey = (session: Pick<ScheduledSession, 'week' | 'sessionIndex'>): string =>
  `${session.week}:${session.sessionIndex}`;

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** "HH:MM" as typed, or the default for anything that is not a time. */
export function reminderTime(time: string | null | undefined): string {
  return time && TIME.test(time) ? time : DEFAULT_REMINDER_TIME;
}

const KIND_DIGIT: Record<ReminderKind, number> = { session: 1, streak: 2 };

export function reminderId(day: string, kind: ReminderKind): number {
  return Number(day.replaceAll('-', '')) * 10 + KIND_DIGIT[kind];
}

/** Whether a notification's ID is one of these, rather than something else the app books. */
export function isReminderId(id: number): boolean {
  return /^\d{8}[12]$/.test(String(id));
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const SHORT_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const COUNTS = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven'];

const noon = (day: string) => new Date(`${day}T12:00:00`);

/** "Monday" within the week before `on`; past that "Mon 5 Oct", since the weekday alone would not say which week. */
function dayName(day: string, on: string): string {
  const date = noon(day);
  const daysAgo = Math.round((noon(on).getTime() - date.getTime()) / 86_400_000);
  if (daysAgo < 7) return WEEKDAYS[date.getDay()]!;
  return `${SHORT_WEEKDAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]}`;
}

/** "6 exercises · about 55 min", or null with nothing to count. */
function sizeLine(size: SessionSize | undefined): string | null {
  if (!size || size.exercises < 1) return null;
  return `${size.exercises} exercise${size.exercises === 1 ? '' : 's'} · about ${size.minutes} min`;
}

/**
 * The streak nudge's day, and how many sessions the week still needs: the
 * last day the week can be made at a session a day, days away not counted.
 * Null with no streak to keep, the week already made, or too few days left to
 * make it.
 */
function streakNudge(
  streak: ReminderStreak,
  sessions: number,
  today: string,
  holidays: readonly Holiday[],
): { day: string; needed: number } | null {
  if (streak.current < 1) return null;
  const needed = streak.target - sessions;
  if (needed < 1) return null;
  let home = 0;
  for (let offset = 6; offset >= 0; offset -= 1) {
    const day = addIsoDays(streak.weekStart, offset);
    if (isAway(day, holidays)) continue;
    home += 1;
    if (home === needed) return day >= today ? { day, needed } : null;
  }
  return null;
}

/**
 * The reminders to book now, and the ones to swap in once the session up next
 * is under way. Each list is booked as it stands: every reminder in it is
 * still to come.
 */
export function planReminders(input: ReminderInput): ReminderPlan {
  const today = localIsoDate(input.now);
  const last = addIsoDays(today, REMINDER_DAYS - 1);
  const time = reminderTime(input.time);
  const at = (day: string) => new Date(`${day}T${time}:00`).toISOString();
  const holidays = input.holidays ?? [];
  const toCome = (reminder: Reminder) => Date.parse(reminder.at) - input.now.getTime() >= REMINDER_LEAD_MS;

  const sessionReminder = (session: ScheduledSession, day: string): Reminder => {
    const size = sizeLine(input.sizes.get(sessionKey(session)));
    const moved = day > session.plannedDate;
    const lead = moved ? 'Still to do' : `Week ${session.modifier.week} of ${session.modifier.totalWeeks}`;
    return {
      id: reminderId(day, 'session'),
      kind: 'session',
      day,
      at: at(day),
      title: moved ? `${session.name}, moved from ${dayName(session.plannedDate, day)}` : `${session.name} today`,
      body: size ? `${lead} · ${size}` : lead,
    };
  };

  /** `session` every day from its date to the last day booked, and the nudge with `sessions` counted. */
  const remindersFor = (session: ScheduledSession | undefined, sessions: number): Reminder[] => {
    const reminders: Reminder[] = [];
    if (session) {
      for (let day = session.date > today ? session.date : today; day <= last; day = addIsoDays(day, 1)) {
        if (!isAway(day, holidays)) reminders.push(sessionReminder(session, day));
      }
    }

    const { streak } = input;
    const nudge = streak ? streakNudge(streak, sessions, today, holidays) : null;
    if (streak && nudge) {
      const weeks = `${streak.current}-week streak`;
      const count = COUNTS[nudge.needed - 1]!;
      const due = reminders.find((reminder) => reminder.day === nudge.day);
      if (due) {
        due.body += nudge.needed === 1
          ? `\nOne more session this week keeps your ${weeks}.`
          : `\n${count} more sessions this week keep your ${weeks}.`;
      } else {
        reminders.push({
          id: reminderId(nudge.day, 'streak'),
          kind: 'streak',
          day: nudge.day,
          at: at(nudge.day),
          title: `Keep your ${weeks}`,
          body: nudge.needed === 1 ? 'One more session this week does it.' : `${count} more sessions this week do it.`,
        });
      }
    }

    return reminders.filter(toCome).sort((a, b) => a.id - b.id);
  };

  // In date order, which for sessions still to do is also the order the plan runs them.
  const [next, after] = input.schedule.filter((session) => session.status !== 'done');
  const sessions = input.streak?.sessions ?? 0;
  return {
    pending: remindersFor(next, sessions),
    // Once the session up next is under way it counts toward this week.
    afterStart: next ? remindersFor(after, sessions + 1) : [],
    routineId: next?.routineId ?? null,
    underWay: input.underWay,
  };
}

/**
 * What native code has waiting once the watch starts the session up next on
 * `day`, with the phone locked: the plan's `afterStart`, from the day after.
 * That day itself is training.
 */
export function remindersAfterStart(plan: ReminderPlan, day: string): Reminder[] {
  return plan.afterStart.filter((reminder) => reminder.day > day);
}

/**
 * And if the watch then throws that workout away, at `now`: the plan's own
 * again, as many as are still to come, because the session is due again.
 */
export function remindersAfterDiscard(plan: ReminderPlan, now: Date): Reminder[] {
  return plan.pending.filter((reminder) => Date.parse(reminder.at) - now.getTime() >= REMINDER_LEAD_MS);
}

/**
 * What an event from the watch does to the reminders waiting, applied by
 * native code as the event lands, while this JavaScript may be frozen: the
 * reminders to have waiting instead, and the note of the swap to keep. Null
 * leaves everything as it is.
 *
 * - The watch starts the session up next: `remindersAfterStart`, from the
 *   day of the start, noted against this plan and that workout. A start that
 *   reaches the phone late (it was off) books none whose time has gone.
 * - The watch throws that workout away, the plan unchanged since: the plan's
 *   own again (`remindersAfterDiscard`).
 * - The watch throws away the plan's workout under way: its session is due
 *   again, and the plan cannot say so. Nothing waits until the app runs and
 *   books afresh, which is better than naming the wrong session.
 *
 * Anything else changes nothing: a set, a skipped rest, a finish (the start
 * already counted), a start of something the plan did not offer.
 */
export function remindersAfterWatchEvent(
  plan: StoredReminderPlan,
  event: Pick<WatchEvent, 'kind' | 'workoutId' | 'at' | 'routineId'>,
  swap: ReminderSwap | null,
  now: Date,
): { reminders: Reminder[]; swap: ReminderSwap | null } | null {
  if (event.kind === 'startWorkout' && plan.routineId !== null && event.routineId === plan.routineId) {
    return {
      reminders: remindersAfterStart(plan, localIsoDate(new Date(event.at))).filter(
        (reminder) => Date.parse(reminder.at) - now.getTime() >= REMINDER_LEAD_MS,
      ),
      swap: { madeAt: plan.madeAt, workoutId: event.workoutId },
    };
  }
  if (event.kind === 'discard') {
    if (swap && swap.madeAt === plan.madeAt && swap.workoutId === event.workoutId) {
      return { reminders: remindersAfterDiscard(plan, now), swap: null };
    }
    if (plan.underWay === event.workoutId) return { reminders: [], swap: null };
  }
  return null;
}
