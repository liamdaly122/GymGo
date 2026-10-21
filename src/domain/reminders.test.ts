import { describe, expect, it } from 'vitest';
import type { Plan, Workout } from '@/db/schema';
import {
  DEFAULT_REMINDER_TIME,
  isReminderId,
  planReminders,
  REMINDER_DAYS,
  reminderId,
  remindersAfterDiscard,
  remindersAfterStart,
  remindersAfterWatchEvent,
  reminderTime,
  sessionKey,
  type Reminder,
  type ReminderStreak,
  type SessionSize,
  type StoredReminderPlan,
} from './reminders';
import { addIsoDays } from './rewards/streak';
import { buildSchedule, localIsoDate, type ScheduledSession } from './schedule';
import { makeWorkout } from './testFactories';
import type { WatchEventKind } from './watchProtocol';

/** 5 October 2026 is a Monday. */
const MONDAY = '2026-10-05';

/** A moment on a local day: `moment('2026-10-05', '08:00')`. */
const moment = (day: string, time: string) => new Date(`${day}T${time}:00`);
const at = (day: string, time = '12:00') => moment(day, time).toISOString();

function plan(overrides: Partial<Plan> = {}): Plan {
  return {
    id: 'plan-1',
    name: 'Build muscle · Push / Pull / Legs',
    goal: 'hypertrophy',
    days_per_week: 3,
    block_weeks: 5,
    current_week: 1,
    started_at: at(MONDAY, '09:00'),
    routine_ids: ['push', 'pull', 'legs'],
    // Monday, Wednesday, Friday.
    training_days: [1, 3, 5],
    phase_name: null,
    deload_week: 5,
    completed_at: null,
    user_id: null,
    created_at: at(MONDAY, '09:00'),
    updated_at: at(MONDAY, '09:00'),
    deleted_at: null,
    ...overrides,
  };
}

const NAMES = new Map([
  ['push', 'Push A'],
  ['pull', 'Pull A'],
  ['legs', 'Legs A'],
]);

/** Every slot of the block: six exercises, about 55 minutes. */
const SIZES = new Map<string, SessionSize>(
  Array.from({ length: 5 }, (_unused, week) =>
    [0, 1, 2].map((sessionIndex) => [sessionKey({ week: week + 1, sessionIndex }), { exercises: 6, minutes: 55 }] as const),
  ).flat(),
);

/** A plan session trained on `day`: finished at 19:00, or still under way. */
function trained(day: string, week: number, sessionIndex: number, options: { from?: string; finished?: boolean } = {}): Workout {
  return makeWorkout({
    plan_id: 'plan-1',
    plan_week: week,
    plan_session_index: sessionIndex,
    started_at: at(day, options.from ?? '18:00'),
    finished_at: options.finished === false ? null : at(day, '19:00'),
  });
}

const scheduleOn = (day: string, workouts: Workout[] = []) =>
  buildSchedule({ plan: plan(), routineNames: NAMES, workouts, today: moment(day, '12:00') });

function remind(
  now: Date,
  workouts: Workout[] = [],
  options: { streak?: ReminderStreak | null; sizes?: Map<string, SessionSize>; schedule?: ScheduledSession[]; time?: string } = {},
) {
  return planReminders({
    now,
    time: options.time ?? '12:00',
    schedule: options.schedule ?? scheduleOn(localIsoDate(now), workouts),
    sizes: options.sizes ?? SIZES,
    streak: options.streak ?? null,
    underWay: null,
  });
}

/** Every day from `from` to `to`, inclusive. */
function daysFrom(from: string, to: string): string[] {
  const days: string[] = [];
  for (let day = from; day <= to; day = addIsoDays(day, 1)) days.push(day);
  return days;
}

const sessionOn = (reminders: Reminder[], day: string) =>
  reminders.find((reminder) => reminder.day === day && reminder.kind === 'session');

describe('a training-day reminder', () => {
  it("names the day's session at the reminder time, with its week and size", () => {
    const result = remind(moment(MONDAY, '08:00'));
    expect(result.pending[0]).toEqual({
      id: 202610051,
      kind: 'session',
      day: MONDAY,
      at: at(MONDAY),
      title: 'Push A today',
      body: 'Week 1 of 5 · 6 exercises · about 55 min',
    });
    expect(result.routineId).toBe('push');
  });

  it('comes every day a missed session rolls, saying where it was meant to be', () => {
    const { pending } = remind(moment(MONDAY, '08:00'));
    expect(pending.map((reminder) => reminder.day)).toEqual(daysFrom(MONDAY, addIsoDays(MONDAY, REMINDER_DAYS - 1)));
    expect(pending[1]).toMatchObject({
      day: '2026-10-06',
      title: 'Push A, moved from Monday',
      body: 'Still to do · 6 exercises · about 55 min',
    });
    // A week on, "Monday" could be either: the date says which.
    expect(pending[7]).toMatchObject({ day: '2026-10-12', title: 'Push A, moved from Mon 5 Oct' });
    // Nothing after it is ever named while it is still to do.
    expect(pending.every((reminder) => reminder.title.startsWith('Push A'))).toBe(true);
  });

  it('skips a day with nothing due', () => {
    const { pending } = remind(moment(MONDAY, '20:00'), [trained(MONDAY, 1, 0)]);
    expect(pending[0]).toMatchObject({ day: '2026-10-07', title: 'Pull A today' });
    expect(sessionOn(pending, '2026-10-06')).toBeUndefined();
  });

  it("does not come once the day's session is under way", () => {
    const { pending } = remind(moment(MONDAY, '07:00'), [trained(MONDAY, 1, 0, { from: '06:30', finished: false })]);
    expect(sessionOn(pending, MONDAY)).toBeUndefined();
    expect(pending[0]).toMatchObject({ day: '2026-10-07', title: 'Pull A today' });
  });

  it("starts tomorrow once today's time has gone, or is too close to book", () => {
    expect(remind(moment(MONDAY, '13:00')).pending[0]).toMatchObject({ day: '2026-10-06', title: 'Push A, moved from Monday' });
    // Booked half a minute ahead, iOS could deliver it before the booking lands.
    expect(remind(new Date(`${MONDAY}T11:59:30`)).pending[0]!.day).toBe('2026-10-06');
    expect(remind(moment(MONDAY, '11:59')).pending[0]!.day).toBe(MONDAY);
  });

  it('comes at the time set, in local time, across a change of the clocks', () => {
    // Booked on 20 October, through the clocks going back in Europe on the 25th.
    const { pending } = remind(moment('2026-10-20', '06:00'), [], { time: '07:30' });
    expect(pending.map((reminder) => reminder.day)).toContain('2026-10-26');
    for (const reminder of pending) {
      const local = new Date(reminder.at);
      expect([local.getHours(), local.getMinutes()], reminder.day).toEqual([7, 30]);
      expect(localIsoDate(local)).toBe(reminder.day);
    }
  });

  it("names a session without its size when the size is not known", () => {
    const { pending } = remind(moment(MONDAY, '08:00'), [], { sizes: new Map() });
    expect(pending[0]!.body).toBe('Week 1 of 5');
    expect(pending[1]!.body).toBe('Still to do');
  });

  it('counts one exercise as one', () => {
    const sizes = new Map([[sessionKey({ week: 1, sessionIndex: 0 }), { exercises: 1, minutes: 12 }]]);
    expect(remind(moment(MONDAY, '08:00'), [], { sizes }).pending[0]!.body).toBe('Week 1 of 5 · 1 exercise · about 12 min');
  });

  it('names nothing with no block running, or once the block is done', () => {
    expect(remind(moment(MONDAY, '08:00'), [], { schedule: [] })).toEqual({
      pending: [],
      afterStart: [],
      routineId: null,
      underWay: null,
    });

    const everySession = [1, 2, 3, 4, 5].flatMap((week) =>
      [0, 1, 2].map((sessionIndex) => trained(addIsoDays(MONDAY, (week - 1) * 7 + sessionIndex * 2), week, sessionIndex)),
    );
    expect(remind(moment('2026-11-07', '08:00'), everySession).pending).toEqual([]);
  });
});

describe('what the watch starting a session swaps in', () => {
  it('is the session after it, every day from its own date', () => {
    const { afterStart } = remind(moment(MONDAY, '08:00'));
    expect(afterStart[0]).toMatchObject({ day: '2026-10-07', title: 'Pull A today', body: 'Week 1 of 5 · 6 exercises · about 55 min' });
    expect(afterStart[1]).toMatchObject({ day: '2026-10-08', title: 'Pull A, moved from Wednesday' });
    expect(afterStart.every((reminder) => reminder.title.startsWith('Pull A'))).toBe(true);
  });

  it('is nothing after the last session of a block', () => {
    const allButLast = [1, 2, 3, 4, 5]
      .flatMap((week) => [0, 1, 2].map((sessionIndex) => ({ week, sessionIndex })))
      .filter(({ week, sessionIndex }) => week < 5 || sessionIndex < 2)
      .map(({ week, sessionIndex }) => trained(addIsoDays(MONDAY, (week - 1) * 7 + sessionIndex * 2), week, sessionIndex));
    const result = remind(moment('2026-11-06', '08:00'), allButLast);
    expect(result.pending[0]).toMatchObject({ day: '2026-11-06', title: 'Legs A today', body: 'Week 5 of 5 · 6 exercises · about 55 min' });
    expect(result.afterStart).toEqual([]);
    expect(result.routineId).toBe('legs');
  });

  it('leaves out the day of the start and every day before it', () => {
    const result = remind(moment(MONDAY, '08:00'));
    expect(remindersAfterStart(result, '2026-10-07')[0]!.day).toBe('2026-10-08');
    expect(remindersAfterStart(result, MONDAY)[0]!.day).toBe('2026-10-07');
  });

  it('gives way to the plan again when that workout is thrown away', () => {
    const result = remind(moment(MONDAY, '08:00'));
    // Thrown away at ten on Monday: the noon reminder still has its time to come.
    expect(remindersAfterDiscard(result, moment(MONDAY, '10:00'))[0]!.day).toBe(MONDAY);
    expect(remindersAfterDiscard(result, moment(MONDAY, '15:00'))[0]!.day).toBe('2026-10-06');
  });
});

describe('an event from the watch, as native code applies it', () => {
  const stored = (underWay: string | null = null): StoredReminderPlan => ({
    ...remind(moment(MONDAY, '08:00')),
    underWay,
    v: 1,
    madeAt: moment(MONDAY, '08:00').toISOString(),
  });
  const event = (kind: WatchEventKind, workoutId: string, when: Date, routineId: string | null = null) => ({
    kind,
    workoutId,
    at: when.toISOString(),
    routineId,
  });

  it('swaps in what comes after the session up next when the watch starts it, and notes the swap', () => {
    const plan = stored();
    const outcome = remindersAfterWatchEvent(plan, event('startWorkout', 'w-1', moment(MONDAY, '17:00'), 'push'), null, moment(MONDAY, '17:00'));
    expect(outcome!.reminders).toEqual(remindersAfterStart(plan, MONDAY));
    expect(outcome!.swap).toEqual({ madeAt: plan.madeAt, workoutId: 'w-1' });
  });

  it('swaps back when the watch throws that workout away', () => {
    const plan = stored();
    const swap = { madeAt: plan.madeAt, workoutId: 'w-1' };
    const outcome = remindersAfterWatchEvent(plan, event('discard', 'w-1', moment(MONDAY, '10:00')), swap, moment(MONDAY, '10:00'));
    expect(outcome).toEqual({ reminders: remindersAfterDiscard(plan, moment(MONDAY, '10:00')), swap: null });
    expect(outcome!.reminders[0]!.day).toBe(MONDAY);
  });

  it('books nothing when the watch throws away the workout the plan counted as under way', () => {
    const outcome = remindersAfterWatchEvent(stored('w-open'), event('discard', 'w-open', moment(MONDAY, '10:00')), null, moment(MONDAY, '10:00'));
    expect(outcome).toEqual({ reminders: [], swap: null });
  });

  it('leaves everything as it is for anything else', () => {
    const plan = stored();
    const at = moment(MONDAY, '17:00');
    // Something the plan did not offer.
    expect(remindersAfterWatchEvent(plan, event('startWorkout', 'w-1', at, 'legs'), null, at)).toBeNull();
    expect(remindersAfterWatchEvent(plan, event('finish', 'w-1', at), null, at)).toBeNull();
    expect(remindersAfterWatchEvent(plan, event('completeSet', 'w-1', at), null, at)).toBeNull();
    // A swap made against an older plan: the app has booked afresh since.
    expect(remindersAfterWatchEvent(plan, event('discard', 'w-1', at), { madeAt: 'older', workoutId: 'w-1' }, at)).toBeNull();
    expect(remindersAfterWatchEvent({ ...plan, routineId: null }, event('startWorkout', 'w-1', at, null), null, at)).toBeNull();
  });
});

/**
 * The reminders are the schedule, read a day at a time: whatever `buildSchedule`
 * has as today on each day, with nothing more trained, is what that day's
 * reminder names. And once the watch starts the session up next, what is
 * swapped in names what `buildSchedule` has on each day after the start.
 */
describe('the reminders follow the calendar', () => {
  const dueOn = (day: string, workouts: Workout[]) =>
    scheduleOn(day, workouts).find((session) => session.status === 'today') ?? null;

  /** The reminder against the session due: the same session, and moved exactly when the calendar says so. */
  function expectNames(reminder: Reminder | undefined, due: ScheduledSession | null, day: string) {
    expect(reminder ? reminder.title.split(/ today|, moved/)[0] : null, day).toBe(due?.name ?? null);
    if (reminder && due) expect(reminder.title.includes('moved from'), day).toBe(due.movedFrom !== null);
  }

  const scenarios: Array<{ name: string; now: Date; workouts: Workout[] }> = [
    { name: 'a block not yet trained', now: moment(MONDAY, '08:00'), workouts: [] },
    { name: 'Monday trained', now: moment(MONDAY, '20:00'), workouts: [trained(MONDAY, 1, 0)] },
    { name: 'Monday missed', now: moment('2026-10-06', '08:00'), workouts: [] },
    { name: 'a week behind', now: moment('2026-10-14', '08:00'), workouts: [trained(MONDAY, 1, 0)] },
    {
      name: 'on schedule, a week in',
      now: moment('2026-10-13', '08:00'),
      workouts: [trained(MONDAY, 1, 0), trained('2026-10-07', 1, 1), trained('2026-10-09', 1, 2), trained('2026-10-12', 2, 0)],
    },
    {
      name: 'into the deload, with the clocks going back',
      now: moment('2026-10-24', '08:00'),
      workouts: [1, 2, 3].flatMap((week) =>
        [0, 1, 2].map((sessionIndex) => trained(addIsoDays(MONDAY, (week - 1) * 7 + sessionIndex * 2), week, sessionIndex)),
      ),
    },
  ];

  for (const { name, now, workouts } of scenarios) {
    const today = localIsoDate(now);
    const last = addIsoDays(today, REMINDER_DAYS - 1);
    const result = remind(now, workouts);

    it(`${name}: each day's reminder names the session due that day`, () => {
      for (const day of daysFrom(today, last)) {
        // Today's, if its time has gone, is not booked: nothing to compare.
        if (moment(day, '12:00').getTime() - now.getTime() < 60_000) continue;
        expectNames(sessionOn(result.pending, day), dueOn(day, workouts), day);
      }
    });

    it(`${name}: once the watch starts the session up next, each day after names what is due then`, () => {
      const next = scheduleOn(today, workouts).find((session) => session.status !== 'done');
      if (!next) return;
      // Started on its own day or later. (Started early on a day this plan was
      // already trained, a double, the session after it comes a day late.)
      for (const startDay of daysFrom(next.date, addIsoDays(last, -1))) {
        const started = [...workouts, trained(startDay, next.week, next.sessionIndex, { finished: false })];
        const swapped = remindersAfterStart(result, startDay);
        for (const day of daysFrom(addIsoDays(startDay, 1), last)) {
          expectNames(sessionOn(swapped, day), dueOn(day, started), `${day}, started ${startDay}`);
        }
      }
    });
  }

  it('holds for a start on a rest day ahead of the session', () => {
    const workouts = [trained(MONDAY, 1, 0)];
    const result = remind(moment(MONDAY, '20:00'), workouts);
    // Wednesday's Pull A, started on the Tuesday.
    const started = [...workouts, trained('2026-10-06', 1, 1, { finished: false })];
    for (const day of daysFrom('2026-10-07', addIsoDays(MONDAY, REMINDER_DAYS - 1))) {
      expectNames(sessionOn(remindersAfterStart(result, '2026-10-06'), day), dueOn(day, started), day);
    }
  });
});

describe('the streak nudge', () => {
  const streak = (sessions: number, overrides: Partial<ReminderStreak> = {}): ReminderStreak => ({
    current: 6,
    weekStart: MONDAY,
    target: 3,
    sessions,
    ...overrides,
  });
  const noBlock = { schedule: [] as ScheduledSession[] };

  it('comes on the last day the week can still be made', () => {
    const { pending } = remind(moment('2026-10-07', '08:00'), [], { ...noBlock, streak: streak(2) });
    expect(pending).toEqual([
      {
        id: 202610112,
        kind: 'streak',
        day: '2026-10-11',
        at: at('2026-10-11'),
        title: 'Keep your 6-week streak',
        body: 'One more session this week does it.',
      },
    ]);
  });

  it('comes a day earlier for every session more the week needs', () => {
    const { pending } = remind(moment('2026-10-07', '08:00'), [], { ...noBlock, streak: streak(1) });
    expect(pending).toMatchObject([{ day: '2026-10-10', body: 'Two more sessions this week do it.' }]);
  });

  it("rides on the day's session reminder rather than buzzing twice", () => {
    const workouts = [trained(MONDAY, 1, 0), trained('2026-10-07', 1, 1)];
    const { pending } = remind(moment('2026-10-09', '08:00'), workouts, { streak: streak(2) });
    expect(pending.filter((reminder) => reminder.kind === 'streak')).toEqual([]);
    expect(sessionOn(pending, '2026-10-11')).toMatchObject({
      title: 'Legs A, moved from Friday',
      body: 'Still to do · 6 exercises · about 55 min\nOne more session this week keeps your 6-week streak.',
    });
    expect(sessionOn(pending, '2026-10-10')!.body).toBe('Still to do · 6 exercises · about 55 min');
  });

  it('counts the session up next toward the week once the watch has started it', () => {
    const workouts = [trained(MONDAY, 1, 0), trained('2026-10-07', 1, 1)];
    const result = remind(moment('2026-10-09', '08:00'), workouts, { streak: streak(2) });
    expect([...result.pending, ...result.afterStart].filter((reminder) => reminder.body.includes('streak'))).toHaveLength(1);
    expect(result.afterStart.some((reminder) => reminder.body.includes('streak'))).toBe(false);
  });

  it('says nothing with no streak to keep, the week made, or too few days left', () => {
    const quiet = (now: Date, nudge: ReminderStreak) => remind(now, [], { ...noBlock, streak: nudge }).pending;
    expect(quiet(moment('2026-10-07', '08:00'), streak(2, { current: 0 }))).toEqual([]);
    expect(quiet(moment('2026-10-07', '08:00'), streak(3))).toEqual([]);
    // Sunday, two short: Saturday was the last day it could be made.
    expect(quiet(moment('2026-10-11', '08:00'), streak(1))).toEqual([]);
  });

  it('is off unless switched on', () => {
    const { pending } = remind(moment('2026-10-07', '08:00'), [], { ...noBlock, streak: null });
    expect(pending).toEqual([]);
  });
});

describe('reminder IDs and times', () => {
  it('are one per day per kind, and recognisable', () => {
    expect(reminderId('2026-10-05', 'session')).toBe(202610051);
    expect(reminderId('2026-10-05', 'streak')).toBe(202610052);
    expect(isReminderId(202610051)).toBe(true);
    expect(isReminderId(202610052)).toBe(true);
    expect(isReminderId(202610053)).toBe(false);
    expect(isReminderId(7)).toBe(false);
  });

  it('read anything that is not a time as the default', () => {
    expect(reminderTime('07:30')).toBe('07:30');
    expect(reminderTime('7:30')).toBe(DEFAULT_REMINDER_TIME);
    expect(reminderTime('24:00')).toBe(DEFAULT_REMINDER_TIME);
    expect(reminderTime(null)).toBe(DEFAULT_REMINDER_TIME);
    expect(DEFAULT_REMINDER_TIME).toBe('12:00');
  });
});

/** Nothing comes on a day away, and nothing has rolled onto one. */
describe('a holiday', () => {
  const away = [{ from: '2026-10-07', to: '2026-10-11' }];
  const remindAway = (now: Date, workouts: Workout[] = [], streak: ReminderStreak | null = null, schedule?: ScheduledSession[]) =>
    planReminders({
      now,
      time: '12:00',
      schedule:
        schedule ??
        buildSchedule({ plan: plan(), routineNames: NAMES, workouts, today: moment(localIsoDate(now), '12:00'), holidays: away }),
      sizes: SIZES,
      streak,
      underWay: null,
      holidays: away,
    });

  it('books nothing on a day away', () => {
    const { pending } = remindAway(moment(MONDAY, '08:00'));
    expect(pending.map((reminder) => reminder.day)).toEqual([MONDAY, '2026-10-06', ...daysFrom('2026-10-12', '2026-10-18')]);
  });

  it('names the session up next from the first day back, in its usual place', () => {
    const { pending } = remindAway(moment('2026-10-08', '08:00'), [trained(MONDAY, 1, 0)]);
    expect(pending[0]).toMatchObject({ day: '2026-10-12', title: 'Pull A today' });
  });

  it('puts the streak nudge on the last day at home the week can still be made', () => {
    const awayAtTheEnd = [{ from: '2026-10-09', to: '2026-10-11' }];
    const { pending } = planReminders({
      now: moment(MONDAY, '08:00'),
      time: '12:00',
      schedule: [],
      sizes: SIZES,
      streak: { current: 6, weekStart: MONDAY, target: 2, sessions: 0 },
      underWay: null,
      holidays: awayAtTheEnd,
    });
    expect(pending).toMatchObject([{ kind: 'streak', day: '2026-10-07', body: 'Two more sessions this week do it.' }]);
  });
});
