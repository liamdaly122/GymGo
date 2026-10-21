/**
 * What to lift next.
 *
 * Double progression, per the brief: hold the weight and climb the rep range,
 * then add one increment and drop back to the bottom. Every suggestion carries a
 * plain-English `reason`, because the brief requires the app to be able to
 * explain each choice — a number with no justification is something you ignore.
 *
 * Suggestions are never enforced. They arrive as placeholders in an empty set
 * row and are overwritten by whatever you actually do.
 */
import type { Exercise, WorkoutSet } from '@/db/schema';
import type { Readiness } from './types';
import type { ExerciseSession } from './previousPerformance';
import { isHeavier, isTopWorkingSet } from './sets';
import { loadableWeight, nextLoadableAbove, nextLoadableBelow, type LoadingProfile } from './plates';
import { carryForward } from './carry';
import { isComeback } from './comeback';

export type SuggestionKind = 'add_weight' | 'add_reps' | 'repeat' | 'deload' | 'reset' | 'estimate';

/**
 * What the engine wants you to do, in a word: the chip beside the plan line on
 * the phone, and the word after the set's label on the watch. One table, so
 * the wrist and the phone say the same thing (the watch is sent the word, never
 * the kind to word for itself).
 */
export const SUGGESTION_VERB: Record<SuggestionKind, string> = {
  add_weight: 'Go up',
  add_reps: 'More reps',
  repeat: 'Hold',
  deload: 'Back off',
  reset: 'Reset',
  estimate: 'Estimate',
};

export interface Suggestion {
  weight_kg: number;
  reps: number;
  kind: SuggestionKind;
  /** Shown under the set row. Plain English, no jargon. */
  reason: string;
  /** Whether low readiness or a deload week pulled the load down. */
  scaled_down: boolean;
}

export interface RepRange {
  low: number;
  high: number;
}

export interface WeekAdjustment {
  loadMultiplier: number;
  isDeload: boolean;
}

export interface ProgressionInput {
  exercise: Exercise;
  /**
   * The range the session prescribes. Null for a freestyle workout, where
   * nothing was prescribed — and where the deload rule therefore cannot apply,
   * since there is no target to have fallen short of.
   */
  repRange: RepRange | null;
  /** Finished sessions containing this exercise. Order does not matter. */
  history: ExerciseSession[];
  loading: LoadingProfile;
  /** Readiness logged for the session being planned, not a past one. */
  readiness?: Readiness | null;
  /** Block week adjustment, when this session belongs to a training block. */
  week?: WeekAdjustment | null;
  /**
   * Days away before the session being planned (`daysAwayBefore`). From
   * `COMEBACK_DAYS` on it is a first session back, eased in 10% lighter.
   */
  comeback?: number | null;
}

/**
 * Brief rule 5: a session logged as low readiness carries 10% less load.
 *
 * Exported because the cold-start estimate has to apply the same rule. A bad
 * day that moved the numbers on lifts you have done and left the new ones
 * alone would make the control look broken, and re-typing 0.9 at the second
 * call site is how the two drift apart.
 */
export const LOW_READINESS_MULTIPLIER = 0.9;

/** The brief's defaults: 2.5kg for lower-body compounds, 1.25kg for everything else. */
const LOWER_BODY_PATTERNS = new Set(['squat', 'hinge', 'lunge']);
const LOWER_BODY_MUSCLES = new Set(['quadriceps', 'hamstrings', 'glutes', 'calves', 'adductors', 'abductors']);

export function incrementFor(exercise: Exercise): number {
  if (exercise.increment_kg !== null && exercise.increment_kg > 0) return exercise.increment_kg;
  const isLowerBody =
    LOWER_BODY_PATTERNS.has(exercise.movement_pattern) || LOWER_BODY_MUSCLES.has(exercise.primary_muscle);
  return exercise.is_compound && isLowerBody ? 2.5 : 1.25;
}

/** Top working sets only — a drop set can never drive a suggestion. */
function workingSets(session: ExerciseSession) {
  return session.sets.filter(isTopWorkingSet);
}

/**
 * The sets of a session that the step-down after a short set produced, in the
 * order they were done: a set lighter than a short set straight before it, and
 * about as heavy as `carryForward`'s step from that set (within one loadable
 * step below it), and the sets after it at that same weight, which carry
 * unchanged. Chains count, so 100 × 5, 90 × 6, 85 × 8 is two steps down.
 * Ramp-up sets, a burnout or a planned top single's back-offs are not in it.
 */
function stepDownSets(sets: readonly WorkoutSet[], low: number, loading: LoadingProfile): WorkoutSet[] {
  const ordered = [...sets].sort((a, b) =>
    a.completed_at && b.completed_at && a.completed_at !== b.completed_at
      ? a.completed_at < b.completed_at
        ? -1
        : 1
      : a.set_index - b.set_index,
  );
  const chain: WorkoutSet[] = [];
  let previous: WorkoutSet | null = null;
  let inChain = false;
  for (const set of ordered) {
    if (previous && previous.reps < low) {
      const step = carryForward([previous], low, loading);
      if (
        step?.stepped &&
        set.weight_kg < previous.weight_kg &&
        set.weight_kg >= nextLoadableBelow(step.weight_kg, loading)
      ) {
        chain.push(set);
        previous = set;
        inChain = true;
        continue;
      }
    } else if (inChain && previous && set.weight_kg === previous.weight_kg) {
      chain.push(set);
      previous = set;
      continue;
    }
    inChain = false;
    previous = set;
  }
  return chain;
}

const heavier = (best: WorkoutSet, set: WorkoutSet) => (isHeavier(set, best) ? set : best);
const newestFirst = (a: ExerciseSession, b: ExerciseSession) => Date.parse(b.performed_at) - Date.parse(a.performed_at);

/** What one past session comes to, as the engine reads it. */
interface SessionRead {
  /** Its top working sets. */
  working: WorkoutSet[];
  /** Those that were not open-ended. */
  closed: WorkoutSet[];
  /** What the session is judged by: the closed sets, or every set if all were open-ended. */
  judged: WorkoutSet[];
  /** The heaviest working set. */
  heaviest: WorkoutSet;
  /** The heaviest set the step-down after a short set took into the range. */
  steppedTo: WorkoutSet | null;
  /** What to build on: `steppedTo` when there is one, else the heaviest set. */
  top: WorkoutSet;
}

/**
 * Reads one session, or null when it has no working set.
 *
 * What to build on is the heaviest set, unless it fell short of the range and
 * a lighter one reached it. That is the step-down after a short set
 * (`carryForward` in carry.ts) doing its job, or a lifter backing off by hand,
 * and the weight that worked is the one to build on. Read from the set that
 * missed, every session asked for one more rep at the weight just missed, and
 * since the lighter sets end the failure streak, the deload never came either.
 *
 * Only against a prescribed range, since with none there is nothing to fall
 * short of; never an AMRAP set, which is not a target. Only the sets the app's
 * own step-down produced count (`stepDownSets`): a burnout at 60% after three
 * short sets, ramp-up sets logged as working, or a planned top single followed
 * by back-offs well below it are not a step-down, and the top set stays the
 * thing to build on.
 */
function readSession(session: ExerciseSession, prescribed: RepRange | null, loading: LoadingProfile): SessionRead | null {
  const working = workingSets(session);
  if (working.length === 0) return null;
  const heaviest = working.reduce(heavier, working[0]!);
  const closed = working.filter((set) => !set.is_amrap);
  const reachedRange =
    prescribed && heaviest.reps < prescribed.low
      ? stepDownSets(closed, prescribed.low, loading).filter(
          (set) => set.weight_kg < heaviest.weight_kg && set.reps >= prescribed.low,
        )
      : [];
  const steppedTo = reachedRange.length > 0 ? reachedRange.reduce(heavier, reachedRange[0]!) : null;
  return {
    working,
    closed,
    judged: closed.length > 0 ? closed : working,
    heaviest,
    steppedTo,
    top: steppedTo ?? heaviest,
  };
}

/**
 * Sessions worth judging, newest first.
 *
 * Two kinds of session are lighter on purpose, and both are skipped entirely.
 * One logged on a bad day: the brief says a low readiness session must not
 * count toward the failure counter, and letting it through would trigger
 * deloads off the back of one rough night's sleep. And one in a block's deload
 * week, which is 10% lighter and half the sets by design: read as history, it
 * had every block open on its numbers and climb back to where the block before
 * had already been, and it would have counted towards a stall or ended one.
 * The first session back after a long break is a third (`comeback.ts`): eased
 * in on purpose, so it can neither call a deload nor start one's count.
 */
function judgeableSessions(history: ExerciseSession[]): ExerciseSession[] {
  return history
    .filter((session) => workingSets(session).length > 0)
    .filter((session) => session.readiness !== 'low' && !session.deload && !session.comeback)
    .sort(newestFirst);
}

/** Three judgeable sessions at one weight without a new best is a stall. */
export const STALL_SESSIONS = 3;

/** How a lift has been going, from its judgeable sessions (`liftTrend`). */
export interface LiftTrend {
  /** The best set at the weight it builds on since anything last moved: the set to beat. */
  mark: { weight_kg: number; reps: number };
  /**
   * Judgeable sessions in a row at that weight since the mark was set, the
   * mark's own session included.
   */
  sessions: number;
  /** `sessions` has reached STALL_SESSIONS: three sessions without moving. */
  stalled: boolean;
  /**
   * The last thing that moved went up, a new best at this weight or this
   * weight heavier than the one before it, and it has not stalled since. A
   * lift's first session is not climbing, and nor is a weight that came down.
   */
  climbing: boolean;
}

/** Reps at the weight a session builds on, most first. */
function repsAtTop(read: SessionRead): number[] {
  const atTop = (sets: WorkoutSet[]) => sets.filter((set) => set.weight_kg === read.top.weight_kg);
  const judged = atTop(read.judged);
  return (judged.length > 0 ? judged : atTop(read.working)).map((set) => set.reps).sort((a, b) => b - a);
}

/**
 * More reps at the same weight than an earlier session: totalled over as many
 * of the best sets as both have, since a block's weeks add sets and the extra
 * ones come out shorter.
 */
function beats(newer: SessionRead, older: SessionRead): boolean {
  const ours = repsAtTop(newer);
  const theirs = repsAtTop(older);
  const count = Math.min(ours.length, theirs.length);
  const total = (reps: number[]) => reps.slice(0, count).reduce((sum, value) => sum + value, 0);
  return total(ours) > total(theirs);
}

/**
 * Whether a lift is stuck, or still climbing. Null with no judgeable session.
 *
 * Read off the judgeable sessions in a row at the weight the newest one builds
 * on, which after a step-down is the weight that worked. Walking them oldest
 * first, a session moves the lift when it beats the best before it there, so
 * one rep more on any set is movement: a slow climber, 8, 8, 7 then 8, 8, 8
 * then 9, 8, 8, is never stuck. A heavier weight is movement by itself, and a
 * lighter one starts the count again, since a reset has already happened. A
 * bad day and a deload week are not judgeable, so they neither count towards
 * a stall nor end one.
 *
 * Exported for the block's end, where a stalled accessory rotates and one
 * still climbing may stay.
 */
export function liftTrend(
  history: ExerciseSession[],
  repRange: RepRange | null,
  loading: LoadingProfile,
): LiftTrend | null {
  const reads = judgeableSessions(history).flatMap((session) => {
    const read = readSession(session, repRange, loading);
    return read ? [read] : [];
  });
  const weight = reads[0]?.top.weight_kg;
  if (weight === undefined) return null;

  const end = reads.findIndex((read) => read.top.weight_kg !== weight);
  const run = (end === -1 ? reads : reads.slice(0, end)).reverse();
  const before = end === -1 ? undefined : reads[end];

  let best = run[0]!;
  let sessions = 1;
  let up = before !== undefined && before.top.weight_kg < weight;
  for (const read of run.slice(1)) {
    if (beats(read, best)) {
      best = read;
      sessions = 1;
      up = true;
    } else {
      sessions += 1;
    }
  }

  const stalled = sessions >= STALL_SESSIONS;
  return { mark: { weight_kg: weight, reps: best.top.reps }, sessions, stalled, climbing: up && !stalled };
}

/** A step up of more than this is coarse: more than a reset takes off. */
const COARSE_JUMP = 0.1;

/**
 * The way out of a stall at this weight. More reps where the next weight up
 * is more than 10% heavier (`jump`: a light stack, the light dumbbells), since
 * the top of the range cannot earn a jump that size; where nothing lighter can
 * be loaded (`floor`: a bare bar, a stack's first plate); and for unloaded
 * bodyweight work. A reset anywhere else.
 */
function wayOut(weight: number, loading: LoadingProfile): 'unloaded' | 'jump' | 'floor' | 'reset' {
  if (!(weight > 0)) return 'unloaded';
  if (nextLoadableAbove(weight, loading) > weight * (1 + COARSE_JUMP)) return 'jump';
  if (!(nextLoadableBelow(weight, loading) < weight)) return 'floor';
  return 'reset';
}

/**
 * How many sessions in a row fell short of the bottom of the rep range.
 *
 * Judged on ALL of a session's working sets, not just its heaviest. Reading
 * only the heaviest read a successful session as a failure: work up to a top
 * single at 120kg for 3, then do four back-off sets of 10 at 100kg, and a
 * range of 8-12 was "failed" on the strength of the single — even though every
 * set that was actually a working set cleared the range comfortably.
 *
 * Deliberately weight-blind, per the brief: "fail to reach the bottom of the
 * rep range on the same exercise in two consecutive sessions". Backing off and
 * still missing is evidence the lift needs a deload, not evidence of a
 * different lift.
 */
function consecutiveFailures(sessions: ExerciseSession[], repRange: RepRange): number {
  let count = 0;
  for (const session of sessions) {
    const sets = workingSets(session);
    if (sets.length === 0) break;
    if (sets.some((set) => set.reps >= repRange.low)) break;
    count += 1;
  }
  return count;
}

function formatWeight(kg: number): string {
  return Number.isInteger(kg) ? `${kg}kg` : `${kg.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')}kg`;
}

/**
 * "Stuck at 100kg × 8 for 3 sessions." The plan line's words for a stall, and
 * the block's end's for an accessory that rotates because of one.
 */
export function describeStall(trend: Pick<LiftTrend, 'mark' | 'sessions'>): string {
  const { weight_kg: weight, reps } = trend.mark;
  return `Stuck at ${weight > 0 ? `${formatWeight(weight)} × ${reps}` : `${reps} reps`} for ${trend.sessions} sessions.`;
}

/**
 * How much was left in the tank — but only when the lifter actually said.
 *
 * Two things make a reading untrustworthy, and both are common.
 *
 * Beginner mode never logs RIR at all, so null is the normal case and every
 * rule built on this has to fall through to the unaided behaviour.
 *
 * And plan sessions used to arrive with the block week's PRESCRIBED rir already
 * stamped on every set. Those rows are still in the database. An identical
 * value across every set is the fingerprint of that stamping — nobody assesses
 * four sets and finds exactly the same answer each time — so it is not read
 * back. The cost is that a genuinely uniform session is ignored, which errs
 * conservative, and conservative is the only safe direction for a number the
 * lifter reports about themselves.
 *
 * AMRAP sets are excluded: an open-ended set is taken to failure by definition,
 * so its RIR says nothing about how the prescribed work felt.
 */
function loggedRir(sets: WorkoutSet[]): number | null {
  const assessed = sets.filter((set) => !set.is_amrap);
  if (assessed.length < 2) return null;
  if (assessed.some((set) => set.rir === null)) return null;

  const values = assessed.map((set) => set.rir!);
  if (new Set(values).size === 1) return null;

  // The easiest set flatters the session; take the hardest reading.
  return Math.min(...values);
}

/** By how much an open-ended final set beat the top of the range. */
function amrapOvershoot(sets: WorkoutSet[], repRange: RepRange): number {
  const amrap = sets.filter((set) => set.is_amrap);
  if (amrap.length === 0) return 0;
  return Math.max(0, Math.max(...amrap.map((set) => set.reps)) - repRange.high);
}

/** Two increments rather than one, when the evidence says the jump was earned. */
const BIG_JUMP_RIR = 3;
const BIG_JUMP_AMRAP_OVERSHOOT = 3;

/** How many reps past the mark a stall on coarse kit chases before the jump. */
const STALL_CHASE_REPS = 2;

/**
 * The next set to aim for, or null when there is no history to reason from.
 *
 * Null rather than a guess: inventing a starting weight for a lift you have
 * never done is worse than saying nothing, because it looks authoritative.
 */
export function suggestNextSet(input: ProgressionInput): Suggestion | null {
  const { exercise, loading } = input;
  const prescribed = input.repRange;
  const sessions = judgeableSessions(input.history);
  // With nothing judgeable, the newest session that was lighter on purpose is
  // still better to build on than nothing. It counts for nothing else.
  const last = sessions[0] ?? input.history.filter((session) => workingSets(session).length > 0).sort(newestFirst)[0];
  const read = last ? readSession(last, prescribed, loading) : null;
  if (!read) return null;

  const { working: lastWorking, closed, judged, heaviest: lastTop, steppedTo, top } = read;

  /*
   * With no prescribed range, judge against what was actually done last time:
   * matching every set at that weight is the thing to beat.
   *
   * Built from the heaviest NON-AMRAP set, because an open-ended set is not a
   * target. Take one to 15 and a range built from it would demand 15 reps of
   * every set forever — a target nobody set, that gets harder the better the
   * session went.
   */
  const closedTop = closed.length > 0 ? closed.reduce(heavier, closed[0]!) : null;
  const repRange: RepRange =
    prescribed ?? { low: (closedTop ?? lastTop).reps, high: (closedTop ?? lastTop).reps };

  // An open-ended set cannot show you held the top of the range: it was taken
  // to failure by definition, so it says nothing about the prescribed work.
  // After a step-down the set that missed is in here at another weight, so
  // the next session holds the lighter weight rather than adding to it.
  const atSameWeight = judged.filter((set) => set.weight_kg === top.weight_kg);
  const everySetHitTop =
    atSameWeight.length === judged.length &&
    judged.length > 0 &&
    judged.every((set) => set.reps >= repRange.high);

  // No prescription, no failure: you cannot fall short of a target nobody set.
  // A step-down leaves this alone: a session where even the lighter sets
  // missed still counts towards the deload.
  const failures = prescribed ? consecutiveFailures(sessions, prescribed) : 0;

  /*
   * What the lifter told us about last session, beyond the numbers.
   *
   * Both are logged today and neither was ever read back. They only ever make
   * the suggestion braver or more cautious by one step, and both are absent in
   * Beginner mode, so the unaided behaviour is the default rather than a
   * fallback.
   */
  const rir = loggedRir(lastWorking);
  const overshoot = prescribed ? amrapOvershoot(lastWorking, prescribed) : 0;
  const earnedBigJump = (rir !== null && rir >= BIG_JUMP_RIR) || overshoot >= BIG_JUMP_AMRAP_OVERSHOOT;
  const atFailure = rir === 0;

  const increment = incrementFor(exercise);
  let signalNote = '';

  const previousWeight = top.weight_kg;
  let weight = previousWeight;
  let reps = repRange.low;
  let kind: SuggestionKind;
  let goingLighter = false;

  /*
   * Three judgeable sessions at this weight without a new best (`liftTrend`).
   * Not on a day that is lighter on purpose, which will not be judged either,
   * and not when two failures already call for the deload.
   *
   * The way out is more reps where the next weight up is more than 10%
   * heavier, which the top of the range cannot earn (a light stack, the light
   * dumbbells), or where nothing lighter can be loaded: two past the mark
   * first, then the jump. Anywhere else it is a reset, 10% lighter and at
   * least one real step, at the reps it stalled at. Either way the reason
   * offers a swap instead.
   */
  const comingBack = isComeback(input.comeback);
  const trend =
    input.readiness === 'low' || input.week?.isDeload || comingBack ? null : liftTrend(input.history, prescribed, loading);
  const stall = trend?.stalled && failures < 2 ? trend : null;
  const way = stall ? wayOut(previousWeight, loading) : null;
  const chasing = way !== null && way !== 'reset';

  if (failures >= 2) {
    // Brief rule 3: two sessions short of the bottom of the range, back off 10%.
    // Floored to the next weight down so a 10% cut on a coarse machine cannot
    // round back to the weight that was already too heavy.
    weight = Math.min(previousWeight * 0.9, nextLoadableBelow(previousWeight, loading));
    kind = 'deload';
    goingLighter = true;
  } else if (stall && chasing) {
    // Before the jump, which is what will not come: the reps can go past the
    // top of the range here, so that the jump lands inside it.
    kind = 'add_reps';
    reps = stall.mark.reps + STALL_CHASE_REPS;
  } else if (everySetHitTop && atFailure) {
    // Top of the range, but the last set went to failure to get there. Adding
    // load now books a failure next session; own this weight first.
    kind = 'repeat';
    reps = repRange.high;
    signalNote = ' The last set went to failure, so own this weight before adding.';
  } else if (everySetHitTop) {
    // Brief rule 1: top of the range on every set, so add one increment. The
    // increment is raised to the equipment's own step where that is coarser —
    // 1.25kg on a 5kg cable stack would otherwise round back to no change and
    // stall progression silently.
    //
    // Two increments when you finished with reps to spare: hitting the top of
    // the range at RIR 3, or running an AMRAP well past it, means one step is
    // leaving progress on the table.
    weight = Math.max(previousWeight + increment, nextLoadableAbove(previousWeight, loading));
    // A second step taken the same way, so a coarse stack moves a real notch
    // rather than an arithmetic one that rounds back.
    if (earnedBigJump) weight = Math.max(weight + increment, nextLoadableAbove(weight, loading));
    kind = 'add_weight';
    if (earnedBigJump) {
      signalNote =
        rir !== null && rir >= BIG_JUMP_RIR
          ? ` You logged ${rir} left in the tank, so this is a double jump.`
          : ` Your AMRAP beat the range by ${overshoot}, so this is a double jump.`;
    }
  } else if (stall) {
    // Stuck short of the top of the range on kit that can go lighter.
    weight = Math.min(previousWeight * 0.9, nextLoadableBelow(previousWeight, loading));
    reps = prescribed ? Math.min(prescribed.high, Math.max(prescribed.low, stall.mark.reps)) : stall.mark.reps;
    kind = 'reset';
    goingLighter = true;
  } else if (atFailure && top.reps < repRange.low) {
    // Nothing left and still short of the range. Adding weight now would only
    // book another failure; hold and earn the reps first.
    kind = 'add_reps';
    reps = repRange.low;
    signalNote = ' You logged nothing left in the tank, so hold here for now.';
  } else if (top.reps >= repRange.high) {
    kind = 'add_reps';
    // After a step-down the target stays inside the prescription, however
    // many reps the lighter sets ran to.
    reps = steppedTo ? repRange.high : top.reps;
  } else {
    kind = 'add_reps';
    reps = Math.min(repRange.high, top.reps + 1);
  }

  // Brief rule 5: a bad day scales the load, and only for this session. The
  // first session back after a long break is eased in by the same step, and
  // the two never stack: one lighter day is one 10% step.
  let scaledDown = false;
  if (input.readiness === 'low' || comingBack) {
    weight *= LOW_READINESS_MULTIPLIER;
    scaledDown = true;
    goingLighter = true;
  }

  if (input.week?.isDeload) {
    weight *= input.week.loadMultiplier;
    scaledDown = true;
    goingLighter = true;
  } else if (input.week && input.week.loadMultiplier !== 1) {
    weight *= input.week.loadMultiplier;
  }

  // Brief rule 2: never suggest a weight this gym cannot make. A deload errs
  // light; everything else snaps to whichever loadable weight is closest.
  weight = loadableWeight(weight, loading, goingLighter ? { direction: 'down' } : {});

  // The reason is written from the weight that actually came out, never from
  // what was asked for, so it can never claim a jump the suggestion did not make.
  const delta = Math.round((weight - previousWeight) * 100) / 100;
  const stuck = stall ? describeStall(stall) : '';
  let reason: string;

  if (kind === 'repeat') {
    reason = `You hit ${repRange.high} on every set at ${formatWeight(previousWeight)}.`;
  } else if (kind === 'deload') {
    reason = `Short of ${repRange.low} reps twice running. Down to ${formatWeight(weight)} and build back up.`;
  } else if (kind === 'reset') {
    reason = `${stuck} Reset to ${formatWeight(weight)} × ${reps} and build back up, or swap it.`;
  } else if (way === 'jump') {
    // "Stuck at 30kg × 12 for 3 sessions. 35kg is a big jump from 30kg, so chase 14 first, or swap it."
    reason = `${stuck} ${formatWeight(nextLoadableAbove(weight, loading))} is a big jump from ${formatWeight(weight)}, so chase ${reps} first, or swap it.`;
  } else if (way === 'floor') {
    reason = `${stuck} Nothing lighter to reset to, so chase ${reps} at ${formatWeight(weight)} first, or swap it.`;
  } else if (way === 'unloaded') {
    reason = `${stuck} Chase ${reps} first, or swap it.`;
  } else if (kind === 'add_weight') {
    reason =
      delta > 0
        ? `You hit ${repRange.high} on every set at ${formatWeight(previousWeight)}. Add ${formatWeight(delta)}.`
        : `You hit ${repRange.high} on every set at ${formatWeight(previousWeight)}. Hold here and add reps.`;
  } else if (steppedTo) {
    // "100kg × 5 was under 8; 90kg × 8 worked. Go for 9."
    const worked = `${formatWeight(lastTop.weight_kg)} × ${lastTop.reps} was under ${repRange.low}; ${formatWeight(previousWeight)} × ${top.reps} worked.`;
    reason =
      reps === top.reps
        ? `${worked} Match it on every set to earn the next jump.`
        : reps < top.reps
          ? `${worked} Match ${reps} on every set to earn the next jump.`
          : `${worked} Go for ${reps}.`;
  } else if (reps === top.reps) {
    reason = `Match ${formatWeight(previousWeight)} × ${reps} on every set to earn the next jump.`;
  } else {
    reason = `Last time ${formatWeight(previousWeight)} × ${top.reps}. Go for ${reps}.`;
  }

  reason += signalNote;
  if (comingBack) reason += ` Back after ${input.comeback} days, so 10% lighter to ease back in.`;
  else if (input.readiness === 'low') reason += ' Scaled down 10% because you logged low readiness.';
  if (input.week?.isDeload) reason += ' Deload week — lighter on purpose.';

  return {
    weight_kg: weight,
    reps: Math.max(1, Math.round(reps)),
    kind,
    reason,
    scaled_down: scaledDown,
  };
}
