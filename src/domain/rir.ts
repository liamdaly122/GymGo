import type { WorkoutSet } from '@/db/schema';
import { isTopWorkingSet } from './sets';

/**
 * Reps in reserve: how many more the lifter could have done. What the engine
 * reads of it, and when the watch asks for it, live here together, so the two
 * cannot disagree about which sets count.
 *
 * `sets.rir` means what the lifter assessed, and nothing else (CLAUDE.md, "What
 * the suggestion engine may read"). The phone takes it from the set in hand's
 * RIR row (Pro) and the set sheet (both modes); the watch asks once per lift,
 * on the rest after its last set (`asksForRir`).
 */

/** The answers offered, on the phone and the watch alike. 4 stands for 4 or more. */
export const RIR_VALUES = [0, 1, 2, 3, 4] as const;

/**
 * How many readable sets a session needs before its RIR is read. One set on
 * its own (a pyramid's top set, a lone top single) is judged by its reps
 * against the range alone, and from the stamping era (below) it could not be
 * told from the stamp.
 */
export const RIR_MIN_SETS = 2;

/**
 * When the app stopped stamping the block week's target RIR on every set it
 * started (e26f392, 24 September 2026; from 19 August), with a week's margin
 * for a phone that had not updated yet. A session with a set made before then
 * is read by the rule of that time; one made since, by the last set alone.
 */
export const STAMPING_ENDED = '2026-10-01T00:00:00.000Z';

/**
 * A set whose RIR the engine reads: a top-level working set that is not AMRAP.
 * An open-ended set is taken to failure by definition, so its RIR says nothing
 * about how the prescribed work felt; warm-ups, back-offs and the continuations
 * hanging off a set (drop, rest-pause, myo, cluster) are not the work it judges.
 */
export function readsRir(set: Pick<WorkoutSet, 'type' | 'completed' | 'deleted_at' | 'parent_set_id' | 'is_amrap'>): boolean {
  return isTopWorkingSet(set) && !set.is_amrap;
}

/** The order sets were done in: when, then where, then by ID so a tie always falls the same way. */
function performedOrder(a: WorkoutSet, b: WorkoutSet): number {
  if (a.completed_at && b.completed_at && a.completed_at !== b.completed_at) return a.completed_at < b.completed_at ? -1 : 1;
  return a.set_index - b.set_index || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/**
 * How much was left in the tank on a session of one lift, but only when the
 * lifter actually said: the hardest reading among its readable sets, or null.
 *
 * The last set done has to be rated. It is the most tired set, so its answer
 * is the honest one, and it is the one the watch asks about; a rating on an
 * earlier set alone is ignored, because the freshest set flatters the session.
 * With the last set rated, every rated set counts and the lowest wins.
 * Beginner mode logs RIR only when the lifter opens a set's sheet or answers
 * the watch, so null is the normal case and every rule built on this has to
 * fall through to the unaided behaviour.
 *
 * Plan sessions started from 19 August to 24 September 2026 arrived with the
 * block week's PRESCRIBED rir already stamped on every set (`STAMPING_ENDED`),
 * and those rows are still in the database. A session with a set made then is
 * read as it was at the time: only with every readable set rated, and not when
 * they all say the same, since nobody assesses four sets and finds exactly the
 * same answer each time. Clearing one stamped set does not make the rest an
 * answer. Since then nothing writes RIR but the lifter, so the same answer on
 * every set is an answer.
 */
export function loggedRir(sets: readonly WorkoutSet[]): number | null {
  const assessed = sets.filter(readsRir).sort(performedOrder);
  if (assessed.length < RIR_MIN_SETS) return null;
  const values = assessed.flatMap((set) => (set.rir === null ? [] : [set.rir]));

  if (assessed.some((set) => set.created_at < STAMPING_ENDED)) {
    if (values.length < assessed.length || new Set(values).size === 1) return null;
  } else if (assessed.at(-1)!.rir === null) {
    return null;
  }

  // The easiest set flatters the session; take the hardest reading.
  return Math.min(...values);
}

/**
 * Whether the watch asks how many reps were left, having just logged
 * `logged`: nothing of its lift is left to do (`leftToDo`, the lift's sets
 * neither done nor skipped), the set is one the engine reads, and with it the
 * lift has `RIR_MIN_SETS` or more such sets today, so `loggedRir` will read
 * the answer. `today` is every set of the lift done today, `logged` among them.
 *
 * So a lift whose last set is AMRAP, a drop or another continuation, a
 * back-off, or the top set of a pyramid (one working set) is never asked
 * about: the answer would be stored and never read. A lift ended early with
 * "Done with this lift" is not asked about either; there is no moment for it.
 *
 * A rule on the watch: ported to Swift as `asksForRir` in GymGoKit, held to
 * this by fixtures/watch/rir.json.
 */
export function asksForRir(logged: WorkoutSet, today: readonly WorkoutSet[], leftToDo: number): boolean {
  if (leftToDo > 0 || !readsRir(logged)) return false;
  return today.filter(readsRir).length >= RIR_MIN_SETS;
}
