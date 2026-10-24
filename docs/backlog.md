# Backlog: notes from the gym, not yet done

Things the owner has asked for or noticed that nobody has fixed yet. When one
is done, it leaves this file and its rule goes into `CLAUDE.md`, as the earlier
gym notes did. The three gaps found while planning the iPhone app are listed
in `docs/native-roadmap.md` under "Found while reading".

## 10 October 2026

### 1. The previous-performance line does not recognise a lift already logged

**Seen:** the text under an exercise during a workout does not say what was
done last time, for exercises that have been logged before.

**Found on 10 October:** the suggestion engine only ever falls back to an
estimate when the exercise has no finished history under its exact ID, so a
lift that "should" be recognised is a different exercise in the library: a
variant, or one a swap or a block rotation put in its place. The side-lateral
note (fixed the same day) made that look much worse, by naming an unrelated
lift. The estimate now says "First time on <exercise>", so the next time it
happens the exercise is named. Still to do: confirm with the owner which
lifts, and decide whether history should carry across a lift family (a
Dumbbell Side Lateral Raise counting a Side Lateral Raise's history), which
is a change to the counting rules and needs the owner's say.

**Where to look:** `src/domain/previousPerformance.ts` (the best working set
from the last time the exercise was performed) and whatever the set in hand
renders under the name. Check how the history is looked up: by exercise id
only? A swap or a block rotation repoints a routine row at a different
exercise id, so history under the old id would not be found. Check also that
it reads finished workouts only and whether the current session is excluded
on purpose, and whether the home-screen app's data differs from the browser
suites' (the suites may only ever see a first session).

**Done when:** a lift logged in a finished session shows its last best working
set under its name the next time it comes up, and a browser suite proves it
across two sessions.

### 3. Is progressive overload actually suggested, and intelligently?

**Asked:** when a lift has been logged before, suggest the next weight from
progressive overload. Within a session, if the reps drop at a weight, suggest
a lower weight for the next set.

**Done in build 8:** the in-session half, the step-down when reps fall short
(roadmap decision 19; `CLAUDE.md`, "A set that fell short of the range steps
down a notch").

**Still open:** whether the across-session suggestion
(`src/domain/progression.ts`) reaches the screen, which note 1 will show.

### 4. How much do the exercises change, block to block?

**Asked:** do exercises shuffle by block or by plan? The owner wants variety
so it stays fun; some lifts can carry over.

**What exists:** within a block the same exercises run every week on purpose,
so the progression engine has something to compare. At the end of a block
`rotateAccessories` (`src/domain/programmes/rotation.ts`) keeps the main
lifts and rotates each accessory to another version of the same lift, keeping
last block's accessories out where the gym allows. Choosing a different split
is "Build a new plan". So the answer today: main lifts stay for good,
accessories change each block, and nothing changes within a block.

**To decide with the owner:** whether that is enough variety. Options, in
order of size: rotate more of the accessories, or a wider family, each block;
let a main lift's variant rotate too (incline for flat bench) while the
movement stays; or a per-week rotation for accessories only, which would need
the progression engine to compare across the variant family rather than the
exercise id.

**Decided on 21 October, in part:** a main lift that stalled is offered
another version of itself at a block's end, off until Liam turns it on
(`CLAUDE.md`, "A main lift that stalled is offered another version"). A
climbing accessory can now be kept. Rotating main lifts that have not
stalled, or more accessories, is still open.

## 14 October 2026: smart coaching, saved for later

Liam liked these from the build 6 brainstorm but does not want them yet. Each
is written up, with how it would be built, under "Coach brain" in
`docs/feature-ideas.md`. The step-down when reps fall short (note 3 above) is
**not** here: it shipped in build 8. Readiness on the watch before Start was
built on 21 October 2026, and effort on the wrist became one rating for the
whole workout, saved to Health only (`CLAUDE.md`, "Readiness before Start,
and effort after it"). On 24 October 2026 Liam asked for reps in reserve on
the wrist as well: the watch asks once per lift, after its last set, and the
answer goes to `sets.rir` (`CLAUDE.md`, "Reps in reserve on the wrist").
Spotting a stalled lift was built the same day as readiness (`CLAUDE.md`, "A lift stuck for three sessions says so,
and offers a way out").

- Carry history across close variants of a lift, for suggestions only
  (note 1 above; Liam decides).
- This week's sets per muscle against the goal's target.
- Bring the deload forward when the block is wearing him down.
- An honest "about N min", from the rests actually taken.
- Short on time: trim today's session to 30, 45 or 60 minutes before Start.

## 14 October 2026: left over from the build 7 review

Confirmed by the review, and deliberately left for later because each needs a
bigger change than its effect is worth now:

- **The same lift twice in one session shares one rep range.** The workout
  view takes a lift's range from its first routine row, so an exercise added
  twice by hand (a generated plan never repeats one) is judged by the same
  range in both places, on the phone and the watch alike. The fix pairs the
  k-th workout entry with the k-th routine row in `composeWorkoutRows`
  (`src/db/queries.ts`), with no migration.
- **For 5 seconds after a set on the wrist, the companion is one set behind.**
  The watch holds each set's event for its Undo window but reports the next
  set at once, so the companion works that set's numbers out without the set
  just done. It catches up when the event lands. The fix adds the held set to
  the state report (`held: { setId, weight, reps, at } | null`) and lays it
  over the companion's view.

## 15 October 2026: a test that fails at night

### `test:rewards` fails between 21:00 and 07:00

The suite finishes its last session live, so after 21:00 or before 07:00
local time that session earns Night owl or Early bird, and the XP it expects
changes. The app is fine. Until it is fixed, run it at night as
`TZ=Pacific/Honolulu npm run test:rewards`. The fix gives the suite's browser
a fixed clock or time zone in `e2e/rewards.mjs`. A separate task to fix it
was offered to Liam.

## 21 October 2026: sauna and guided warm-ups (Liam's ideas, not started)

Holiday mode, Liam's idea from the same day, is built (`CLAUDE.md`, "A
holiday pauses the block"). These two wait for Liam's answers and, for the
look, drafts to choose from.

### Sauna as a second feature set

**Asked:** bring Liam's separate sauna app into GymGo. Its code is not on
this Mac, so what it does today is the first question.

**A constraint before any design:** saunas run far hotter than Apple rates
the iPhone or the watch for, so neither goes in. Anything timed runs from
outside the cabin: the phone on a bench with a loud tone, or the watch left
outside.

**A sketch:**
- **Two sides of one app:** Train and Recover. Today could suggest a sauna on
  a rest day or after a session.
- **A sauna log:** rounds, minutes and temperature, and cold plunge or shower
  rounds for contrast. It could save to Apple Health as a recovery workout,
  using Health's "Preparation and Recovery" type.
- **A round timer**, with a clear end-of-round tone and haptic, and a
  hydration nudge afterwards.
- **Recovery in the stats:** sauna sessions on the calendar and in Progress,
  kept apart from training XP, so the streak still rewards lifting.

**For Liam to decide:**
- What the sauna app does today, and where its code lives.
- Whether its history comes across into GymGo. Synced, that would need new
  tables, which is a migration Liam runs by hand.
- Whether sauna sessions earn anything.
- Whether this is the moment for version 2.0.

### Guided warm-ups

**Asked:** guided warm-ups in the style of the Pro tour, on the watch too,
with modes such as Fartlek, continuous or interval, and warm-ups that are
cardio, stretching or a mixture.

**A sketch, as three parts before the first set:**
1. **A pulse raiser**, in the style chosen:
   - continuous: steady and easy on a bike, rower or treadmill, with the
     watch showing the heart-rate zone;
   - intervals: for example 30 s hard and 30 s easy, with a haptic at each
     change;
   - Fartlek: short surges cued at irregular moments.
2. **Mobility:** dynamic moves matched to the day's lifts, such as hips and
   legs before squats or shoulders before pressing. Each is a card with a
   looping demonstration, as in the Pro tour, timed or counted, and swiped
   on the phone or tapped on the watch.
3. **The ramp sets:** `warmupRamp`, already built, so it runs straight into
   the first working set.

It would follow the gym's kit, the session's time budget and the readiness
answer (Rough means a longer warm-up). Following the existing rule that
nothing the lifter did not ask for enters their log, it is offered as "Warm
up first" before Start, never added by itself.

**For Liam to decide:**
- How long, and which styles to start with.
- Whether the warm-up is saved: in the workout, or to Health.
- How the moves are drawn, which is a large design job: drafts first.
