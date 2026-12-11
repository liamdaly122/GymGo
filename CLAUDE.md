# GymGo

A single-user, offline-first PWA workout tracker. One user, one phone, no
accounts in the hot path, no subscription. Installed to the home screen.

Source of truth for requirements: `docs/build-brief.md`.

## Stack

- React 19 + Vite + TypeScript, built as a static single page app
- Dexie (IndexedDB) as the local working store — read and written on every interaction
- Supabase (Postgres, Auth, RLS) as the remote store for backup and sync — *later*
- Tailwind v4 for styling, with the look in component classes (see "Design")
- Big Shoulders Display and Barlow from `@fontsource` (OFL-1.1), bundled and precached
- Recharts for progress charts, in a file of its own loaded with the first chart
  (`LiftChart` in `src/features/progress/charts.tsx`): it was a quarter of what
  every launch read
- vite-plugin-pwa for the service worker and manifest
- Vercel, free tier, static build
- Capacitor 8 as the iPhone app's shell: the same bundle in a WKWebView, with
  `src/platform/` the only code that knows (see "The iPhone app")

Plain Vite rather than Next.js: there is no server rendering to do, the whole app
is one user's local data, and a static build keeps service worker behaviour
predictable.

## The rules that must not be broken

### 1. Local first — the UI never awaits the network

Every read and write in the UI hits Dexie. Nothing in the interface ever waits on
a network call. Supabase is a backup and sync layer, never the thing standing
between the user and logging a set.

**If a code path appears where the UI awaits a Supabase call, that is a bug.**

Sync status is a small indicator only. It never blocks, never shows a spinner
over the log screen, and a failed sync is retried silently next opportunity.

### 2. Finished workouts are immutable

`routines` and `workouts` are separate tables **on purpose**. Editing a routine
must never change a workout already performed.

This is guaranteed structurally, not by convention: starting a workout from a
routine **copies** `routine_exercises` into `workout_exercises`. It never holds a
live reference. See `startWorkoutFromRoutine` in `src/db/mutations.ts`.

The copy has to carry **everything the session needs**, not just the exercise
ids. `rest_seconds` and `tempo` were left off the copy at first, and because
`workout_exercises` had nowhere to put them the rest timer silently fell back to
each exercise's generic default — so a strength primary prescribed 210s and an
accessory prescribed 75s both rested the same, and the plan generator's rest
values were decorative. If a prescription field is added to `routine_exercises`,
it needs a home on `workout_exercises` too, or it does nothing. Rest has since
moved to the lift (see "Rest follows the lift"), so a generated row carries
none. A rest typed into a routine is an override, and it is still copied.

Every chart, PR and progression suggestion reads from the **workout** tables,
never from the routine tables. If this gets collapsed into one table to save
effort, the history becomes worthless.

Two writes reach a finished workout, and only two, both for what the watch
did before a Finish on the phone that reached the phone after it:
- `reviveTidiedSet` puts back a set logged on the wrist. Only a set that
  Finish itself tidied away (its `deleted_at` equals `finished_at`), never
  completed, logged before that Finish. Without it, a set in transit when the
  phone's Finish landed was lost.
- `rateSetFromWatch` writes the reps in reserve answered on the wrist after
  a lift's last set (see "Reps in reserve on the wrist"). Only the `rir` of a
  set done and live, answered before that Finish; never the numbers or the
  tick.

### 3. Child set counting

A child set is any set with a non-null `parent_set_id` — drop set continuations,
rest-pause clusters, myo-rep clusters, cluster-set pieces.

- Child sets **DO** count toward weekly volume.
- Child sets **NEVER** count toward top-set personal records.
- Child sets **NEVER** appear as the previous performance figure.

A drop set at 40kg must not overwrite a 100kg PR, and must not show up as last
session's number. The previous performance line always shows the **best working
set** from the last time that exercise was performed.

These rules live in exactly one place each — `src/domain/volume.ts`,
`src/domain/prs.ts`, `src/domain/previousPerformance.ts` — and are unit tested in
both directions. Do not re-derive them per screen.

Whether something **beats what came before** is decided once too: `marksBroken`
in `prs.ts`, which the finish screen, the session list, the block report, the
rewards and the flash on Done all ask. It compares three marks — the heaviest
top set, the best estimated max, and the most reps at 0kg. The third is for
unloaded bodyweight work: a pull-up with nothing added logs 0kg, which nothing
is heavier than, and Epley has nothing to multiply, so for most of this
project's life going from eight pull-ups to twelve was never a record. Reps
count only where neither side carried any load; anywhere else, more reps at a
weight already raises the estimated max, and counting both would double every
rep record. A lift's first session is a first, never a record.

Child sets are created in exactly one place too: `addChildSet` in
`src/db/mutations.ts`. That is what makes the rules apply rather than merely
exist — for two years of this file's history they governed nothing, because
nothing could create a child set. Nesting a child under a child is refused: the
rules depend on "which set is the top set" having one answer.

Drop weights round **down** through the gym's actual plates. You cannot load
80.4kg, and a drop that rounded upward would not be one. Two edge cases are
deliberate: a coarse cable stack or a light dumbbell steps down one real
increment when 80% rounds back onto the parent, and a bare bar is left alone
because nothing lighter can be loaded.

Rest after a superset is `restsAfterSet` in `src/domain/supersets.ts`, and it
is the same shape of rule: rest runs after a working set unless a **later**
member of the station still has its set to do in the same round. Judged by
round, so a pair whose halves have different set counts still rests after A1's
extra set. Grouping is stored on the rows, not derived from adjacency, so
removing something from between a pair does not silently dissolve it.

### 4. Units and dates

- Weights are stored in **kg as numbers**. Never strings, never lbs in the store.
  Display conversion happens at the edge only.
- Dates are stored as **ISO 8601 strings in UTC** (`new Date().toISOString()`).
  Use the helpers in `src/lib/dates.ts`; do not hand-roll date formatting.
- Body metric `date` fields are ISO date-only strings (`YYYY-MM-DD`).

### 5. Sync rules

- Record IDs are UUIDs generated on the client with `crypto.randomUUID`, so a
  record is valid before the server has ever seen it. See `src/lib/ids.ts`.
- Every table carries `user_id`, `created_at`, `updated_at`, `deleted_at`.
- **Deletes are soft.** Set `deleted_at`; never remove the row, or the delete will
  not propagate. Every query must filter `deleted_at == null`.
- Every mutation is also appended to a local `outbox` table with a sequence number.
  The outbox records WHAT changed, not how: push reads the current row out of
  Dexie and upserts the whole thing. Replaying the queued patch would blank every
  column it did not mention, since patches are partial.
- **Every row a mutation changes is queued, including what it changes as a side
  effect.** `finishWorkout` used to tidy away untouched sets and empty exercises
  without queueing them. Because a backup round runs mid-session, the cloud kept
  them live, and a restore brought empty sets back into finished workouts.
  `removeSet` and `removeExerciseFromWorkout` had the same gap for the rows they
  take with them. An import queues every row it restores. The mutation tests
  check that every changed row is queued, across a backup round mid-session.
- Conflict resolution is last-write-wins on `updated_at`, **on the server as
  well as the phone**: the `keep_newest_row` trigger skips any upload older than
  the stored row, so an upload can only move a row forward in time. A first
  backup, an old export restored, or a phone that was offline for a week can
  never roll the cloud back. Because finished sets are immutable, genuine
  conflicts can only occur on routines and settings.
- **First-run rows are factory defaults.** The seeded library, the starter gym
  and default settings are stamped `FACTORY_DEFAULT` (the epoch, in
  `src/db/schema.ts`), so they lose every conflict. Stamped with the moment of
  install, a new phone signing in would have overwritten the user's settings and
  exercise notes, on the phone and then in the cloud.
- `last_synced_at` lives in settings and is the only cursor the pull needs.
  Writing it is bookkeeping and leaves `updated_at` alone. The pull orders by
  `id` within a timestamp, because hundreds of rows share one and Postgres may
  order ties differently from page to page. It converts timestamps back to
  `toISOString()`, because Postgres writes them as `+00:00`.
- `user_id` is null on local rows until sign-in; it is backfilled once at
  sign-in.

## Sync lives behind a wall

`src/sync/` is the only place that talks to Supabase, and `scripts/boundaries.test.ts`
fails the build if that slips:

- nothing under `src/features/` may construct a Supabase client
- `src/features/workout/` may not import `@/sync` at all — the logging path must
  never know the network exists
- `src/db/` may not import `@/sync` either
- only `SyncSection.tsx` reaches sync, for signing in and reading status

Signing in is the one deliberate, user-initiated wait in the app. Everything else
observes a status store and carries on.

**Sign-in is by email and password, typed into the app** (`signInWithPassword`
in `src/sync/auth.ts`). The one account is made once in the Supabase dashboard
(Authentication → Users → Add user, with Auto Confirm User), so signing in
sends no email, and no template, SMTP or URL setting can break it. This departs
from the brief's magic link on purpose, after two emailed sign-ins failed:

- On an iPhone a link in Mail opens Safari, which keeps its storage apart from
  the home-screen app. The link signed Safari in and left the app signed out.
- A six-digit code typed into the app gets round that, but the code has to be
  in the email, and Supabase's built-in email will not let its templates be
  edited. Only a custom SMTP server unlocks them, which is another service,
  and the owner's Outlook one refused to send.

Do not bring an emailed sign-in back without answering both. The sign-in is a
real form, so Return submits and the phone offers to keep the password.

**A refused sign-in says what to do, not what failed.** `explainSignInError` in
`src/sync/signInErrors.ts` turns Supabase's codes and statuses into the step or
the setting, and where it is in the dashboard. Supabase answers a wrong
password and an account nobody made with the same "Invalid login credentials",
and on a first sign-in the second is likelier, so the answer says how to make
one. Nothing it says may suggest deleting the account: every backed-up row
references `auth.users` `on delete cascade`, so that would delete the backup.
The guide sets a forgotten password from the SQL Editor instead. Supabase's raw
wording is passed through only for codes the function does not recognise.

**The outbox alone does not make a backup.** `syncNow` in `src/sync/engine.ts`
runs one round in this order:

1. A phone that has never finished a round **restores first** (a pull with no
   cursor). This comes before any upload, so a fresh install's placeholders
   never reach the cloud. The untouched starter gym it made is then dropped
   (`dropPlaceholderGyms`).
2. It pushes the outbox.
3. The first time an account backs up from a phone, it **uploads every row**
   (`uploadEverything`). Months of training, or an imported export, can predate
   signing in, and none of it was ever queued. After that, **once a day**, it
   uploads every row changed since the last pass, queued or not: the safety net
   under the outbox.
4. It pulls whatever changed elsewhere.

Uploads go in batches of 500. When those passes ran is device-local, so it
lives in `localStorage` (`src/sync/ledger.ts`), not in the synced settings row.
Losing it costs one extra full upload, which the server's trigger makes
harmless.

The Docker daemon is unavailable in the build environment, so a full local
Supabase cannot run. Instead `src/sync/testing/` stands in for Supabase Auth and
REST on real Postgres (PGlite, a dev dependency) with the migrations applied.
`src/sync/server.test.ts` checks the SQL itself: row level security between
accounts, the trigger, and that every row the app writes is accepted field for
field. `sync.test.ts` runs whole rounds against it, including wipe-and-restore.
`npm run test:backup` serves it over HTTP (`scripts/fake-supabase.ts`) and drives
the real supabase-js client in a browser, through a backup and then a restore
onto a brand-new phone. A live project's own account and keys can only be
checked by signing in on the phone.

## The iPhone app: the web build inside a native shell

The iPhone app is this web app, unchanged, inside Capacitor. It runs the same
React code and the same Dexie database, so it is identical because it is the
same code. The plan, the phases and the decisions are in
`docs/native-roadmap.md`; the step-by-step for the Mac and the devices is
`docs/ios-guide.md`. **Where the work stands, the builds sent to TestFlight
and what is next: the roadmap's first section, "Where things stand".** Keep
it current when a build ships or a phase moves.

**Shipping a build** (Liam archives and uploads from `dev`; Claude prepares
it; `main` moves only when Liam says so):
- The project has four targets, by Xcode's names: **App**
  (`com.liamdaly.gymgo`), **GymGo Watch App**
  (`com.liamdaly.gymgo.watchkitapp`), **GymGo ComplicationsExtension**
  (folder `ios/App/GymGo Complications`,
  `com.liamdaly.gymgo.watchkitapp.GymGo-Complications`, inside the watch
  app) and **GymGo Live ActivityExtension** (folder `ios/App/GymGo Live
  Activity`, `com.liamdaly.gymgo.GymGo-Live-Activity`, inside App).
  HealthKit is on App and the watch app; the App Group
  `group.com.liamdaly.gymgo` is on the watch app and the complications only.
  Each target has a Debug and a Release configuration. Raise
  `CURRENT_PROJECT_VERSION` in **all eight** together: an embedded app or
  extension must match its app's build number. Every target stays at iOS /
  watchOS **26.0**; Xcode gives a new target 27.0, too new for the devices.
- Before handing over, in order: `npm run typecheck`; `npm test`; `npm run
  fixtures:watch`, after which `git status` must show no change; every
  browser suite (see "Testing"); `cd ios/GymGoKit && swift test`; then `npm
  run ios` and, from the repo root, `xcodebuild -project
  ios/App/App.xcodeproj -scheme App -destination 'generic/platform=iOS
  Simulator' CODE_SIGNING_ALLOWED=NO build`, which builds the watch app and
  both extensions too, and the same with `-configuration Release
  -destination 'generic/platform=iOS'` as the device check. The watch's
  screens alone: `cd ios/GymGoKit && xcodebuild -scheme GymGoWatchUI
  -destination 'generic/platform=watchOS Simulator' build`.
- Run `npm run ios` immediately before Liam archives, and before any Xcode
  build: `ios/App/App/public` is gitignored, so Xcode bundles whatever was
  last synced (build 1 shipped a stale bundle with no Supabase keys). Liam's
  clicks are the guide's 7.3: scheme App, Any iOS Device, Product > Archive,
  Distribute App > TestFlight Internal Only.
- App Store Connect has refused two uploads: `audio` under the watch's
  `WKBackgroundModes` (it belongs under `UIBackgroundModes`; build 5) and the
  word "Apple" in an App Intent's description (build 7). After a refusal, fix
  it and raise the build number again before the retry.
- After an upload, record the build in the roadmap's table and give Liam the
  device test list for it (the guide's Part 9).

- **Two builds from one source.** `npm run build:ios` is `vite build --mode
  ios`, which leaves out the PWA plugin: WKWebView does not run a service
  worker inside an app, and the app needs none, because every file ships in
  the bundle. `npm run ios` builds that and syncs it into `ios/App`. The web
  build is untouched.
- **`ios/` is committed**, with the generated parts left out by its own
  `.gitignore`. Never delete it to add it again, and never convert
  `App.xcodeproj` to Xcode 27.2's JSON project format: `cap sync` then stops
  updating the Swift packages without saying so. Build and install with
  `xcodebuild` or Xcode's Run button, not `npx cap run ios`, which cannot
  find Xcode 27's simulators. The package tools version is pinned to 6.2 in
  `capacitor.config.ts`, because `cap sync` writes the deployment target as
  `.iOS(.v26)` and that constant does not exist before it.
- **What the project sets:** iPhone only, portrait only, minimum iOS 26.0,
  bundle ID `com.liamdaly.gymgo`, the interface always dark (so the keyboard
  and the share sheet match), a launch screen that is the ground colour and
  nothing else, a status bar with light text (the `SystemBars` style in the
  config; its types say Android-only, the iOS plugin reads it), and a privacy
  manifest naming the required-reason APIs the plugins use. The icon is the
  same art as the home-screen icon, rendered by `npm run icons:build` at 1024
  with its alpha channel removed, which App Store Connect insists on. The
  audio session mixes with other audio, so the rest beep plays over music.

**`src/platform/` is the only place that knows it is inside an app.** Every
capability that differs between the browser and the shell gets one module
there with a web fallback, so the website and the browser suites see exactly
what they always did. Nothing outside `src/platform/` may import
`@capacitor/*`, and `src/domain/` may not import `src/platform/` at all;
`scripts/boundaries.test.ts` holds both lines.

- The screen stays on through the native idle timer (`keepAwake.ts`) rather
  than the web wake lock, and needs no re-acquiring on resume.
- Each "on" in a vibration pattern becomes a haptic (`haptics.ts`). Safari
  has no vibration API, so the Vibrate toggle never did anything on an iPhone
  before; the hint in Settings says what it does now.
- An export is written to the app's cache and offered through the share sheet
  (`files.ts`), because an anchor download does nothing in a web view.
  Closing the sheet is "cancelled", not an error, and gets no message.
- Training-day reminders are local notifications (`notifications.ts`, through
  `@capacitor/local-notifications`); see "Training-day reminders".
- `@capacitor/keyboard` is deliberately left out: it hides the bar above the
  keyboard by default, and that bar holds the Done key the number pads need.

**The data is kept safe three ways,** because iOS can reclaim a web view's
IndexedDB and localStorage when the phone runs short of space, and that is
the one place the app is weaker by default:

1. The Supabase backup, unchanged: a wiped app restores on the next sign-in.
2. **A snapshot on the phone itself** (`snapshots.ts`): the same JSON as
   "Export everything", written into the app's Documents folder after every
   Finish and once a day, the newest seven kept. One written within a
   minute of the last replaces it (`snapshotsReplacedBy`), so a Finish and
   the late sets from the watch after it leave one copy rather than pushing
   older restore points out. iOS does not reclaim those
   files, they go into the phone's iCloud backup, and they show in Files
   under On My iPhone → GymGo. Nothing is written while there is nothing of
   the lifter's own to keep (`hasUserData`), or a fresh install would offer
   its own empty copy back.
3. **Restore on an empty launch** (`useAppInit`): a launch that finds nothing
   of the lifter's own and a snapshot on the phone offers it back before the
   app opens. "Start fresh" declines that snapshot and no other.
   `importFromJson` does the restoring and queues every row for backup.
   **Wipe and reseed deletes the snapshots too**, so a deliberate wipe is
   never offered back.

The small localStorage keys that matter are **mirrored into UserDefaults**
(`durable.ts`): the once-per-phone flags, the plan builder's choices, the
reminder choices and the backup ledger, copied back at launch before anything
reads them. The once
flags matter most: with localStorage cleared and the database intact,
`clearGeneratedRests` would run a second time and could clear a rest typed by
hand. The Supabase session lives in UserDefaults inside the app, so a
reclaimed web view does not sign the backup out. The running rest
(`gymgo.rest`) stays where it is: it is throwaway by design.

**A locked phone can take the database away mid-session.** WebKit keeps
IndexedDB in a helper process, and iOS may end it while the app is
suspended. On unlock Dexie reconnects by itself, but its live queries do not
come through: a read in flight never answers, which left the workout screen
on "Loading…" over black, and the reads that had answered stop following
writes, so Done saved the set and nothing on screen moved. The owner had to
close the app to get back in. Now:
- `onConnectionLost` (`src/db/connection.ts`) hears the browser end the
  connection: IndexedDB's `close` event, which an app closing its own never
  fires, so a wipe, an import or a version change cannot set it off.
- `reloadToRecover` (`src/lib/recover.ts`) then reloads the page, which is
  WebKit's own advice and loses nothing: the sets are in the database, the
  screen is in the hash, and a running rest comes back from localStorage.
- Never twice within ten seconds, or failing storage would reload on a loop.
  `Recovery` (`src/components/Recovery.tsx`) shows a Reload button instead,
  and catches any error a screen throws, because the app has no address bar
  to reload from and a thrown error used to leave a dead black page.
- `test:resume` ends the storage process of Playwright's WebKit, the
  iPhone's engine, mid-session, and expects the app back working by itself.
- A killed page process is Capacitor's to handle, and it reloads the web
  view (`webViewWebContentProcessDidTerminate`).

## The Apple Watch runs the session; the phone is the companion

The watch app is native SwiftUI. Its logic and screens live in a Swift
package, `ios/GymGoKit` (`GymGoKit`: the contract types, the session model,
the whole watch state as a pure value type, the cue table, the glance and
`TodayCard`, the Pause rules, `HealthWorkout`, `FreshIds`, readiness and
last night's figures (`Readiness.swift`), the effort rating (`Effort.swift`),
and the Live Activity's `LiveSession` and `GymGoSessionAttributes`; `GymGoWatchUI`: the
screens, the HealthKit controller, haptics and the WatchConnectivity link).
The watch target (`ios/App/GymGo Watch App`) is a thin shell around
`GymGoWatchUI`; App and both extensions link `GymGoKit` itself.
`cd ios/GymGoKit && swift test` runs its tests on the Mac. `npm run
fonts:watch` rebuilds the watch's TrueType fonts from `@fontsource` into
`GymGoWatchUI/Fonts`; re-run it after a font update.

**The contract is `docs/watch-protocol.md`**, with the shapes in
`src/domain/watchProtocol.ts` and, field for field, `GymGoKit/Protocol.swift`.
Read it before changing anything on either side of the link. In short:
- the phone sends one context (the live workout, the watch's home pages with a
  ready session to start on the wrist, workouts closed on the phone, its claim
  on logging, its settings) as the application context, whole, every time;
- the watch sends events (start, set, a lift's reps in reserve, skip, finish
  carrying its unconfirmed sets and answers, discard), applied once each by
  ID and acknowledged only when applied or skipped for good, and state
  reports (newest `seq` wins);
- iOS freezes the phone's JavaScript while it is locked, so native code
  (`ios/App/App/WatchLink.swift`) files the watch's events in an inbox and the
  web app drains it (`src/platform/watch.ts`) on launch, on resume, when
  something lands, and always before Finish.

**The watch walks a list the phone worked out** (`buildWatchSnapshot` in
`src/domain/watch.ts`) and keeps exactly six rules of its own, each a port
of one TypeScript function with a fixture file:
- carry forward, with its step-down (`carryForward`, `carry.json`);
- the back-off target (`schemeTarget`, `scheme.json`), which never replaces
  a number typed on the phone where the list marks the set `typed`;
- the record check (`setBreaksRecord`, `records.json`);
- where the session goes after a station tapped or skipped on the wrist
  (`nextStation`, `stations.json`);
- how Up next words the set that follows once the wrist has left the list's
  order (`upNextFor`, `upnext.json`);
- when to ask how many reps were left (`asksForRir`, `rir.json`).

`npm run fixtures:watch` writes them, Vitest fails if they fall behind, and
the Swift tests run the ports over the same cases and decode the snapshot,
context, event and state fixtures. Another rule on the watch needs a fixture
too, or it does not go in. The plan's verb and reason, last time (its day
and best working set), the bottom of the range and AMRAP all come in the
list, so the watch never re-derives the engine's choices or the
previous-performance rule.

**A session started on the watch is replayed exactly.** The phone lays out
the next session without writing it (`planRoutineStart` →
`layoutFromRoutine` in `src/domain/startLayout.ts`) with real random UUIDs;
the watch echoes the layout back in its start event, and `replayWatchStart`
writes those rows, filed under the block slot only if it is still the one
`planSlot` gives. `startWorkoutFromRoutine` is the same plan-then-persist
path, so a tap and a wrist start produce the same rows. After a Discard on
the wrist the watch may start the same offer again under workout, exercise
and set IDs it mints itself (`FreshIds.swift`), so a row ID added to the
layout has to be added to its `LayoutIds` too.

**Who logs sets is one rule:** `loggingSurface` in `src/domain/companion.ts`.
While the watch logs, the workout screen is the companion
(`CompanionView`): the watch's station with its photo, notes, target and
details, readiness, what is next and the whole session, and no set in hand,
Done bar, steppers, rest takeover or phone cue. "Log on this phone" takes it
back. With no watch reporting, the screen is exactly the phone's own. Screens
read the watch only through `useCompanionMode`; `scripts/boundaries.test.ts`
keeps `@/platform/watchState` and the plugin out of `src/features`.

**While the watch logs, the companion follows it:** the report's `skipped`
sets are left out of what is open (`openStations`), so its Up next is the
watch's, and a paused watch shows "Paused" and stays the logging surface for
an hour rather than five minutes (`staleAfter`). A Finish the watch made
while the phone was locked or closed is recorded by the drain
(`src/lib/celebrate.ts`), and Today offers its "Done." poster once
(`celebrationFor` in `src/domain/celebrate.ts`, a banner above the level
strip); a summary shown with `fresh` marks it seen. Seeded, imported and
restored history never raise it, because only the drain writes the list.

**Around the session:** the Ultra's Action button starts today's session and,
once Health records, logs the set in hand, skips a rest or resumes (App
Intents in the watch target, never in GymGoKit); Action and side pause and
resume. Every set logged on the wrist has a 5-second Undo. The watch face's
complications read `glance.json`, which the watch app writes to the App Group
`group.com.liamdaly.gymgo`; the Today card is worded by one rule,
`TodayCard(inputs, now:)`, for the app and the face. The iPhone's Lock Screen
and Dynamic Island show the watch's session as a Live Activity, driven
natively from the reports (`LiveSessionActivities.swift`, added to the App
target in `project.pbxproj` by hand), started at the phone's Start, on
opening GymGo, or from the background through HealthKit workout mirroring.

**The watch records the workout to Apple Health** (an `HKWorkoutSession`,
traditionalStrengthTraining, tagged `gymgo.workout.<id>`), which also keeps
the app running wrist-down so the rest cues play. The phone never saves a
copy of a workout the watch recorded. The phone's Start wakes the watch app
through `HKHealthStore.startWatchApp`.

**Readiness before Start, and effort after it** (two of Liam's picks, built
21 October 2026, both on the wrist):
- **Rough, OK and Good sit above Start** on the watch's Today page, the
  phone's own words; nothing picked means as planned. Only Rough moves a
  number, by the phone's rule. The ready session carries how it starts on a
  rough day: the same rows built again at readiness `low`, laid over the
  snapshot wherever a set's numbers, its Up next or a lift's plan differ
  (`withRoughDay` in `src/domain/watch.ts`: `rough` on a set, `roughPlan` on a
  lift). The watch picks between the two (`WatchSnapshot.forReadiness`, a
  port of `snapshotForReadiness` held to it by `fixtures/watch/readiness.json`),
  so it keeps no rule for readiness. The Crown's ladder stays the plain
  day's, which holds every rung of a rough day's.
- The start event carries `readiness`, and `replayWatchStart` writes it as
  the phone's own question would, so the phone then shows exactly the rough
  day the watch started on. Anything but the three values is no answer.
- A pick is for its offer and its day (`ReadinessPick`): a session not
  trained rolls forward under the same key, and yesterday's Rough says
  nothing about today. The Action button's start uses the pick.
- **Last night's sleep, HRV and resting heart rate sit under the answers**,
  each over its 30-day usual (`ReadinessEvidence.from` in GymGoKit): the
  latest night of three hours' sleep or more that ended in the last 24 hours
  (neither a nap nor yesterday's lie-in), the HRV readings taken during it,
  and Health's latest resting heart rate. They are
  shown and never acted on. The watch never picks for the lifter: a session
  called rough is left out of the failure count, so a pick made for them
  could hold a deload off. They are kept in the watch's state so Today opens
  with them, shown only on the day they were read, and a read that finds
  nothing keeps that day's. Read at most every 10 minutes once there are
  figures to show; one asked for while a read is on its way runs after it,
  behind the app's Health question. Below a 45 mm screen the usuals give
  way, and on a 40 mm the figures, so Start stays whole.
- **Easy, Solid and Max on the Done page rate the whole session**, saved to
  Apple Health as the workout's effort score: 3, 6 and 9 (Fitness labels 1–3
  Easy, 4–6 Moderate, 7–8 Hard, 9–10 All Out, and adds it to Training Load).
  Health only, by Liam's choice: no column, no backup, nothing to the phone,
  and never `sets.rir`, which `loggedRir` reads set by set. Reps in reserve
  per lift is a separate answer, asked on the rest, which does go to the
  phone (next section). An effort score
  cannot be saved on its own: relating it to the saved workout
  (`relateWorkoutEffortSample`, activity nil) is what saves it, and that needs
  the type shared and read. Each write then unrelates and deletes every other
  effort score GymGo wrote for that workout (found by the workout's span and
  GymGo's source), so one stays, even after a write that timed out and
  landed anyway. A rating lives in the watch's state apart from the summary
  (`EffortRating`) and is written until Health has the latest pick: a pick
  changed while a write is on its way is written next, and neither Done nor
  a new session loses one. One Health will not take is tried again whenever
  the app comes to the front, for a week, and the Done page says why
  (Health turned off for it, or not yet).
- Health asks again on the first foreground after an update that adds a
  type (`statusForAuthorizationRequest`). watchOS 27 also asks how much
  history to share: 30 days is enough for the usuals.

**Reps in reserve on the wrist** (Liam's ask, 24 October 2026; decisions
29 to 31; device test list in guide 9.14):
- **After a lift's last set, the rest asks "Reps left · <lift>"** with chips
  0 to 4 (4 meaning 4 or more). A tap picks (blue), the same again clears it,
  and leaving it records nothing. Beginner and Pro alike: the watch does not
  know the mode, and the question is on the rest, not the set screen.
- **When is rule 6, `asksForRir`** (`src/domain/rir.ts`, `rir.json`): nothing
  of the lift left to do, the set a top-level working set that is not AMRAP,
  and two such sets of the lift or more today, so the engine will read the
  answer. So never after an AMRAP, a drop, a back-off or a pyramid's lone top
  set, and never after "Done with this lift". An exercise done twice in one
  session is asked about once, after its very last set, though the engine
  reads each entry on its own, so that answer may go unread (rare; accepted).
- **The question waits for the lifter to move on** (`RirAsk`, saved in
  `watch-state.json`): the rest ends or is skipped, a set at another station
  is logged, Finish, or the phone finishing or claiming the session. Then an
  answer becomes one `rateSet` event, and no answer, nothing. A superset's
  halves are asked in turn on the rest that ends the round; a tap answers the
  question it was drawn for, which stays on screen for 1.2 s so a second tap
  clears it rather than answering the partner. Undo of the set withdraws its
  question and any answer; Undo of a set at another station asks the
  questions it closed unanswered again. A rating never leaves while its set
  is held for Undo, goes straight after it, and a Finish carries it.
- **Room on the rest.** Below 240 points tall (41 mm and smaller) the
  question takes Up next's detail and note lines, leaving the next lift's
  name; on 45 mm and larger they stay, as they matter most on this rest. The
  clock shrinks a step, to 36 on a 40 mm. Checked with a record line in the
  40, 41, 45 and 49 mm simulators.
- **The phone files it** (`rateSetFromWatch`, one transaction, queued). A
  later answer replaces an earlier one, including an RIR typed on the
  phone's set sheet during the same rest: both are the lifter's (accepted).
  It waits for its set's log an hour at most (`RATING_WAITS_FOR_LOG_MS`),
  never lands on a set done again after it was given (unticked on the phone
  and redone), and reaches a workout finished on the phone only as rule 2's
  second narrow exception. What the engine makes of it is under "What the
  suggestion engine may read".

`npm run test:companion` drives the companion screen through a
development-only seam, `window.__gymgoWatch`. The Swift tests compile
GymGoWatchUI too, with HealthKit and WatchKit left out, so the store's
wiring (which cues and notifications a change starts or stops, the build-4
upgrade) is tested on the Mac. HealthKit, haptics wrist-down, notification
delivery, the phone waking the watch and the real WatchConnectivity round
trip only work on real devices.

## Writes go through one place

`src/db/mutations.ts` is the only module that writes to Dexie. It stamps
`updated_at`, handles soft deletes, and will append to the outbox when sync
lands. Components call these functions; they never touch `db.table.put` directly.

## Exercise seed data

`data/exercises.raw.json` is vendored from
[free-exercise-db](https://github.com/yuhonas/free-exercise-db) — **Unlicense
(public domain)**. It is transformed at build time by `scripts/build-seed.ts`
into `src/db/seed.data.json`. The app never fetches it at runtime.

`movement_pattern` does not exist in the source dataset. It is derived by rules
plus a hand-written override table, and it **must be populated for every
exercise** — it is what makes both the generator and swap suggestions work.
`npm run seed:check` fails the build if any seeded exercise lacks a valid pattern.

## Every exercise is drawn being performed

Liam asked for custom animations for the exercise library (11 December 2026).
Each of the 675 exercises has a jointed figure that performs it, in chalk
with the working muscle in blue and the kit in grey. Before this the library
showed a photo for about half its lifts and initials on an off-palette tint
for the rest, and a lift's own screen linked out to a photo on GitHub, the
one thing on it that needed the network.

**It is drawn, not stored and not fetched.** `src/domain/animations` is pure,
like the rest of `src/domain`, and nothing about it is in the database:
- `rig.ts`: the figure. A pose is a direction per body part, and the joints
  are worked out from those, so a bone can never stretch. Two views, side
  (facing right) and front (the left limb mirrored). A limb swinging toward
  the viewer is drawn by scaling the bone, past zero where it points the
  other way: a bench press from the side is the upper arm going from -0.55
  to 1.
- `draw.ts`: a pose and its kit as shapes on a 120 grid. **The art names no
  colour**, as the badges do not: every shape carries a `fig-…` class,
  coloured in `index.css`. The shape list for one movement is the same
  length and order at every moment, which is what lets the screen move what
  is there instead of redrawing it.
- `pose.ts`: a movement is a few key poses and a pace. A key says where the
  pelvis is, how the spine leans, and where each hand and foot goes: a point
  to reach, or the limb's directions outright.
- `moves.ts`: 59 movements, written for the body and not for an exercise. A
  squat is one movement whether the load is a bar on the back, a kettlebell
  at the chest or nothing; the load and the version (a bench's angle, a
  bar's place) are passed in.
- `resolve.ts`: which movement, load and version an exercise gets.

**A hand or foot sent to a point stays on it between two keys.** Blending
the joint angles alone let a planted foot sink four units through the floor
half-way down a squat, and a hand drift off a pull-up bar. So where both
keys send a limb to a point, each frame sends it to the point part-way
between and works the elbow or knee out again (`between` in `pose.ts`).
Every direction is also written as the number nearest the key before it, so
a blend takes the short way round: a spine at 180 and one at -165 are 15
degrees apart, not 345.

**The name decides, most specific rule first** (`RULES` in `resolve.ts`),
because the name says the most: "Incline Dumbbell Press" is a bench press,
on an incline, with dumbbells. The same pattern as `liftFamily` and the
movement-pattern overrides. Only a name no rule knows falls back on the
movement pattern and the muscle, which is what a custom exercise gets.
**No seeded exercise may reach that fallback:** `animations.test.ts` fails
if one does, so a library update has to be given rules. A broad rule placed
too early is the usual mistake: `/neck/` once claimed "Wide-Grip Pulldown
Behind The Neck", and `/drag/` claimed the Drag Curl. The same test holds
every animation on the grid, above the floor, to a fixed shape list, to a
loop that closes, and to classes only.

**On screen it is `ExerciseFigure`** (`src/components`), and three things
keep a list of 675 of them cheap:
- a figure is only in the page while it is near the screen (one shared
  `IntersectionObserver`), and the library's rows use `content-visibility`;
- every moving figure shares one clock: one animation frame callback however
  many are in view, stopped while the app is hidden;
- a frame writes only the numbers that changed, straight to the SVG, with no
  React render.
Each figure is framed by the square its movement happens in (`frameFor`), so
a standing figure fills its tile instead of a third of it.

**Where it shows:**
- the library (Progress → Lifts → All exercises): every row, moving;
- a lift's own screen: `How it moves` first, with what it works and, folded
  under "How to do it", the dataset's own steps;
- the workout's `More for …` sheet: the same, small, for the moment in the
  gym when the name alone is not enough;
- anywhere an exercise has no bundled photo (`ExerciseImage`): the figure,
  still, in place of the old initials tile.

**Anything that moves can be stopped.** The large figure is a button,
`Pause the demonstration`, with `aria-pressed`. With reduced motion asked
for, nothing moves anywhere and there is no button, because there is nothing
to pause. The figures are `aria-hidden`: the words beside them say what the
lift is.

**The steps are a file of their own.** `scripts/build-seed.ts` writes
`src/db/instructions.data.json` from the same vendored dataset, keyed by
slug. It is not in the database, not synced, and loaded only when a lift's
screen opens: half a megabyte of prose has no place in what every launch
reads. It ships in the bundle and the precache, so opening it is a read
from the phone. A custom exercise has no steps.

**The library is reachable before a first workout.** "All exercises" used to
sit only inside the lifts list, which a new install does not have, so the
only way in was a button in Settings. `test:demo` drives all of this.

## Design: "Bold"

Chosen by the owner from three tappable drafts, and ported from the approved
draft rather than re-imagined: near-black ground, chalk-white type,
poster-sized condensed numbers and one blue highlight.

- **Two colours, two jobs.** Chalk (`accent`) is the action — the one button you
  press next. Blue (`hot`) is the highlight — where you are, what moved, what
  improved. Blue on a button, or chalk on a state, blurs the only signal the
  palette carries. The competition plate colours (`p25`…`p1`) exist for the
  plate diagram and nothing else.
- **Type.** Big Shoulders Display for headlines, numbers and buttons, upper-cased
  by CSS; Barlow for everything you read. Both are bundled from `@fontsource`
  (latin subset, imported in `src/main.tsx`) and precached, never fetched, and
  `test:offline` checks they load with the network cut. Upper-casing is CSS
  only, so the DOM — and every accessible name — keeps its real case.
- **The look lives in `src/index.css`**, as component classes ported from the
  draft; `src/components/ui.tsx` only decides which apply. Screens are built
  from those parts — `Screen`, `ScreenHeader`, `BackLink`, `SectionLabel`,
  `Button`, `Sheet`, `Segmented`, `Toggle`, `Stat` — rather than re-deriving the
  look. The focus ring sits in the base layer so a component can draw its own:
  unlayered, it beat every component that tried.
- **The icon** is a chalk "GO" in the display face over a blue bar. The source
  art in `assets/` has the glyphs outlined to paths, because sharp's SVG
  renderer cannot load the bundled web font and would quietly substitute a
  system face. `npm run icons:build` rasterises it into `public/icons/`. iOS
  gets its own full-bleed variant (`icon-apple.svg`): it rounds the corners
  itself and fills transparent ones with black. The maskable variant keeps the
  art inside the 40% safe-zone circle.

## Where things live

Three tabs: **Today** (`/`), **Plan** (`/plan`) and **Progress** (`/progress`,
with `/progress/lifts`, `/progress/body` and `/progress/awards`). Settings is
the gear on Today. Programme and Plans were two tabs for one idea, History and
Progress two for another; the owner tested the merge in the drafts and chose
it. A tab stays lit on the screens beneath it (`Layout.tsx`), so a session
opened from Progress still reads as Progress.

The plan builder hangs off Plan at `/plan/new`. The old routes — `/routines`,
`/history` and `/plans/…` — redirect in `App.tsx`, query string and all, so an
installed home-screen app, a bookmark or a back-stack entry still lands.

Today is a poster: the next session as the headline, its work as sets × reps,
and one Start button. Under it the calendar opens on this week and pages through
the rest of the block, by swipe or by the arrows, as far as `weekRange` says
sessions go. Each training day carries a short session name. Every training day
goes somewhere: a done day opens what was logged, and a planned one opens a
sheet with that session as it will be that week, with a swap on every exercise.
Only the session up next starts from the sheet, so nothing is trained out of
turn from the calendar. A rest day is not a button. A swipe that starts on a day
must not also open it, which is what the strip's `onClickCapture` is for.

## The block lifecycle

A plan runs for five weeks and then it has to end. `plan.completed_at` sat in
the schema unwritten for most of this project's life, so a finished block stayed
on the home screen forever, and there was no way to start another.

**Nothing is ever missed: a session not trained rolls forward.** `buildSchedule`
in `src/domain/schedule.ts` puts a trained session on the day it was actually
trained, and walks the sessions still to do in plan order, putting each on the
latest of its planned day, today (tomorrow if this plan was already trained
today), and the day after the previous session still to do. So a missed Monday
becomes today and keeps coming back until it is done; later sessions stay on
their own days unless the rolled one lands on them, when they are bumped a day
in order; and once caught up the plan is back on its usual days. That is the
behaviour the owner chose over shifting the whole plan back. Nothing is stored —
the dates are derived from the plan, the workouts and the date — which is also
why sessions missed before the rule existed came back under it. `movedFrom`
says where a rolled session was meant to be, and the screens say so.

**"Today" has to be live.** A live query only re-runs when the database
changes, so a phone left open overnight would still show yesterday's plan.
`useToday` (`src/hooks/useToday.ts`) ticks at local midnight and when the app
returns to the foreground, and every schedule query takes it as a dependency.

**A holiday pauses the block** (Liam's idea; `src/domain/holidays.ts`, set on
Plan with its first and last day away). Before it, going away rolled the
missed sessions onto consecutive days on the way back, the reminders named
them every day, and a fortnight away broke the streak.
- **The dates.** Each session is planned on the next of the block's training
  days that is not a day away. So the sessions a holiday would have held
  start on the training days after it, in the usual rhythm, and the block
  ends that much later. Nothing rolls onto a day away; it waits for the
  first day back. Days before the block began are never skipped.
- **An input, like the date.** Every schedule query takes the holidays as a
  dependency (`useHolidays`), and `planScheduleFor` reads `storedHolidays()`.
  Nothing about the block is stored. Past holidays are kept, because the
  dates after them were shifted by them.
- **Kept on this phone only** (`src/lib/holidays.ts`, mirrored into
  UserDefaults as `gymgo.holidays`), the owner's choice over a synced column,
  which would be a migration run by hand. A restore onto a new phone forgets
  it, and the plan carries on from where it was, by the rolling rule.
- **The screens.** Today says "On holiday" with the day back, offers nothing
  to start, and keeps "End holiday early", which ends it yesterday. The
  calendar marks the days away. A session trained while away counts as
  normal, the owner's choice; a plan session started anyway sits on the day
  it was trained.
- **Everything built on the calendar follows.** The reminders book nothing on
  a day away. A day away asks nothing of the streak's week, so a week away
  is `away` and neither counts nor breaks it. The watch is told
  (`home.away`) and says so on its own clock, with no Start and no Action
  button start. `test:holiday` drives it through the screens.

`isBlockComplete` is the rule: nothing is today and nothing is upcoming — which,
since nothing can be missed, means every session is done. A skipped week holds
the block open by design; **End this block early** is the deliberate way out.
An empty schedule is deliberately not complete, or a plan with no training days
would declare itself finished the moment it was made.

A workout started from a plan routine fills `slotForRoutine`: the earliest
session still to do for that routine, wherever it has rolled to. Reading the
week off "where the block is up to" could name a week whose session for that
routine was already trained, and overwrite it.

**A session belongs to the block that is running.** `runningPlan` in
`src/domain/schedule.ts` is the rule: the newest plan not yet finished, and,
given a routine, the newest that holds it. Not `generated_from_plan_id`, which
names the block that first wrote the routine. Reading that filed every block-two
session under block one, so the new block never saw them. Its first session
rolled forward forever and it could never finish. A routine whose block has
ended belongs to no block.

`startNextBlock` closes the old plan and opens a new one **on the same
routines**. Achieved weights carry forward for free, because the progression
engine reads an exercise's history across every session ever logged rather than
per plan. Regenerating the routines would hand back new exercise ids and throw
that history away. Choosing a different split is what "Build a new plan", on
Plan, is for.

**The main lifts stay and the accessories rotate.** That is the brief's rule for
a block's end, and it lives in `rotateAccessories`
(`src/domain/programmes/rotation.ts`). No column says which rows are
accessories, and none should be added for it: a new column is a migration the
owner has to run by hand in Supabase, or backups fail on it. Instead
`roleForPrescription` reads the role back off a row's prescription — within a
goal each role has its own rep range, and only accessories aim for RIR 1 — so a
row added by hand (RIR null) or re-prescribed matches nothing and never rotates.

A replacement is another version of the same lift (`liftFamily`), ranked as a
swap is. The dataset files rear, side and front delt raises all under
shoulders, and a hip adduction under quadriceps, so rotating by muscle turned a
rear delt fly into a front raise and leg extensions into hip adductions. Only a
lift with no family, and core work, may become a different exercise; a lift with
nothing to rotate to stays. Last block's accessories, and anything already
rotated in that week, are kept out where the gym allows, so the week genuinely
changes, and the block after brings most of them back with their history.
Rotation repoints rows in place and queues them, as a swap does, so it cannot
reach a finished workout. The preview on the finished card and in the report
runs the same function over the same rows (`nextBlockRotation` in
`src/db/blocks.ts`), so it lists exactly what starting will do. The switch
beside it keeps the accessories as they are.

**A stalled accessory rotates, and one still climbing can stay.** The rotation
reads each accessory's `liftTrend` over every finished session of it, deload
week left out. One stalled rotates, and its row in the list says why ("Stuck
at 20kg × 12 for 4 sessions."): a new lift is the way out of a stall a whole
block could not break. One still climbing, whose last movement was up (a new
best at its weight, or a heavier weight), rotates too unless its `Keep
<Exercise>` switch is on; the list then shows it staying, and starting leaves
its row untouched and unqueued. `rotateAccessories` ignores `keep` for
anything not climbing, so a stalled lift can never be kept.

**A main lift that stalled is offered another version of itself, off until the
lifter turns it on.** The owner's choice: the main lifts are what a block
measures, and a new version starts its history again, so one never changes on
its own. Any row the plan wrote that is not an accessory (a primary or a
secondary; never one added by hand) whose `liftTrend` stalled is listed under
`Main lifts that stalled`, saying why and that it stays ("Barbell Squat
stays"), with a `Rotate <Exercise>` switch naming what it would become and
that its first weights are estimated from this lift. The version is the same
family only, never a different lift (none to offer, no switch), on the same
kit where the gym has one, so a barbell lift stays as fine to load, and
nothing the plan already holds. It is worked out before the accessories, from
the plan as it stands, so it is the same whether they rotate or stay; turning
it on applies it even with `Rotate accessories` off.

**The block report** (`/progress/blocks/:planId`, `buildBlockReport` in
`src/domain/blockReport.ts`) is what a block did: sessions trained of planned,
each main lift's estimated max from its first session to its last, the records
it set, and the weekly sets each muscle got against the goal's target
(`WEEKLY_SET_TARGET`). Every number comes from the workout tables through the
usual gates. The routines only say which lifts are main: rows prescribed as
primaries. Rotation changes one only when the lifter rotates a stalled main
lift, and then to a version of the same lift, and the routines are shared from
block to block, so a block that has ended reports the version it trained: a
named lift it never trained is matched by family (`mainLiftsOf`), same kit
first. The deload week is left out of the lift changes, the sparkline and the
weekly average — it is lighter on purpose, and counting it made every lift
look as if it dropped at the end. A record has to beat every earlier session,
this block's included. A lift's first session ever is a first, not a record,
and a freestyle session mid-block is history but not the block's record.
Today's finished hero opens the report, Plan's finished card and the report
both carry the next-block panel, and Progress lists past blocks that had
something trained in them, and the running block "so far".

## The logging screen shows one station, and one set

The unit on screen is a **station**: a solo exercise, or a whole superset group.
Not one exercise — an A1/A2 pair is performed by alternating, so splitting it
across two screens would make it unloggable. `sessionStations` in
`src/domain/supersets.ts` does the grouping, and like every other superset rule
it reads the stored `superset_group` rather than adjacency, so a pair with
something between them is still one station.

Inside the station, one set is on screen: the **set in hand**, poster-sized,
with a single Done bar under your thumb. Which set that is comes from
`setInHand` in `src/domain/supersets.ts`, in the order the work is performed:
warm-ups first, then working sets by round across the station — A1, A2, A1, A2,
never all of A1 first — and each child set straight after its parent, before
the partner's turn. Everything else is a chip (`SetChips`) that opens the set
(`SetSheet`): fix the numbers, untick it, delete it, and in Pro hang a drop,
rest-pause or myo off it.

Before the station, a five-exercise session put 147 interactive controls on the
page, only 40 of which were the weight and reps fields the task actually needs,
and one exercise card rendered taller than the window.

**Done logs the numbers on screen.** The big fields show what was typed or,
while empty, a placeholder, and Done logs exactly that through
`completeSetWith` — values and tick in one write. An empty tick used to save
0kg × 0. With nothing to show — no suggestion and nothing typed — Done asks for
the number rather than logging zero. The button says what it will log
("Done · 102.5 × 6"), and its accessible name reads it out.

**From the second set on, the placeholder is the set just done.** In order:
- a pyramid's scheme target;
- the working set done most recently today, a notch lighter when it fell
  short of the range (`carryForward` in `src/domain/carry.ts`);
- the suggestion;
- last time.

So set 1 starts at the suggestion, and every set after it starts at what you
actually did, **a notch lighter when it fell short of the range**
(`carryForward` in `src/domain/carry.ts`: the weight that should give the
bottom of the range, at least one loadable step and at most 10% lighter
unless one step is more; unchanged when nothing lighter can be loaded, for
AMRAP, for bodyweight-plus-load kit and with no range). The plan line then
shows the chip **Lighter** with "5 was under 8, so 90kg for 8.", until
either field is typed. The next set is then a nudge of a stepper, not two numbers typed
again. That was the owner's first note from the gym: a lift with no history
showed "–" on every set. Warm-ups, drops, back-offs and old 0 × 0 ticks are
never carried (`latestWorkingSet` in `src/domain/sets.ts` picks the set).

**A set that fell short of the range steps down a notch.** Asking again for
the weight just missed is asking to miss it again, so when the set carried has
fewer reps than the bottom of the range, the next one aims for the bottom of
the range at the weight Epley says gives it (the records' own estimate), at
most 10% lighter unless one real step already is, rounded down through the
plates. 100 × 5 on 8–10 becomes 90 × 8; 100 × 7 becomes 95 × 8; a 40kg stack
at 9 on 10–15 becomes 35 × 10. Its source is `stepped` rather than `carried`,
and `SetHints.stepDown` holds what fell short, for the plan line ("5 was under
8, so 90kg for 8."). It is carried exactly as done at or above the range, with
no range (freestyle), for an AMRAP set, for unloaded work and `free` loading
(whose numbers fall off the watch's ladder), and when nothing lighter can be
loaded: a bare bar at 20 × 5 stays 20 × 5, because raising the target to reps
just missed would be wrong. The watch keeps the same rule, held to it by
`fixtures/watch/carry.json`.

That order is one function, `setHints` in `src/domain/setHints.ts`, and the
set in hand, the companion screen and the watch's list (`buildWatchSnapshot`)
all read it. A typed number beats every placeholder, and each field resolves
on its own (`startingNumbers`): a typed weight with no reps still takes its
reps from the hint.

**Focus moves on when the last rest is over, and never on a tick.**
- **On arrival** focus is pinned to the first station with anything unticked.
- **After that it moves** for one of two reasons:
  - you moved it: the strip, the session list, "Next exercise" (what the Done bar becomes once a station is finished), or adding an exercise;
  - the rest after a station's last set ran its course.
- **How the move works.** Done hands the screen the id of the rest that followed (`start` returns it). The screen moves only when `lastRun` says that rest ran out or was skipped.
- **What holds it back.**
  - A drop stops the rest without running it.
  - A set added during that rest keeps the screen where it is: a back-off, a rest-pause, or one more.
  - So does any tap.
- **Where it goes:** `nextStation` in `src/domain/supersets.ts`, the next station with work left, else one skipped earlier. "Next exercise" and the rest's "Up next" use the same rule, so all three name the same place.

The owner chose this from the gym, and their note is why: the last rest of an
exercise said "Up next: Set 1", because the screen had already jumped to the
next station under it.

Following "first unticked" instead would jump the screen on the last tick. That
is a bad moment to move: Show sets is how you fix a rep you just mistyped, and
waiting for the rest keeps the finished station there. The set in hand does
move on Done; that is inside the station, and it is the point.

**Every rest names an exercise.** `upNext` is `{ name, detail }`:
- mid-exercise it is the set coming up ("Set 3 of 4 · 100 × 5");
- after a station's last set it is the next station, with its kit and work from `stationOutline` ("Machine · 3 × 10–15").

Both lines are clamped to one, so a long name cannot push Pro's technique row
into the buttons.

**The strip names every station, and "Exercise N/M" opens the whole session.**
- Pills carry their state and the exercise's name, cut short past 11rem.
- A finished pill recedes to a check and a faint name. A chalk block the width of a name would read as a button to press.
- The focused pill scrolls itself into view.
- The header button opens `SessionSheet`:
  - every station in order, with each exercise's kit and sets × reps (`exerciseOutline`);
  - how far along each one is;
  - where you are, in blue.
- Tapping a row goes there.
- Knowing what is coming means knowing which machine to go and claim. That was the owner's fourth note.

**At most one border between you and the background.** The station sits on the
ground colour; the only bordered things are the chips, the sheets and the
dashed Add set. Nested cards are what made the old card unreadable, not the
amount of information on it. `Card` belongs on the read screens — Plan,
Progress, a session's detail — not on the one you operate.

**One line of prose maximum, with the rest behind a tap.** The suggestion is
the placeholder in the field — that is what the brief specifies — plus one plan
line carrying a verb chip and the reason, clamped to a line. There is no `Use`
any more: Done logs the suggestion when nothing is typed, so taking it is the
same tap as logging it.

Everything that is not logging a set — swap, warm-up, move earlier, move later,
remove, and in Pro the superset toggle — lives in one overflow sheet per
exercise, opened by the `More for …` button. In a superset the other half sits
under the set in hand with its own chips and overflow, so pairing two exercises
never hides one of them.

**A record says so the moment Done logs it.** `setBreaksRecord` judges the
numbers being logged against the lift's history (`useRecordMarks`, finished
sessions only) and today's earlier sets of it, before the write, so the tone
plays straight from the tap — iOS makes no sound without one. The rest screen
leads with it in blue, saying what it beat; its clock shrinks a step to make
room, which keeps Pro's technique row clear of the buttons on a 375 × 667
phone. The first half of a superset round has no rest to lead, so it gets a
blue toast instead. The set's chip turns blue and its name ends `, record` —
derived from history and the order the sets were ticked (`recordSetIds`), so
it survives a reload. A first, a tie, a warm-up, a drop and a back-off set
never flash: the same gate as every record.

Finishing lands on the session's own detail screen with `state: { fresh: true }`,
which makes it read "Done." with one button back to Today. The summary you see
in the gym is the record you find later.

## The steppers move the number you can see

Quick-adjust steps from the number on screen, and while the field is still empty
that number is the **placeholder**, not zero. Stepping from zero offered "+ 20" —
the bare bar — beside a suggested 102.5kg, so one tap threw the suggestion away
and called it an adjustment. `stepFrom` in `src/domain/plates.ts` therefore
carries the base it was computed from, and one tap moves by what the equipment
can actually make (`nextLoadableAbove`/`nextLoadableBelow`), not a fixed 1kg.

The fields in `SetInHand` are controlled, so a second fast tap reads the first
tap's result rather than a stale base, and writes go through `useWriteQueue`.
Tapping a stepper while the field is focused fires blur — which commits the
typed value — and then click; the queue keeps those writes in that order.

Deleting a set that has work on it asks first and names what would be lost;
deleting an untouched one does not, because there is nothing to lose and the
confirm would be friction for its own sake. Delete lives in the set's sheet, so
the set in hand has none — it used to sit one thumb-width from the tick you
press after every single set. Add set carries forward what was typed into the
set in hand, never its placeholder: the new set gets the same suggestion as its
own. "Add set" or "Add round" under "All sets done", and the companion's Add
set, add an **empty** set after a working set, so the carry fills it and steps
it down after a short set; after a pyramid's back-off they copy its numbers.

## Rest follows the lift

These are the owner's numbers from a first evening in the gym, the same on
every goal:
- **big lifts rest 2:30**;
- **medium lifts rest 2:00**;
- **light and isolation work rests 1:30**.

`restSecondsFor` in `src/domain/rest.ts` reads the tier off the exercise:
- **Big** is a compound at `fatigue_cost` 4 or 5, meaning a squat or hinge, or a barbell or dumbbell compound. Squats, deadlifts, hip thrusts, bench, overhead press, rows, lunges, the leg press.
- **Medium** is any other compound: machines, cables, pull-ups, dips, pulldowns.
- **Light** is isolation and core.

This departs from the brief on purpose. The brief gives "compounds 150 to 180
seconds, isolation 60 to 90"; the owner trained with that and asked for these.

**How it used to work.** Rest came from the plan:
- a role's figure in the prescription table;
- stretched by the goal (fat loss 0.75, strength 1.2);
- written onto every generated row, with the seed's 180s and 75s behind it.

So a muscle-building main lift rested 3:00 and a strength one 4:10. A leg
extension swapped into a squat's slot kept the squat's rest.

**Now it is worked out each time, not stored,** like the schedule:
- A generated row writes no rest of its own, so a swap or a rotation rests as the new lift does.
- A rest typed into the routine editor is an override, copied onto the session like any prescription.
- Everything that shows a rest asks `restSecondsFor`: the timer, the station header, the routine editor's placeholder, "about N min", and the builder's time limit.
- The exercise column `default_rest_seconds` is written by the seed to match, and read by nothing. A library seeded under the old rule therefore cannot keep it.

**Plans made before the change gave their rests back, once per phone.**
- `clearGeneratedRests` runs from `useAppInit` through `onceOnThisPhone` (`src/lib/once.ts`, a localStorage flag).
- It clears only rows still exactly as generated (`roleForPrescription`) whose rest the old generator could have written for that role. `wasGeneratedRest` keeps the retired figures for that alone. A rest the lifter typed stays.
- Every row it changes is queued. Workouts keep the rest they were performed with.
- It runs once per phone, not every launch, because a 3:00 typed later is one of the old generator's figures and must not be cleared again.

## The in-gym toolkit

The app is used one-handed, on a phone, under a bar. Three rules came out of
building for that:

**Set numbers come from `setOrdinals` in `src/domain/sets.ts`, never the array
index.** A warm-up ramp sits in front of the working sets, so indexing by
position turns the first working set into "Set 4" — which is not what a lifter
counts, not what the rep range refers to, and would have silently repointed
every `getByLabel('Set 1 …')` in the browser suites at a warm-up rung. Warm-ups
are numbered on their own sequence — the chips read W1 W2 W3 W4, then 1 — and a
child set inherits its parent's number: a drop hanging off set 3 is still set 3.
Because that gives a child the same number as its parent, children also carry a
name of their own — "Drop under set 1" — or a screen reader announces two
identical controls. The names live in `src/features/workout/setNames.ts`.

**Warm-ups round down through the gym's plates and are never automatic.**
`warmupRamp` in `src/domain/warmup.ts` opens a barbell ramp with the empty bar,
because a percentage of a light squat is often lighter than the bar itself. A
rung that is at or above the working weight, or that rounds onto the rung
before it, is dropped rather than repeated — so a narrow range gives two sets
rather than four near-identical ones, and a bare bar gives none at all. The
generator is a button: nothing the user did not ask for may enter their log.

**The plate diagram rides on the set in hand.** `PlateDiagram` draws the bar
from `plateBreakdown`, heaviest plates innermost in competition colours, with
the breakdown in words beneath for anyone who cannot see it. Other equipment
gets a line instead — two 22.5kg dumbbells, a pin in a stack. It is shown in
**both** modes — the brief lists it under Pro, but it is information rather
than density, and Beginner mode is precisely who does not know how to load a
bar. A dumbbell weight reads "kg each" and is stored exactly as typed, so
tonnage counts the logged number and the counting rules are untouched.

The rest timer and the wake lock live in `WorkoutShell`, a layout route wrapping
both `/workout/:id` and its swap child. They used to sit inside
`ActiveWorkoutScreen`, so tapping "Swap" mid-rest unmounted both: the countdown
vanished and the screen was free to sleep. The rest fills the screen while it
runs, with the page beneath it `inert`; "Show sets" shrinks it to a bar across
the top, and it closes itself when it runs out. Its "up next" lines, always an
exercise's name, are published by the logging screen. In Pro it offers a drop, rest-pause or myo on the set
just done: a drop stops the rest, the others restart it at the technique's own
short gap. The countdown persists to `localStorage` — deliberately not Dexie,
since it is ephemeral interface state with nothing to sync — and the
end-of-rest cue is seeded as already-fired on restore, or a rest that expired
while the app was closed would beep the moment it came back. The time left is
derived from a clock that only ticks while a rest runs, capped at the rest's own
length so the first frame of a new rest reads 3:00 rather than "63:00". It used
to live in state that started at zero, which made every rest look over for one
frame: the cue fired the moment you pressed Done and whenever a running rest was
restored — and since it fires once per end time, not again when that rest ran
out. `test:toolkit` stubs `navigator.vibrate` to hold it to that.

**A pyramid is one working top set and back-off sets around it**, laid out when
the session starts (`schemeSetTypes` in `src/domain/schemes.ts`): the top set
first in a reverse pyramid, last in a pyramid. Using the set types the counting
rules already know is what kept every other rule unchanged. The progression
engine judges `working` sets only, so it moves the top set against the rep range
and a back-off set's extra reps cannot read as failure or as a double jump;
records and last time read the top set; volume counts every set. Each back-off
set's placeholder is `schemeTarget`: 10% lighter per step from the top set,
rounded down through the plates, for two more reps, worked out from today's top
set once it is done. The routine editor's Pro block picks the scheme, and the
set in hand labels the others "Ramp" or "Back-off". Tempo, set on a routine and
copied onto the session, shows on the set in hand, and a tap spells it out.

**Beginner reaches Pro tools through sheets, never on the screen you log on.**
The brief wants one advanced thing usable "without flipping the whole app
over". RIR, AMRAP, the techniques — drop, rest-pause, myo, cluster, back-off —
in the set sheet, and the overflow's superset toggle, are there in both modes,
because a sheet is already a tap away. The set in hand's RIR row and the rest
screen's technique row stay Pro, which keeps Beginner's logging screen as plain
as it promises; `test:pro` checks exactly that screen.

**The Pro tour shows what those two rows are for** (`ProTour` in
`src/features/onboarding/`), because a new lifter switching Pro on met an RIR
row and five technique buttons with nothing to say what they do. Four cards
and a last one, each playing a few seconds of the logging screen on a loop:
the RIR row arriving, a 2 tapped before Done, an AMRAP rolling past the
range, a drop loaded from the rest screen.
- **Built from the logging screen's own parts.** The `rir` row, the set
  chips, `rb-attach`, the real `PlateDiagram`, so what is learned there is
  what is seen under the bar. The stage is `inert` and `aria-hidden`; the
  words carry everything for a screen reader.
- **Every animated part's resting style is its last frame.** That is what
  Reduce Motion shows, since the rule at the foot of `index.css` switches the
  animations off.
- **The copy states the engine's rules, so it moves with them.**
  - RIR counts once a lift's last set is rated (`loggedRir`), and the watch
    asks for exactly that.
  - 3 left at the top of the range, or an AMRAP 3 past it, doubles the jump.
  - 0 left holds the weight.
  - Drops and back-offs count toward volume, never records.
- **It opens by itself once,** the first time Pro is switched on on this
  phone, and any time from **How Pro works** under the Mode switch. Never
  mid-session: nothing stands between the lifter and logging a set. The flag
  is `gymgo.once.pro-tour`, so the app mirrors it into UserDefaults
  (`durable.ts`).
- From Beginner, the last card offers **Turn on Pro**. The tour sits outside
  `#root` and makes the app beneath `inert` while it is up. `test:tour`
  holds all of this at 375 × 667.

Each lift's screen has a **weight step** (`exercise.increment_kg`, which
`incrementFor` always read and nothing set) and the brief's **percentage
table**: from the best estimated max or one you type, each row rounded down
through the default gym's plates (`loadablePercentageTable`), so every load can
be made and none is heavier than its percentage. A typed max is not stored:
that would need a column.

## Body weight

The brief: "Bodyweight gets entered manually." Progress → Body logs it to
`body_metrics`, which had been in the schema, synced and backed up, with nothing
writing it. One entry per metric per day (`logBodyMetric`, on the `[metric+date]`
index), so a second weigh-in corrects the first. The chart plots the seven-day
average (`src/domain/bodyMetrics.ts`), because a day's reading swings by a kilo
with water and salt, and the change over 30 days says nothing until there is a
month to measure. Dates are the lifter's own calendar day (`isoDate`), as
"today" is everywhere else: in UTC, a weigh-in just after midnight in summer was
filed under yesterday. Only body weight is offered; the functions take the
metric, so measurements could follow without rework.

## Rewards: XP, levels, a weekly streak and badges

The owner asked for training to feel addictive. What this rewards is what
makes a lifter stronger — turning up, finishing the plan, beating their own
numbers — and nothing that works against it.

**Nothing is stored.** `computeRewards` (`src/domain/rewards/`) works it all
out from the finished workouts, the plans and the date, every time, as the
schedule is worked out. So there is no column and no migration for the owner
to run, nothing to sync, a restore or a new phone arrives at exactly the same
level, and the history from before this existed counted the day it shipped.
`loadRewards` (`src/db/rewards.ts`) reads the tables in one pass; `useRewards`
ticks with `useToday`, so the streak's week turns over at midnight. The price
of deriving it is that changing a constant re-scores everyone's history, which
is the right trade for a one-user app.

**XP** (`XP` in `rewards.ts`): 50 for a session that counts, 5 a set up to 30,
25 for a plan session, 50 a record, 100 for the session that hits its week,
300 for the one that finishes a block with every slot trained, 100 for coming
back after two weeks away, and 100 a badge. A session counts with three sets
or more, warm-ups never among them; fewer still pays for its sets and records,
but not the session or the week. Set XP stops at 30 so junk volume pays
nothing extra. Records are `recordsBrokenPerSession`'s, so never a first and
never a drop; a full block is `buildSchedule`'s own rule. Each level asks 100
XP more than the last, from 300: quick at first, about level 10 after six
weeks, level 30 after a year.

**The streak is weekly** (`streak.ts`), chosen by the owner over a daily one
and over "any session that week". A daily streak would make every rest day and
the deload cost something. A week asks for the running block's own training
days in it — prorated when a block starts or is closed midweek, never less
than one; with no block running, the last block's days a week; with none
ever, three. Any session that counts goes toward it, freestyle included, so a
missed plan session can be made up. Every fourth week in a row banks a free
week, two at most, spent by itself on a short week: it keeps the streak going
without adding to it. A holiday needs no free week: a day away asks for
nothing, so a week away is `away` and the streak goes on through it. The week
under way never breaks anything.

**Badges** (`badges.ts`): 38 in seven families — sessions, streak weeks,
records, tonnes lifted (through `volume.ts`, so drops count), blocks finished
with every session trained, plates on a barbell (record-eligible sets only: a
140kg drop is not three plates), and three moments: a comeback, an early bird
before 7am and a night owl after 9pm, in local time.

It shows in three places: Today's strip, once anything has been earned; the
"XP earned" section on a session's summary, where the bar fills and a level-up
gets a poster only when `fresh`; and Progress → Awards.

**The badges are drawn** (`BadgeArt.tsx` in `src/features/rewards/`): inline
SVG on a 120 grid, like the icon set scaled up, so there is nothing to fetch
or precache and the number uses the bundled display face. Each family has its
own silhouette, so they read apart at a glance:
- a hex dumbbell head for sessions;
- a pennant with a flame for the streak;
- a rosette for records;
- a kettlebell for tonnage;
- a calendar page carrying the block's own five-week shape;
- an octagon with the bar and its real plate count;
- a coin for each moment.

Tiers climb by detail, not by colour: an inner ring, then a star, then laurels
on the top badge of every family. It uses app colours only, the owner's choice
over bronze, silver and gold, which would have been three colours nothing else
uses. The art names no colour at all — every one comes from a class in
`index.css` — and `badgeArt.test.ts` fails if a hex value or a plate colour
gets in. The next badge in each family wears a blue ring as far round as the
family has got. A badge earned in the session just finished stamps itself in.
The art is `aria-hidden`, so the tiles' accessible names are unchanged.

## Training-day reminders

Off until switched on, in Settings → Reminders, with a time (noon to start
with, the owner's choice) and, on a switch of its own, the streak nudge.
Only the iPhone app sends them. On the website the switch works and is kept,
and nothing is asked or booked (`src/platform/notifications.ts`); `test:e2e`
holds it to that.

**A reminder names the session actually due that day.** `planReminders` in
`src/domain/reminders.ts` reads the schedule as Today does. A session not
trained rolls forward (`buildSchedule`), so its reminder comes again the next
day, and every day until it is done, which is the owner's choice. None comes
on a day with nothing due, and none once that day's session is under way or
done. The wording is the owner's: "Push A today" over "Week 2 of 5 · 6
exercises · about 55 min", and once rolled, "Push A, moved from Monday" over
"Still to do · 6 exercises · about 55 min".

**They are booked ahead, on one assumption: nothing more is trained.** A
notification comes whether the app runs or not. With nothing more trained the
session up next stays up next, rolling a day at a time, so it is due every
day from its date and nothing after it ever is. Two weeks are booked
(`REMINDER_DAYS`); two weeks without opening the app and they stop. Training
on the phone changes the database and the app books afresh: at launch, on
resume, at midnight, a second after the database changes, and when Settings
changes. The tests hold every booked day to `buildSchedule` read on that day,
so a change to the rollover rule the reminders do not follow fails them.

**A session started on the watch while the phone is locked** never reaches
the web app, which iOS has frozen. So the plan also carries what to have
waiting once the session up next is under way: the session after it, every
day from its date, a date the rollover rule does not move with the day the
first is trained. The plan is left in UserDefaults, under
`CapacitorStorage.gymgo.reminderPlan` (Preferences' prefix), and WatchLink
hands each event the watch sends to `TrainingReminders` in GymGoKit
(`onEventNative`, set in the app delegate). It swaps that list in on the
start, back on a discard of that workout, and books nothing at all on a
discard of the workout the plan counted as under way, since the plan cannot
name what is due then. That one rule, `remindersAfterWatchEvent`, is ported to
Swift (`ReminderRules`) and held to the TypeScript by
`fixtures/watch/reminders.json`, as the watch's rules are. A reminder's ID is
its day as a number times ten, plus 1 for a session or 2 for the streak, so
booking one again replaces it, from JavaScript or Swift.

**The streak nudge:** with a streak going and the week short of its target,
one notification on the last day the week can still be made at a session a
day: "Keep your 6-week streak" over "One more session this week does it." A
session under way counts. On a day a session is due, the nudge rides on that
reminder as a second line, so the phone never buzzes twice at once.

A reminder delivered and still on the Lock Screen is cleared when the app
comes to the front, tapping one opens Today, and none shows while the app is
open (`presentationOptions` in `capacitor.config.ts`): Today says it. The
choices are this phone's (`src/lib/reminderPrefs.ts`, mirrored into
UserDefaults by `durable.ts`): notifications belong to the phone, and a synced
home would be a new column.

In a simulator booted for the first time, iOS dropped every booking ("Dropping
records because local client does not exist" in the simulator's log) until the
simulator was restarted; after that the same build booked and delivered as it
should. What a booking holds can be read from the simulator's copy of the
plan, in the app container's `Library/Preferences/com.liamdaly.gymgo.plist`.

## Gyms

`gyms.equipment_available` is what plan filling, plan viability warnings, swap
suggestions and plate rounding all read. Until there was an editor, every gym
claimed to own everything and all four were inert for anyone not in a fully
equipped commercial gym.

A new gym starts at bodyweight only: ticking what you own is quicker and more
honest than un-ticking what you do not. Deleting is soft and refuses the last
gym, because plans and plate rounding would have nothing left to work from; the
tombstone also gives up `is_default`, or it would win the fallback in
`defaultGymId` the moment a pull brought it back.

`startFreestyleWorkout` and `startWorkoutFromRoutine` stamp `gym_id`, so the
progression engine rounds to the plates the session was actually performed with
rather than a fallback.

## Pre-built plans

`src/domain/programmes/` turns a goal, a split and a number of days into a week
of sessions. All pure — the database layer writes the result out as ordinary
routines, which is what keeps this feature clear of the immutability rule.

- **Six goals, three engines.** Build muscle, Get lean and Lose weight run the
  same programme. Training in a deficit uses the same lifting; the diet does the
  fat loss. The app says so on screen rather than inventing a different split.
  Rest is not a goal's either: it follows the lift, the same on every plan (see
  "Rest follows the lift"), so the three now produce identical weeks.
- **Splits are gated by days per week.** There is no such thing as a two-day bro
  split. `daysSupported` decides what the selector may offer.
- **Templates are movement-pattern slots, never named exercises.** One template
  serves a commercial gym and a garage with dumbbells. Hard-coding exercise ids
  would break on a reseed and hand a home lifter a plan they cannot perform.
- **Filling is deterministic and degrades.** Same seed, same plan. A slot the
  gym cannot fill is reported, never fabricated and never thrown — a
  dumbbell-only gym genuinely has no hamstring isolation.
- **`staples.ts` is what stops plans looking mad.** Without it every variant
  ranks the same and the tiebreak picks at random, so plans open with a Barbell
  Guillotine Bench Press. Curated list, keyed by the dataset's stable slug, same
  override pattern as movement patterns.

`npm run templates:check` walks all 216 goal/split/day combinations across four
gym profiles. A commercial gym must fill everything; a constrained gym may rule
combinations out but must still leave one workable option at every day count.

**Adjust holds the rest of the brief's inputs**, and the order is fill, then
pins, then tailoring (`tailorPlan` in `tailor.ts`), so a time limit trims the
week the lifter actually chose:

- **Time per session sizes each day so its hardest week fits** (the owner's
  choice): the same `estimateDurationMinutes` and `setsForWeek` that Today uses
  for "about N min", so no screen shows a session over the limit. Cuts run
  least important first — optional accessories, a set off secondaries and
  accessories down to two, optional secondaries, a set off main lifts down to
  three — and a priority muscle's work goes only after all of that. A main
  lift or a hand-picked swap is never dropped. Each day lists its cuts, and one
  that still runs over says so.
- **Experience** reaches the fill's existing ranking.
- **Priority muscles** (up to two) get one more set on every lift they lead, up
  to the goal's weekly ceiling (`WEEKLY_SET_TARGET`).
- **Lifts to avoid** are lift families, so "no deadlifts" means every deadlift.
  There is deliberately no injury-to-lift table: which movements a bad shoulder
  tolerates is not for a rules engine to guess. The list reaches rotation too,
  so a block's end never brings an avoided lift back.

The choices live in localStorage (`src/lib/builderPrefs.ts`). A synced home
would need a new column, and a new column is a migration the owner runs by hand.
With nothing set, plans come out exactly as before.

**"Why these exercises?"** gives each pick one line from `explainPick`
(`explain.ts`), built from what the fill actually weighed: the slot's job, a
barbell for main lifts, a fallback when the kit ran out, a staple, a priority
set. It is the brief's "must be able to explain each choice in plain English".

## Changing exercises

"Swap this" means two things. Not wanting to deadlift is answered by a hip
thrust or a good morning, something else for the same muscles, and not by a
sumo deadlift. A taken rack is answered by the same lift on other kit.
`exerciseAlternatives` in `src/domain/search.ts` keeps them apart. It reads the
lift family from the name (`liftFamily`: every deadlift is a deadlift) and ranks
each group by weighted muscle overlap, with secondaries at a half. Planning
leads with the different exercise; mid-session leads with the same lift. The
different group offers one per family, because three good mornings are one
idea. Olympic lifts and "other" kit sink. Isolation and core are labels, not
movements, so they need the same primary muscle. A shared movement also needs
shared muscles, because the dataset files a glute-ham raise under rows.

**How far a swap reaches is chosen above the list**:

- today only, or every run of this session (mid-session)
- this session, or the whole plan (anywhere else)

The hint names every lift the swap will change. **"Whole plan" reaches by
family**, through `planSwapTargets`: in each session, the same exercise if it is
there, otherwise that session's version of the lift. It changes one per session,
because the replacement going in twice would double it up. A generated plan
almost never repeats an exercise, since it spreads variety across the week. The
four-day full body runs a conventional, a Romanian and a sumo deadlift, so
matching the exercise id would have left two of the three, and "no deadlifts"
would have done nothing.

Swaps write routine tables only, so neither a finished workout nor one under way
can be reached. The replacement takes the row over: its place, its superset and
its prescription, because the sets were written for the slot, not the lift.
Rest is the exception. It follows the lift, so the replacement rests as itself
unless the lifter typed a rest for that slot.

**In the builder a swap is a pin on a template slot** (`pinExercises`). It is
applied after the week is filled, because refilling with the old lift left out
would ripple through the variety rules and change lifts nobody touched. Shuffle
re-rolls everything else and keeps the pins. A lift swapped out of the whole
plan has its family kept out of every shuffle after it. The pinned exercise gets
the prescription the plan gives that slot.

## What the suggestion engine may read

`src/domain/progression.ts` reasons from history; `src/domain/coldStart.ts`
covers the case where there is none. Both are pure, and both are conservative on
purpose — a number with nothing behind it still looks authoritative.

**`sets.rir` means what the lifter assessed, and nothing else.** It used to be
stamped at creation with the block week's *target* (3, 2, 2, 1, 4), so every set
of every plan session arrived carrying an RIR nobody had judged. Reading that
back would have handed week 1 a double jump on the strength of a number the app
wrote itself. `startWorkoutFromRoutine` now writes `rir: null`; the week's target
still reaches the lifter, as a prescription on `routine_exercises.target_rir` and
`weekModifier.targetRir`, not as a pre-filled answer.

**A rating on the last set done counts on its own** (`loggedRir` in
`src/domain/rir.ts`, beside the watch's rule for asking, so the two agree on
which sets count). The last set is the most tired, so its answer is the
honest one, and it is the one the watch asks about; a rating on an earlier
set alone is ignored. With the last set rated, every rated set counts and the
lowest wins, both ways: 3 or more at the top of the range is the double jump,
0 holds. Only top-level working sets that are not AMRAP are read, and never
one on its own. A session with a set made while the stamping ran (19 August
to 24 September 2026; `STAMPING_ENDED` is 1 October, a week's margin) is read
as it was then: only with every readable set rated, and not when they all say
the same, since nobody assesses four sets and finds exactly the same answer
each time. Clearing one stamped set does not make the rest an answer. Since
then the same answer on every set is an answer.

**Effort may withhold a jump, raise a rep target, or double a jump the
numbers already earned. It never adds load the numbers did not earn.** The
double jump needs every judged set at one weight and at the top of the range
first; RIR only decides whether that one step becomes two. It never moves the
weight a session builds on, and never overrides a deload or a stall. That is
what makes a self-reported number safe to act on at all. An AMRAP's overshoot
can double a jump the same way, because it is an objective count rather than a
feeling — but an AMRAP result must never *become* the next target either, so the fallback
rep range is built from the heaviest **non**-AMRAP set. Otherwise an open-ended
15 would demand 15 forever.

**The failure counter judges all of a session's working sets, not just the
heaviest.** Working up to a heavy top single and then hitting the range on the
back-offs is a good session, and reading only the top set recorded it as a
failure. It does *not* require the failures to be at the same weight: the brief
says "in two consecutive sessions", and backing off and still missing is exactly
when a deload is due.

**After a step-down, the next session builds from the weight that worked.**
When the top set fell short of the range and a lighter set reached it, the
suggestion progresses from that lighter set ("100kg × 5 was under 8; 90kg × 8
worked. Go for 9."), with its reps kept inside the range. Only the sets the
app's own step-down produced count (`stepDownSets`): each lighter than the
short set straight before it and within one loadable step below
`carryForward`'s answer for it, so two steps down in a session count, and the
sets after it at that weight. A burnout, ramp-up sets or a planned top
single's back-offs are not a step-down, and the top set stays the thing to
build on. The failure counter is unchanged, so a session where even
the lighter sets missed still counts towards the deload. Without this, the
step-down's in-range sets ended every failure streak and the lifter was asked
for one more rep at the weight just missed, forever.

**The deload week is not judged, as a bad day is not.** `exerciseSessions`
(`src/db/history.ts`) marks a session trained in a block's deload week
(`isDeloadWeek` in `src/domain/programmes/block.ts`, which the block report
reads too), and `judgeableSessions` skips it as it skips a low-readiness one:
it counts toward neither the failure counter nor a stall, and ends neither.
The next block builds on the week before the deload. Read as history, the
deload had every block open on its numbers, 10% light, and climb back to
where the last one had already been. With nothing judgeable at all, a lift
first done in a deload week or only on bad days, the newest of those
sessions is still built on.

**A lift stuck for three sessions says so, and offers a way out.** It used to
say "Match 100kg × 8" forever: never short of the range twice, so no deload,
and never the top of it on every set, so no jump. `liftTrend` in
`src/domain/progression.ts` is the rule. It reads the judgeable sessions in a
row at the weight the newest one builds on (after a step-down, the weight that
worked), oldest first, and a session moves the lift when it beats the best
before it there: more reps, totalled over as many of the best sets as both
sessions have, since a block's weeks add sets and the extra ones come out
shorter. Three sessions without moving is a stall.
- One rep more on any set is movement, so a slow climber (8, 8, 7, then 8, 8,
  8, then 9, 8, 8) is never stuck. A heavier weight is movement by itself; a
  lighter one starts the count again, since a reset has already happened.
- The reason leads with it, "Stuck at 100kg × 8 for 3 sessions."
  (`describeStall`), naming the best set since anything moved. The numbers
  are the way out, so taking it is the one tap that logs it.
- Where the next weight up is more than 10% heavier (a light stack, the light
  dumbbells), nothing lighter can be loaded, or the work is unloaded, it is two
  reps past that set at the same weight, past the top of the range if need
  be, under "More reps": "35kg is a big jump from 30kg, so chase 14 first, or
  swap it." It comes before the jump, so three sessions at the top of the range
  without taking a coarse jump is a stall too, and so is a jump that failed
  and stepped back down to the same weight.
- Anywhere else it is a reset, the kind `reset` with the verb "Reset" in
  amber: 10% lighter and at least one real step, rounded down, at the reps it
  stalled at, kept inside the range. "Reset to 90kg × 8 and build back up, or
  swap it." Not on fine kit that hit the top of the range on every set: there
  the jump is the way on.
- It gives way to the deload when two sessions fell short, and says nothing on
  a day lighter on purpose (low readiness, a deload week), which will not be
  judged either. The watch shows the same reason and verb, sent in the list.

**A cold start reasons from a lift you have done, never from a table.**
`estimateOpeningWeight` ranks references with `swapSuggestions`, where the same
movement on the same muscle comes first, prefers a reference on the same equipment, takes a
conservative fraction, rounds **down** through `loadableWeight`, and returns null
when nothing related has history. Saying nothing beats guessing. It surfaces as
`kind: 'estimate'` with a reason that names the exercise and the reference
("First time on …. From your …"), because it must never read as history, and a
variant of a lift already logged must read as the new exercise it is.
**Related means the same primary muscle, or the same movement.** "Isolation"
and "core" are labels, not movements (`isLoosePattern`), so sharing one counts
for nothing: counting it made every isolation lift related to every other, and
the owner saw curls, pushdowns and leg curls all estimated from side lateral
raises.

**Low readiness scales a suggested load**, by `LOW_READINESS_MULTIPLIER`, and
it applies to a cold-start estimate too — a control that moved the numbers on
some lifts and not others would look broken. So does a first session back,
below.
`ReadinessPrompt`, the companion's `ReadinessControl`, which reuses its
choices, and a start on the wrist, which writes what was picked on the
watch's Today page (null when nothing was), are the only writers of
`workout.readiness`; brief rule 5 was implemented and unit tested for most of
this project's life with no screen able to trigger it.

**The first session back after a long break is eased in** (`comeback.ts`).
After any break of `COMEBACK_DAYS` (14) or more, holiday or not (the owner's
choice), the first session back is 10% lighter, worded "Back after N days, so
10% lighter to ease back in", a cold-start estimate included.
- It is never judged. Like a bad day and a deload week, `judgeableSessions`
  leaves it out, so it counts towards neither a deload nor a stall, and the
  next session builds on the last one before the break.
- A rough day back is one 10% step, not two.
- Days away are read across every finished workout, since a break is from
  training, not from one lift. The watch's ready session gets the same
  numbers, because it is laid out as a workout starting now.

## Security

- No secret ever enters the repo. Keys live in `.env.local` (gitignored) and in
  Vercel project settings.
- The client only ever gets the Supabase **anon public** key.
- The **service role key is never used in client code, for any reason.**
- Schema changes go through a Supabase migration file in `supabase/migrations`,
  never through the dashboard.

## Testing

Four layers, each earning its place:

- `npm run test` — Vitest. `src/domain/` is pure so the counting rules are
  tested directly; `src/db/` is tested against `fake-indexeddb`, which is where
  the immutability guarantee and the backup round trip live.
- `npm run test:e2e` — drives a real browser through the app. This is what
  caught the seeding race that StrictMode double-mounting exposed, and it is
  where the "editing a routine cannot change a finished workout" rule is proved
  through the UI rather than only in a unit test.
- `npm run test:offline` — installs the service worker against a production
  build, cuts the network, then logs a workout. This is the gym-basement case
  the whole architecture exists for, so it is not optional before a release.
- `cd ios/GymGoKit && swift test` — the watch's Swift: the ported rules over
  the shared fixtures, decoding every contract fixture, and the store's
  wiring with HealthKit and WatchKit compiled out. With it, an `xcodebuild`
  of the App scheme, which builds the watch app and both extensions (the
  commands are under "Shipping a build"). What only the devices can prove is
  in the guide's Part 9 lists.

The browser suites are split by feature: `test:e2e` (smoke, backup round trip,
the reminders' switch on the website),
`test:plans`, `test:swap`, `test:gyms`, `test:pro`, `test:block`,
`test:programme`, `test:toolkit`, `test:smart`, `test:stall`, `test:session`,
`test:rollover`, `test:planswap`, `test:report`, `test:body`, `test:companion`,
`test:tour`, `test:holiday`, `test:demo` and `test:rewards`, which runs at 375 × 667 to prove a record fits
the rest screen of the smallest phone. They expect a dev server on `127.0.0.1:5185`
(`npx vite --port 5185 --strictPort --host 127.0.0.1`), and each takes a
`BASE_URL` override. `test:offline` expects a preview server on
`127.0.0.1:5190` (`npm run build`, then `npm run preview -- --port 5190`),
starts none of its own, and takes `PREVIEW_URL` instead. `test:resume` uses
the same preview server and `PREVIEW_URL`: in development Vite's own client
reloads the page when the storage process dies, which would hide the bug it
is for. `test:backup` is self-contained: it starts the stand-in Supabase on
54329, builds a copy of the app pointed at it, and serves that on 5191. That
makes 23 suites. Every suite launches through `e2e/browser.mjs`: Playwright's
own Chromium (`npx playwright install chromium`, once per machine), unless
`CHROMIUM_PATH` points at another build. `test:resume` alone runs in
Playwright's WebKit (`npx playwright install webkit`, once per machine).
`test:rewards` finishes a session live, which after 21:00 or before 07:00
earns Night owl or Early bird and changes the XP it expects, so it sets its
own time zone to wherever it is about one in the afternoon.

**Accessible names are this app's test API.** The 23 suites, about 5,100
lines of Playwright, key on them, so renaming one is a breaking change to the
suites even when the screen looks identical. These in particular are
load-bearing:

- `Set N weight in kilograms`, `Set N repetitions` — the set in hand's fields,
  and the same fields in a set's sheet; `Warm-up N …` and `Drop under set N …`
  on their own sequences. `Set N reps in reserve R`, with `aria-pressed`, is
  the RIR row in both, and how `test:companion` sees an answer from the wrist
- `Mark set N done` — the Done bar. Its name goes on to say what it will log
  ("Mark set 1 done, 100kg × 5"), so match it with a pattern
- `Edit set N…` — a set's chip, which opens its sheet; `Delete set N` and
  `Delete set N for good` live inside. A record set's name ends `, record`
- `<Exercise>, N of M sets done` — the station strip, and the only handle on
  session order now that one station renders at a time
- `More for <Exercise>` — the overflow, which everything secondary now sits
  behind
- `Swap <Exercise> for something else`, `Move <Exercise> earlier` / `later`,
  `Readiness low` — inside it
- the `timer` role, `Skip rest`, `Show sets` — the rest; and a `status`
  inside it, starting "New record", when the set just done was one
- `Swap <Exercise>`: the swap on a planned exercise, in the builder, the
  session editor and a day's sheet. The panel it opens is a dialog of the same
  name. `Swap for` is the reach, a group holding `Today`, `Every <session>`,
  `Just <session>` and `Whole plan`
- the `Calendar` region, its list (`This week`, `Next week`, `Week of …`),
  and `Previous week` / `Next week`
- `See the block report` on Today's finished hero and Plan's finished card;
  the report's `Main lifts`, `Records` and `Next block` regions; `Rotate
  accessories` (a switch), `See what changes`, the `Accessories that change`
  list with a `Keep <Exercise>` switch on each one still climbing, the `Main
  lifts that stalled` list with a `Rotate <Exercise>` switch on each, and
  `Start the next block`; and `Past blocks` and `See the block so far` on
  Progress
- the `Backup` region in Settings: `Email address`, `Password`, `Sign in`,
  `Back up now`, and its `status`, which reads `Backed up` once nothing is
  waiting
- the `Reminders` region in Settings: `Training-day reminders` and `Streak
  nudge` (switches), and `Reminder time`
- `Body` on Progress, with `Today's weight in kilograms` and `Save weight`;
  on a lift's screen, the `Percentage table` region with `Your max in
  kilograms`, and the `Weight step` group
- `Adjust plan`, whose sheet holds the `Time per session`, `Experience`,
  `Priority muscles` and `Lifts to avoid` groups; `Why these exercises?` (a
  switch)
- `<Exercise> set scheme` in the routine editor; `Tempo <tempo>` on the set in
  hand; `+ Cluster` and `+ Back-off` with the other techniques
- Today's level strip, a link whose name starts `Level N`; on a session's
  summary, the `XP earned` region, `Badge earned` / `Badges earned`, and a
  `Level N` heading on a level-up; `Awards` on Progress, with the `Level`,
  `Streak` and `Badges` regions, each badge a button named `<Badge>, earned …`,
  `<Badge>, next up: …` or `<Badge>, not yet`
- `Exercise N of M, show the whole session`, the header button, which opens
  the `This session` dialog: one row per station, a superset's members inside
  it, each row named by its exercises, kit and work, ending `, done` when
  finished
- `How Pro works`: the button under the Mode switch, and the dialog it opens,
  which holds `Next`, `Back`, `Skip`, `Got it`, and from Beginner `Turn on
  Pro` and `Not now`
- Plan's `Holiday` region: `Going away?`, then `Change dates`, `Remove
  holiday` and `End holiday early`; the `Going away` dialog with `First day
  away`, `Last day away` and `Save holiday`; Today's `On holiday` region;
  a calendar day's name ending `, away`
- `Add exercise`, `Add set`, `Finish`, `Finish and save`, `Start empty workout`
- the `How it moves` region on a lift's screen, `Pause the demonstration`
  with `aria-pressed` (there and in the `More for …` sheet), `How to do it`,
  and `All exercises` on Progress → Lifts
- `Finished on your watch`, Today's region after a Finish on the wrist, with
  its link `See how it went`
- the companion screen, present only while the watch logs: `On your watch`
  (the bar's text, and the station's region, which reads `Coming up` or
  `Done` when another station is picked), `Log on this phone`, the timer
  `Rest on your watch`, the regions `This session` and `Up next`, `Setup notes
  for <Exercise>`, `Details for <Exercise>`, `Back to the watch's exercise`,
  and `Readiness low` / `normal` / `high` with `aria-pressed` in the group `How
  is today going?`

`Add exercise` names exactly one control at a time: the empty state owns it
until there is a session, then the strip's `+` does. Two controls under one name
are ambiguous to a screen reader and resolve strictly in Playwright, so the
strip renders nothing at all when the session is empty.

**`innerText` respects CSS `text-transform`.** Display type is upper-cased by
CSS — headings, exercise names, buttons, labels — and innerText sees the
capitals, so a check for `/Resting/` can never match and passes whatever
happened. Two assertions sat there doing nothing before this was noticed. Match
case-insensitively, or read accessible names, which come from the DOM text.

When a bug is found by driving the app, add the regression test at the lowest
layer that can catch it.

## Conventions

- Commit after every working slice.
- `src/domain/` is pure: no Dexie import, no React, no I/O. That is what makes it
  testable, and the counting rules are exactly what needs testing.
- Beginner and Pro are one data model with two levels of interface density. Do
  not build two apps. Unused fields are stored null, so switching modes never
  loses data and never migrates anything.
