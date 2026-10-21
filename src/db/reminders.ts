/**
 * The training-day reminders, read out of the database.
 *
 * The running block on today's calendar, what the next two sessions hold, and
 * this week's streak, handed to the pure rule in src/domain/reminders.ts.
 * Nothing is written.
 */
import { db } from './db';
import { planScheduleFor, sessionPreview } from './queries';
import { loadRewards } from './rewards';
import type { Workout } from './schema';
import {
  planReminders,
  sessionKey,
  type ReminderPlan,
  type ReminderStreak,
  type SessionSize,
} from '@/domain/reminders';
import { dayOf } from '@/domain/rewards';
import { localIsoDate } from '@/domain/schedule';
import { scheduleDay } from '@/hooks/useToday';
import { storedHolidays } from '@/lib/holidays';

export interface ReminderChoices {
  /** "HH:MM", local. */
  time: string;
  /** Whether the streak nudge comes too. */
  streak: boolean;
}

/** The reminders to book at `now`, and the ones to swap in once the session up next is under way. */
export async function reminderPlanFor(now: Date, choices: ReminderChoices): Promise<ReminderPlan> {
  const today = scheduleDay(localIsoDate(now));
  const planned = await planScheduleFor(today);
  const schedule = planned?.schedule ?? [];
  const open = (await db.workouts.toArray()).filter(
    (workout) => workout.deleted_at === null && workout.finished_at === null,
  );

  // Only the next two sessions are ever named: the one up next, and the one after it.
  const sizes = new Map<string, SessionSize>();
  for (const session of schedule.filter((candidate) => candidate.status !== 'done').slice(0, 2)) {
    if (!session.routineId) continue;
    const preview = await sessionPreview(session.routineId, session.modifier);
    sizes.set(sessionKey(session), { exercises: preview.items.length, minutes: preview.minutes });
  }

  return planReminders({
    now,
    time: choices.time,
    schedule,
    sizes,
    streak: choices.streak ? await streakThisWeek(today, open) : null,
    underWay:
      open.find(
        (workout) =>
          workout.plan_id === planned?.plan.id && workout.plan_week !== null && workout.plan_session_index !== null,
      )?.id ?? null,
    holidays: storedHolidays(),
  });
}

/** The streak as the nudge needs it. A session under way this week counts, as it will once finished. */
async function streakThisWeek(today: Date, open: readonly Workout[]): Promise<ReminderStreak> {
  const { streak } = await loadRewards(today);
  const underWay = open.some((workout) => dayOf(workout.started_at) >= streak.thisWeek.start);
  return {
    current: streak.current,
    weekStart: streak.thisWeek.start,
    target: streak.thisWeek.target,
    sessions: streak.thisWeek.sessions + (underWay ? 1 : 0),
  };
}
