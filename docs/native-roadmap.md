# GymGo on iPhone and Apple Watch: roadmap

Author: Liam Daly
Date: 7 October 2026
Status: Phases 0, 1, 4 and 5 built and on the devices; parts of 2, 3, 6 and 7
built. Build 12 is on TestFlight (24 October 2026); build 13 is ready to
archive (11 December 2026). **Read "Where things stand"
below first.** Decisions are recorded at the end.
Builds on: `docs/build-brief.md` (version 4) and `CLAUDE.md`
Step-by-step guide for doing it: `docs/ios-guide.md`

## Where things stand (15 October 2026)

**For a new chat: read this section, then `CLAUDE.md`, then
`docs/watch-protocol.md` (the phone ⇄ watch contract). The step-by-step for
the Mac and the devices is `docs/ios-guide.md`.**

**Branches.** Work happens on `dev`. Builds 3 to 12 were archived and
uploaded by Liam from `dev` on the Mac. `main` is still at 20813b3 (build 2's
setup, 10 October), 150 commits behind `dev` on 15 October, and no iPhone
build comes from it yet. There are no pull requests: `dev` is merged into
`main` by hand, and only when Liam says yes. Before the first merge, check
which branch Vercel deploys: Vercel → Project → Settings → Git → Production
Branch. `docs/deploy.md` says pushes to `main` deploy production, but the
project was set up when GitHub's default branch was
`claude/markdown-instructions-review-e0rk5v`, and the repo cannot say which
branch it uses. The `r2*`, `b7*` and `worktree-wf_*` branches and the folders
under `.claude/worktrees/` are left over from finished rounds, merged into
`dev`, and safe to remove (`git branch --no-merged dev` lists any that are
not).

**Backup.** The TestFlight app has been signed in to the Supabase backup
since build 2 (10 October; Liam: "the vibrations and supabase are now
working"), so what is logged in it is backed up. Whether all of the
website's history is in it (guide 7.5) has not been confirmed.

**Tests, 15 October:** 950 Vitest tests in 60 files, 275 Swift tests in
GymGoKit, and 18 browser suites (about 4,400 lines of Playwright). The
commands to run before a build are in `CLAUDE.md`, "Shipping a build".

### Builds sent to TestFlight

| Build | Date | What it was |
|---|---|---|
| 1 | 10 Oct | The first iPhone build. Shipped without the Supabase keys (the bundle predated `.env.local`) and with no haptics (a plugin bug) |
| 2 | 10 Oct | Keys in, haptics through impact taps |
| 3 | 10 Oct | The side-lateral estimate fix and "first time on" wording. Liam: "pretty much the same as the Vercel app" (decision 12) |
| 4 | 14 Oct | The first watch app: the link, the list, logging on the wrist. Feedback recorded below ("Feedback from build 4") |
| 5 | 14 Oct | **Refused by App Store Connect**: `audio` was under `WKBackgroundModes` (ITMS-90362). Fixed and resent as build 6 |
| 6 | 14 Oct | Round 2, everything from build 4's feedback: Health workout with heart rate and calories, strong haptics, the new set screen, the watch's home pages and Start on the wrist, the phone as the companion, Finish and Discard both ways, then two review-and-fix rounds. Liam: the watch app is "actually amazing" |
| 7 | 15 Oct | **Refused**: an App Intent's description contained "Apple" (ITMS-90626). Fixed and resent as build 8 |
| 8 | 15 Oct | Build 7's features (`docs/build7-plan.md`): why this number and last time on the wrist, the step-down when reps fall short, skip / jump / Done with this lift on the wrist, the Action button (start, log, skip, resume) with Pause and Siri, 5 s Undo, the "Done." poster after a wrist finish, watch face complications, the iPhone Lock Screen / Dynamic Island countdown (Live Activity). Uploaded; **waiting for Liam's device test** (guide 9.9) |
| 9 | 21 Oct | The black screen after unlocking mid-session fixed: the app reloads itself when iOS ends the web view's storage process, and a Recovery screen replaces any dead page. The Pro tour. Uploaded; **waiting for Liam's device test** (guide 9.10) |
| 10 | 21 Oct | The four picked ideas: readiness before Start and effort after it on the watch, with the effort score in Health; a lift stuck for three sessions named with a way out, stalled accessories rotating at a block's end and a stalled main lift able to change version; training-day reminders with a streak nudge. Uploaded; **waiting for Liam's device test** (guide 9.11 and 9.12) |
| 11 | 21 Oct | Holiday mode, Liam's idea: set ahead on Plan, it pauses the block over the days away; Today, the calendar and the watch say so, reminders stay quiet and the streak is kept; the first session back after two weeks or more starts 10% lighter. Uploaded; **waiting for Liam's device test** (guide 9.13) |
| 12 | 24 Oct | Reps in reserve on the watch, Liam's ask: after a lift's last set the rest asks "Reps left" 0 to 4, the answer goes to that set's RIR, and the engine reads a rating on the last set on its own. Uploaded; **waiting for Liam's device test** (guide 9.14) |

TestFlight builds expire 90 days after upload: build 12 around 22 January
2027. Xcode Cloud (Phase 2) is what keeps a build alive without the Mac.

### The phases

| Phase | State |
|---|---|
| 0 | Done (9–10 Oct) |
| 1 | Done: the Capacitor shell, on the phone since build 1; the trial passed (decision 12) |
| 2 | TestFlight by hand works (builds 1–12, archived from `dev`), and the app has been signed in to the backup since build 2. **Not done:** Xcode Cloud, confirming the website's history is all in the app (guide 7.5), retiring Vercel |
| 3 | **Partly.** The Lock Screen and Dynamic Island countdown exists for sessions the **watch** runs (driven natively from its reports). **Not done:** rest notifications and a countdown for a rest the **phone** logs with no watch |
| 4 | Done for round 2: the watch runs the session and records it to Health, on the devices since build 6. Build 7's features (shipped as build 8: the Action button, Pause, Undo, complications) wait on Liam's device test (guide 9.9) |
| 5 | Done: the companion screen, sessions started from either device |
| 6 | **Partly.** The watch saves the workouts it records to Health and Fitness, with heart rate and calories. **Not done:** saving a workout the phone logs with no watch, and reading body weight (or anything else) from Health on the phone |
| 7 | **Partly.** Watch face complications and the Smart Stack, shipped in build 8 and waiting on the device test (guide 9.9). **Not done:** iPhone home-screen and Lock Screen widgets |

### What is next

1. **Liam's device results for builds 8 to 12** (guide 9.9 to 9.14).
   Several things could only be proved on the Ultra 2 and the iPhone: the
   Action button's next action, Pause with Action + side, the Live Activity
   updating from the background and starting through HealthKit mirroring
   with the phone locked, complications on a real face, haptics wrist-down
   while paused, and, for build 9, that unlocking mid-session never leaves a
   black screen (`CLAUDE.md`, "A locked phone can take the database away
   mid-session") and the Pro tour; for build 10, the readiness figures
   against Health's, the effort score in Fitness, the readiness rows on a
   40mm watch, a reminder's tap opening Today, and the reminder swap when a
   session starts on the watch with the phone locked; for build 11, the
   holiday on the watch's Today page, its complication and the Action
   button, and no reminder on a day away; for build 12, that a quick tap
   on the "Reps left" chips registers, the question on a superset, and the
   answer reaching the phone. Fix whatever they show first.
2. **Build 10**: the four ideas Liam picked on 20 October, built in three
   sessions on 21 October and merged into `dev` together:
   - readiness before Start and effort after it on the watch, with last
     night's sleep, HRV and resting heart rate beside it and the effort
     score in Health (`CLAUDE.md`, "Readiness before Start, and effort after
     it"; decisions 25–28; guide 9.12);
   - a lift stuck for three sessions says so and offers a way out, a
     stalled accessory rotates at a block's end, and a stalled main lift can
     become another version of itself, off until switched on (`CLAUDE.md`,
     "A lift stuck for three sessions says so, and offers a way out");
   - training-day reminders that follow the rolled-forward schedule, with a
     streak nudge (`CLAUDE.md`, "Training-day reminders"; guide 9.11). They
     add a Capacitor plugin, so `npm install` and `npm run ios` come first.

   Every check under "Shipping a build" in `CLAUDE.md` passed on the
   merged code, and Liam uploaded it on 21 October. The device test lists
   are guide 9.11 and 9.12.
3. **Holiday mode**, Liam's idea, built and checked on 21 October: the
   block pauses over the days away, Today and the watch say so,
   reminders stay quiet, the streak is kept, and the first session back
   after two weeks or more starts 10% lighter (`CLAUDE.md`, "A holiday
   pauses the block"). The device test list is guide 9.13.

   It is build 11. Liam said to merge it into `dev` on 21 October, every
   check under "Shipping a build" in `CLAUDE.md` passed on the merged code,
   and Liam uploaded it the same day.
4. **Reps in reserve on the watch**, Liam's ask, built and checked on 24
   October: after a lift's last set the rest asks "Reps left", and the
   answer goes to `sets.rir` (`CLAUDE.md`, "Reps in reserve on the wrist";
   decisions 29 to 31). It is build 12. Liam said to merge it into `dev` on
   24 October, every check under "Shipping a build" in `CLAUDE.md` passed
   on the merged code, and Liam uploaded it the same day. The device test
   list is guide 9.14.
5. Xcode Cloud (Phase 2, guide 7.4), before build 12 expires.
6. Candidates Liam has seen and chosen to wait on: the rest of the smart
   coaching ideas (`docs/backlog.md`, 14 October), the rest of
   `docs/feature-ideas.md` (iPhone widgets, the session's heart rate on the
   phone, notes, the weekly recap and others), Phase 3's phone-only rest
   alerts, Phase 6's body weight from Health.
7. One review finding deliberately deferred, and the older gym notes:
   `docs/backlog.md`.
8. **Exercise animations**, Liam's ask, built and checked on 11 December
   2026 (with `main`'s keepalive fix of 8 December merged in, which `dev`
   did not have): every exercise in the library is
   drawn being performed (`CLAUDE.md`, "Every exercise is drawn being
   performed"), a lift's screen leads with it and the dataset's own steps,
   the charting library loads with the first chart instead of at launch, a
   new install can reach the library, a lift a routine holds twice keeps
   each of its rep ranges, and `test:rewards` no longer fails at night. All of it is in the web code, so it reaches the iPhone app through
   `npm run ios`; the watch is unchanged.

   It is build 13. Liam said to merge it into `dev` on 11 December, and
   every check under "Shipping a build" in `CLAUDE.md` passed on that code.
   It waits for Liam to archive and upload it; the device test list is
   guide 9.15.
9. **No redesign.** Liam asked on 11 December 2026 for a redesign of the
   whole interface ("bespoke, custom and beautiful"), with a wider bug hunt,
   and on 15 December said to forget the redesign (decision 32). No draft
   had been made and nothing in the app had changed, so "Bold" stays as it
   is. Do not draft, plan or bring up a redesign unless Liam asks for one
   again. The bug hunt was not mentioned on 15 December: ask Liam whether it
   is still wanted before starting one.

### Waiting on Liam

- Archiving and uploading build 13 (guide 7.3), the exercise animations,
  then its device test (guide 9.15).
- The device tests for builds 8 to 12 (guide 9.9 to 9.14).
- Whether the wider bug hunt asked for with the redesign on 11 December is
  still wanted. The redesign itself is dropped (What is next, item 9).
- Whether the watch's Today page keeps the "How's today?" label above the
  readiness buttons, which makes the session's name shrink to fit, or
  drops it to give the name its full size.
- The Xcode Cloud clicks (guide 7.4), before build 12 expires.
- Confirming the website's history is all in the app (guide 7.5), and then
  retiring the website (7.6).
- A yes to merging `dev` into `main`, once Vercel's production branch has
  been checked (see "Branches" above).
- Which lifts the previous-performance line does not recognise, and whether
  history should carry across a lift family (backlog note 1).
- Whether a block's change of exercises is variety enough (backlog note 4).
- Whether the keyboard should rise by itself on the three screens that use
  `autoFocus` (1.4, guide 6.8). No answer was recorded, so all three still
  do.

### How the work has been done

Each round has followed the same shape, and it has worked: research checked
against the local SDKs (Xcode 27.0's watchOS and iOS 27 SDKs, with deployment
targets at 26.0) → a contract landed first on `dev` (shapes in TypeScript and
Swift, fixtures, `docs/watch-protocol.md`) → builders in parallel git
worktrees with strict file ownership → an independent check of each branch →
a multi-angle review with skeptics → fixes → every test and the Xcode builds
(the commands are in `CLAUDE.md`, "Shipping a build") → `npm run ios` → Liam
archives from `dev`. Release rules learned the hard way are in
`CLAUDE.md` ("The iPhone app") and the guide's Part 12.

## The short version

- **The iPhone app is the web app we already have, running inside a thin
  native shell (Capacitor).** It runs the same React code, the same Dexie
  database and the same screens, so it is identical because it is the same
  code. Nothing gets rewritten.
- **The watch app is written in Swift (SwiftUI).** watchOS has no web view, so
  no web app can run on a watch. It runs the session: the set in hand, the
  weight and reps, Done (including from the Ultra's Action button), the rest
  and the record flash, and it can start a session. Everything it logs goes to
  the phone, which stays the single source of truth. During a session the
  phone is the companion you pick up between stations: the session list,
  setup notes, swaps and what is coming. It does not log sets while the watch
  runs the session.
- **Personal use means TestFlight internal testing.** You are the only tester.
  There is no App Store listing and no App Review, and nobody else can install
  it. A build lasts 90 days, so a scheduled rebuild keeps it alive.
- **The work happens in a Claude Code session on your Mac,** because only a
  Mac can run Xcode. The guide covers moving this cloud chat across.

## Where this starts from

What existed on 7 October 2026, from reading the repo (see "Where things
stand" for now):

- About 19,600 lines of TypeScript, 8,600 lines of unit tests (676 tests, all
  passing) and 17 browser suites (about 3,700 lines of Playwright, keyed on
  accessible names).
- There are 21 routes and 3 tabs, plus a full-screen workout area with the set
  in hand, the station strip, its sheets and the rest takeover. There is one
  Recharts chart; the other charts are hand-drawn SVG and CSS.
- The rules are the product: counting, records, the schedule and roll-forward,
  progression, rotation, rewards and supersets. Each one lives in exactly one
  place in `src/domain/`, and each is tested in both directions.
- `HashRouter`, every asset bundled (fonts, 345 exercise photos, the seed), no
  `fetch` outside `src/sync/`. This already behaves like an app packaged with
  everything it needs, which is what makes the wrap cheap.
- **The GitHub repo is public, and it had no `main` branch** until Phase 0
  made one, with `dev`, from `claude/wonderful-galileo-6td7bh` on 10 October
  2026. The default branch on GitHub is switched to `main` by hand (guide
  5.2). Public is fine as long as no secret is ever committed (`.env.local`
  is already gitignored).

## The decision: wrap the web app, write the watch app

| | Capacitor shell (chosen) | React Native | SwiftUI rewrite |
|---|---|---|---|
| iPhone screens identical | Yes, it is the same code | No, every screen redrawn | No, every screen redrawn |
| Domain rules reused | All of them, unchanged | Most, the TS can be shared | None, all ported to Swift |
| Existing tests still prove the app | Yes | Domain only | No |
| Two copies of every rule to keep in step | No | No | Yes, forever |
| Watch app | SwiftUI | SwiftUI | SwiftUI |
| Size of the job | Weeks | Months | Many months |

A rewrite would also break the promise the project is built on: a rule lives
in one place. With a Swift copy of the schedule, the progression engine and
the counting rules, every future change would have to be made twice and
checked twice, and "identical" would slip a little with every release.

Capacitor runs the bundle in WKWebView, which is the same WebKit engine that
runs the home-screen app now. So the look, the fonts, the gestures and the
type all carry across as they are.

## The setup

- **Mac:** Apple silicon with Xcode 27.
- **iPhone 14 Pro** (Dynamic Island, no Action button) and **Apple Watch
  Ultra 2** (Action button, double tap), both on 26.6.x today.
- **Minimum versions: iOS 26.0 and watchOS 26.0.** The app runs on what the
  devices have now and keeps working when they move to 27. Xcode 27 builds
  for both, and Apple's current documentation describes Xcode 27's screens,
  so the help pages match what you see. APIs new in 27 (such as HealthKit's
  limited-history check) sit behind availability checks.
- **Devices in Xcode 27** are managed in Device Hub, which replaced the
  Simulator app and the Devices window. While the iPhone is on iOS 26 it is
  paired by cable, and it has to stay plugged in to run the watch app. On iOS
  and watchOS 27 the watch pairs with the Mac directly over Wi-Fi, which Apple
  calls more reliable, so updating both devices before Phase 4 is worth
  considering. Each OS update means pairing again.
- **Toolchain:** Node 24 LTS (the project needs at least 22.12, and never 23),
  Capacitor 8.5 with Swift Package Manager (no CocoaPods).
- **Where Claude works:** a local Claude Code session in `~/Developer/GymGo`
  on the Mac. It builds with `xcodebuild`, drives the simulators and reads the
  errors itself. You do the few things only a person can do: your Apple ID,
  your devices' screens, Apple's websites, and approving what Claude asks to
  run. Xcode 27 can also hand Claude its own build tools (the Xcode MCP bridge).

## Phases at a glance

| Phase | What you get | Size |
|---|---|---|
| 0 | The repo works on the Mac, a `main` branch, the brief updated (**done**) | S |
| 1 | GymGo on your iPhone as a real app, identical (**done**) | L |
| 2 | TestFlight and Xcode Cloud; history moved across; Vercel retired (**TestFlight by hand done; the move across not confirmed; Xcode Cloud and retiring Vercel not**) | M |
| 3 | Rest alerts with the phone locked; the countdown on the Lock Screen and in the Dynamic Island. The phone-only fallback once the watch runs the session (**countdown for watch sessions done; phone-only not**) | M |
| 4 | The watch runs the session: the set, Done, the rest and the record on your wrist, Action button included, with the phone in your bag (**done; build 8's additions await the device test**) | L |
| 5 | The phone as the companion while the watch logs; a session started from either device (**done**) | L |
| 6 | Apple Health: every workout saved, body weight read (**the watch's workouts saved; phone-only workouts and body weight not**) | M |
| 7 | Extras: complications and the Smart Stack (**done on the watch; iPhone widgets not**) | M |

Sizes are rough: S is an evening, M is a few evenings, L is a week or more of
evenings.

## Phase 0: Groundwork (S)

1. **Make the repo work on a Mac.** Three things found while checking it:
   - All 17 browser suites hard-code a Linux Chromium path
     (`/opt/pw-browsers/...`), so none of them launch on a Mac. Fall back to
     Playwright's own browser when that path is missing (`npx playwright
     install chromium`).
   - One unit test (`src/db/plans.test.ts`, "stamps the block, week and
     session") started its block "a week ago". Week 1 holds only the sessions
     on or after the start, so on a Thursday, Friday or Saturday it had no
     week-1 slot for the routine it starts and failed at any hour; the
     midnight failure first seen was the same test across a clock change. It
     now starts the block on its own first training day, built on the local
     calendar at noon.
   - CLAUDE.md's description of the suites' ports was out of date: two suites
     defaulted to 5180, and `test:offline` reads `PREVIEW_URL` and starts
     no server. The two now default to 5185 with the rest, and CLAUDE.md says
     what each suite expects.
2. **`main` and `dev` branches.** Push the roadmap branch to `main` and to
   `dev`, and make `main` the default branch on GitHub. `main` means "what is
   on the phone": Xcode Cloud builds every change to it. Day-to-day work
   happens on `dev` and is merged into `main` when a change is ready for the
   phone, so a burst of commits doesn't become a burst of builds. Vercel keeps
   deploying from its own branch until it is retired, so the home-screen app
   is untouched in the meantime.
   *Status, 15 October 2026:* until Xcode Cloud exists, builds are archived
   by hand from `dev`, and `main` has not moved since build 2. Which branch
   Vercel deploys is not known from the repo; check Vercel → Project →
   Settings → Git → Production Branch before the first merge into `main`
   ("Where things stand").
3. **Brief version 4.** The brief currently says "No feature that requires an
   app store submission or a paid developer account", and lists the Apple
   Watch as out of scope. Replace the store rule with "Distributed by
   TestFlight to my own devices only; never listed on the App Store." Move the
   Apple Watch out of "Out of scope", and rewrite "Known limits": the watch,
   Apple Health and background timers are all possible in a native app.
4. **CLAUDE.md** gains the rules in "Rules drafted for CLAUDE.md" below, as
   each phase lands.
5. **Apple's agreements.** Apple updated the Developer Program License
   Agreement on 18 August 2026. Accept it at developer.apple.com/account,
   and anything pending in App Store Connect under Business, or the first
   upload fails with "PLA Update available".

Done when: `npm test` and the browser suites pass on the Mac, `main` exists
and is the default, and the brief and CLAUDE.md say what is being built.

## Phase 1: GymGo on the iPhone, identical (L)

### 1.1 Add the shell

- Install Capacitor 8.5 (`@capacitor/core`, `@capacitor/ios`, and
  `@capacitor/cli` as a dev dependency), all on the same version.
- `npx cap init GymGo com.liamdaly.gymgo --web-dir dist`. The `--web-dir`
  matters: run without a terminal attached, which is how Claude runs
  commands, the CLI otherwise picks `www`.
- `capacitor.config.ts`: background `#0c0c0b` (unset, the web view is white
  and flashes on launch and overscroll), `ios.contentInset: 'never'` (the
  default; the app's safe-area CSS does the work, as it does now),
  `ios.allowsLinkPreview: false`, and a dark status bar through the core
  `SystemBars` plugin (`style: 'DARK'` means light text on a dark ground).
  Capacitor's config docs call that option Android-only, though the 8.5.3 iOS
  source reads it; if the status bar stays dark on dark, use
  `@capacitor/status-bar` with `Style.Dark` instead.
  Never set `server.url`, which is for live reload only.
- Build the web app, then `npx cap add ios` once. That creates `ios/App/`
  with `App.xcodeproj`, the Swift Package `CapApp-SPM` and a UIScene
  `SceneDelegate.swift`. Commit `ios/`; its own `.gitignore` already leaves
  out the generated parts. Never delete it to add it again.
- In Xcode: Display Name "GymGo", iPhone only, **portrait only** (the
  template allows landscape), minimum iOS 26.0.
- **Launch screen and icon.** The template launches on Capacitor's own logo
  on a white background. Replace both: a near-black launch screen, and a
  1024 × 1024 app icon made from `assets/icon-apple.svg` (add it to
  `scripts/build-icons.ts`).
- **Privacy manifest.** Using `@capacitor/preferences` and
  `@capacitor/filesystem` means adding `PrivacyInfo.xcprivacy` with their
  required reasons (UserDefaults `CA92.1`, file timestamps `C617.1`).

### 1.2 A native build

- `npm run build:ios` runs `vite build --mode ios`. In that mode
  `vite.config.ts` leaves out `VitePWA`. WKWebView does not run service
  workers in an app (Apple confirms it), and the app doesn't need one: every
  file ships inside the app, so it is offline by construction.
- `npm run ios` runs `build:ios`, then `npx cap sync ios`. Claude builds and
  installs from there with `xcodebuild`, or you press Run in Xcode.
- **Not `npx cap run ios`.** Xcode 27 replaced the Simulator app with Device
  Hub, and Capacitor's runner cannot find simulators until its fix ships
  (Capacitor issue 8620).
- **Never convert the project to Xcode 27.2's new JSON project format.**
  `cap sync` then stops updating the Swift packages without reporting an
  error (Capacitor issue 8607). Keep `App.xcodeproj/project.pbxproj`.
- The web build is untouched until the website is retired.

### 1.3 `src/platform/`: the only place that knows it is in an app

Each capability gets one small module with a web fallback, so the browser
suites and the website keep working unchanged:

| Today | File | In the app |
|---|---|---|
| Screen Wake Lock | `src/hooks/useWakeLock.ts` | `@capacitor-community/keep-awake` 8.x (or a ten-line local plugin; on iOS it only sets `isIdleTimerDisabled`), on for the whole `WorkoutShell` as now |
| `navigator.vibrate` | `src/lib/feedback.ts:66` | `@capacitor/haptics`. Safari has no vibration API, so the Vibrate toggle has never done anything on your iPhone. In the app it works, and its hint ("Ignored on iOS Safari…") changes to match |
| Web Audio tones | `src/lib/feedback.ts` | Kept as they are. The app sets its audio session to mix with other audio, so the rest beep plays over your music instead of stopping it |
| `<a download>` export | `src/db/backup.ts:134` | That does nothing inside a web view. Write the file with `@capacitor/filesystem` and open the share sheet (`@capacitor/share`): Save to Files, AirDrop or Mail |
| `<input type="file">` import | `src/features/settings/SettingsScreen.tsx:169` | Already opens the Files picker in WKWebView. Test it |
| `visibilitychange` (5 listeners) | wake lock, elapsed clock, `useToday`, rest timer, sync | Fires in WKWebView too. Check all five, and back them with `@capacitor/app`'s resume event if any misbehave |

**Local plugins** (the watch bridge, the Live Activity, HealthKit) are Swift
classes in the app target. With Capacitor 8.5's UIScene template they are
registered from a `CAPBridgeViewController` subclass that
`SceneDelegate.swift` creates; the storyboard method in older guides no longer
applies.

**Leave `@capacitor/keyboard` out.** It hides the bar above the keyboard by
default, and that bar holds the Done key: the weight and reps keypads have no
return key, so there would be no way to close the keyboard. It also replaces
WKWebView's own Safari-like keyboard handling. Add it only if testing shows a
problem, with `resize: 'none'` and the bar switched back on.

A boundary test, in the same style as `scripts/boundaries.test.ts`: only
`src/platform/` imports `@capacitor/*`; `src/domain/` never imports
`src/platform/`; and the workout screens still never import `@/sync`.

### 1.4 Parity pass, side by side with the home-screen app

Go through every route and overlay in the app, on the phone, next to the
current home-screen app:

- **Status bar:** light text over the near-black ground.
- **Launch:** no white flash and no Capacitor logo.
- **Safe areas:** the 12 `env(safe-area-inset-*)` uses: the tab bar, resume
  bar, sheets, toast, done bar and the rest takeover, around the Dynamic
  Island.
- **Keyboard:** the set-in-hand fields, the number fields in sheets, and the
  sign-in form (typed in, but Sign in not pressed until Phase 2). The Done bar
  should not jump.
- **Focus:** Capacitor lets `autoFocus` raise the keyboard without a tap,
  which Safari does not. Three screens use it
  (`src/features/gyms/GymsScreen.tsx:97`,
  `src/features/exercises/ExercisePicker.tsx:44`,
  `src/features/plan/PlanScreen.tsx:216`). Decide on the phone whether each
  should keep it. *Status, 15 October 2026: no decision recorded; all three
  still use it.*
- **Scrolling and touch:** rubber-banding (the body already sets
  `overscroll-behavior-y: none`), the calendar swipe, and the tap-to-skip on
  the rest clock.
- **Type:** every input is at least 16px, so focusing one never zooms.
- **Offline:** aeroplane mode from a cold start. Fonts, photos and the seed
  all load from inside the app.

### 1.5 Keep the data safe

This is the one place where the native app is weaker by default. Capacitor's
storage guide says iOS can reclaim a web view's IndexedDB and localStorage
when the phone runs low on space. The home-screen app has a version of the
same risk already (the brief's "iOS can evict local browser storage"). Three
layers of protection:

1. **The Supabase backup, unchanged.** A wiped app restores everything on the
   next sign-in.
2. **A snapshot on the phone itself.** After every Finish, and once a day,
   write the same JSON as "Export everything" into the app's Documents folder
   with `@capacitor/filesystem`, and keep the last seven. iOS does not reclaim
   those files. They go into the iPhone's iCloud backup, and with
   `UIFileSharingEnabled` and `LSSupportsOpeningDocumentsInPlace` they show in
   Files under On My iPhone → GymGo.
3. **Restore on an empty launch.** If the database is empty but a snapshot
   exists, offer to restore it. `importFromJson` already does the work, and it
   queues every row for backup. **Wipe and reseed deletes the snapshots too**,
   so a deliberate wipe (such as Phase 2's) is never offered back.

Also move the small localStorage keys that matter onto `@capacitor/preferences`,
which iOS does not reclaim:

- the Supabase session;
- the backup ledger (`gymgo.backup.*`);
- the plan builder's choices (`gymgo.builder`);
- the once-per-phone flags (`gymgo.once.*`).

The once-per-phone flags matter most. If localStorage were cleared while the
database survived, `clearGeneratedRests` would run a second time and could
clear a 3:00 rest you typed in yourself, then back that up, which CLAUDE.md
says must never happen. The running rest (`gymgo.rest`) can stay where it is,
because it is throwaway by design.

### 1.6 First install

Claude builds; you pick your team in Xcode, connect the iPhone and press Run
(the guide walks through it). The first run also registers the bundle ID and
the phone with your developer account.

**While testing, stay signed out of backup,** or test workouts would be
uploaded into your real history. Phase 2 wipes the test data before the first
sign-in.

**Done when:**

- A full planned session logs in aeroplane mode on the app: the rest timer,
  the screen staying on, the plate diagram, a record flash with its sound and
  a buzz.
- Killing the app mid-rest and reopening it brings the rest back (the
  existing behaviour).
- Every route and overlay matches the home-screen app side by side.
- Export opens the share sheet, and importing from Files restores.
- `npm test` and all 17 browser suites still pass.

## Phase 2: TestFlight, Xcode Cloud, moving across, retiring Vercel (M)

> **Status, 21 October 2026.** Steps 1–3 and 5 are done: builds 1 to 10 were
> uploaded by hand, 3 to 10 archived from `dev`. Steps 4 (Xcode Cloud) and 8
> (retiring Vercel) are not. Step 7 is half done: the app has been signed in
> to the backup since build 2, but nobody has checked that all of the
> website's history is in it.

1. **Info.plist:** `ITSAppUsesNonExemptEncryption` = `NO`. The app only uses
   HTTPS, which is exempt. Without it, every build waits in "Missing
   Compliance" until the questions are answered.
2. **App Store Connect record.** Name must be unique across the whole store
   even for an app that is never released, so "GymGo" may be taken; a variant
   works, and the name under the icon stays "GymGo". Bundle ID
   `com.liamdaly.gymgo` (permanent after the first upload), SKU of your
   choosing. Then an internal testing group with only you in it.
3. **First upload by hand** from Xcode (Archive, then Distribute App,
   TestFlight Internal Only), to prove the record, signing and TestFlight
   work before automating anything.
4. **Xcode Cloud** (25 compute hours a month come with your membership):
   - `ios/App/ci_scripts/ci_post_clone.sh` (executable, `#!/bin/sh`) installs
     Node with Homebrew, then runs `npm ci`, `npm test`, `npm run build:ios`
     and `npx cap sync ios`. It runs before Xcode resolves Swift packages,
     which is exactly when it has to, because `CapApp-SPM` points into
     `node_modules`.
   - `Package.resolved`, the shared scheme and Xcode Cloud's
     `xcshareddata/xcodecloud/manifest.json` are committed; Xcode Cloud will
     not resolve packages on its own.
   - Xcode Cloud counts build numbers from 1, so before its first build the
     next build number is set (App Store Connect, Xcode Cloud settings) above
     the one uploaded by hand.
   - The Supabase URL and publishable (anon) key are workflow environment
     variables. Never the secret or service-role key.
   - Start conditions: changes to `main`, a **weekly** schedule (so a quiet
     spell never lets the 90-day expiry lock you out), and manual.
   - Archive action set to TestFlight (Internal Testing Only), with a
     TestFlight Internal Testing post-action that adds your group. The
     group's own automatic distribution does not pick up Xcode Cloud builds,
     so the first cloud build is checked by hand.
   - The alternative is GitHub Actions: free on a public repo, but signing
     is harder to set up, so Xcode Cloud stays the choice.
5. **TestFlight on the phone**, with automatic updates on. Installing from
   TestFlight replaces the Xcode-installed copy and keeps its data.
6. **Update speed.** A push now reaches the phone in about 20 to 40 minutes
   (build plus processing), instead of at the next launch.
7. **Move your history across.** The new app cannot see the home-screen
   app's data: it lives at a different origin, in a different sandbox.
   - In the home-screen app: Back up now, until it reads "Backed up", and
     Export everything as JSON. Keep the file.
   - Save your Supabase password in the Passwords app first. The save
     prompt may not appear inside the app.
   - In the new app: **wipe the test data first** (Settings, Wipe and reseed),
     then sign in. Its first round restores before it uploads anything (step
     1 of `syncNow`). Without the wipe, the test sessions from Phase 1 would
     be uploaded into your history.
   - When the new app reads "Backed up", check that Settings → On this device
     shows the same Exercises, Workouts and Sets in both apps.
   - The plan builder's choices (`gymgo.builder`: time, experience,
     priorities, lifts to avoid) live in the old app's localStorage, not in
     the backup or the export, so they are set again by hand. The end of a
     block reads Lifts to avoid, so this matters.
8. **Retire Vercel**, after at least one real session in the new app:
   - remove the home-screen icon;
   - delete the Vercel project;
   - delete `vercel.json`, rewrite `docs/deploy.md`, and correct the Vercel
     mentions in README, `supabase/README.md`, CLAUDE.md, the brief and
     `.env.local.example`;
   - the PWA plugin, `test:offline` and the PWA icons can go too, or stay as
     a web build for development (decide then);
   - **keep** `.github/workflows/keepalive.yml`. It keeps Supabase awake and
     has nothing to do with Vercel. GitHub switches scheduled workflows off
     in a public repo after 60 days without a commit, so check it every
     couple of months.

**Done when:** a push to `main` reaches your phone through TestFlight without
you touching the Mac, every count matches the old app, and Vercel is gone.

## Phase 3: Rest alerts when locked, the Lock Screen countdown (M)

> **Status, 15 October 2026: built differently.** The countdown exists only
> for sessions the watch runs, driven natively from the watch's reports
> (decision 23; `docs/watch-protocol.md`, "The Live Activity on the iPhone").
> Its target is GymGo Live ActivityExtension, bundle ID
> `com.liamdaly.gymgo.GymGo-Live-Activity`, with no App Group and no Time
> Sensitive Notifications capability. Items 1 and 3, and a countdown for a
> rest the phone logs with no watch, are not built.

The screens don't change. Each item fixes a limit the brief had to accept.
All of it is the **phone-only fallback**: once the watch runs the session
(Phase 4) the watch gives the rest cue, and these stand down for the session.

1. **Rest alerts with the phone locked.** When Done starts a rest, schedule a
   time-sensitive local notification for the rest's end time (the App target
   needs the Time Sensitive Notifications capability, added before the first
   permission prompt). Move it on ±30s, and cancel it on Skip, on a drop, on
   Finish and on Discard. While the app is open the in-app tone plays
   instead, so you never get both. With the phone locked and the watch on
   your wrist, iOS shows the notification on the watch, so you get a tap on
   the wrist before any watch code exists.
2. **A Live Activity: the rest on the Lock Screen and in the Dynamic Island.**
   - A widget extension target (`com.liamdaly.gymgo.restactivity`) with
     "Include Live Activity", and `NSSupportsLiveActivities` on the app. No
     push notifications needed.
   - A Live Activity can only be **started** while the app is open, so it
     starts with the workout and each Done updates it with the new rest's end
     time. `Text(timerInterval:)` counts down on its own with nothing
     running.
   - It lasts up to 8 hours, which covers any session; Finish and Discard end
     it.
   - It also appears on the watch's Smart Stack automatically (watchOS 11
     and later), so it should have a small watch layout.
   - The App Group `group.com.liamdaly.gymgo` is shared by the app and the
     widget. It does not reach the watch, which is a separate device.
   - Keep the app and the widget extension on the same minimum iOS, or
     Capacitor's `CapApp-SPM` can quietly change its platform version on the
     next sync.
3. **Optional: a home screen widget** showing the next session, from a
   snapshot the app writes into the App Group whenever the schedule changes.

**One cue per rest.** Once the watch runs the session (Phase 4), the watch
gives the rest cue itself, so the phone stops scheduling its notification and
the Live Activity updates stop alerting. Otherwise both devices would buzz.

**Done when:** with the phone locked in your pocket and no watch on, the end
of a rest buzzes, and the Lock Screen and Dynamic Island show the countdown.

## Phase 4: The watch runs the session (L)

Decision 8: the watch is the logging surface from its first build. Phases 4
and 5 are one piece of work in two halves. This half puts the session on the
wrist; Phase 5 turns the phone into the companion and lets either device
start a session.

### 4.1 The hard fact this design follows

iOS freezes a web view's JavaScript when the app goes into the background,
and that is a WebKit limit, not a Capacitor one. The watch can wake the
phone app's native Swift code, but the React app and Dexie stay frozen until
you open the phone. So with the phone locked in a bag, the watch cannot ask
the phone what comes next, and the phone cannot write anything to Dexie.

Everything below follows from that: the phone works the session out in
advance, the watch walks the list, and what the watch logs waits in a native
inbox until the phone is next opened.

### 4.2 The pieces

- **A watchOS app target**, "Watch App for Existing iOS App", bundle ID
  `com.liamdaly.gymgo.watchkitapp`, minimum watchOS 26.0. One target, no
  extension. It does not run without the phone app installed.
- **`GymGoKit`, a Swift package** shared by phone and watch. It holds:
  - the snapshot and event types (`Codable`);
  - the Bold design tokens: ground, chalk, blue (`hot`) and muted;
  - the bundled Big Shoulders Display and Barlow fonts (OFL, as on the web).
  The watch is not the web app, but it should look like the same app:
  near-black, poster-sized chalk numbers and one blue highlight.
- **`WatchBridge`, a local Capacitor plugin** in the iPhone app:
  - starts the WatchConnectivity session at launch, in native code;
  - sends the latest snapshot (`updateApplicationContext`: newest wins);
  - receives events from the watch into an inbox file, even while the web
    view is frozen;
  - publishes whether the watch's workout session is running, which Phase 5
    reads.
- **`src/domain/watch.ts`** (pure, unit tested): `buildWatchSnapshot` turns the
  active workout into what the watch shows. See "The session snapshot" below.
- **`src/platform/watch.ts`:** watches the active workout and the rest, and
  sends a new snapshot whenever either changes; drains the inbox; holds the
  "watch session active" store.

**Swift settings for the new targets.** Xcode 27's new targets most likely
default to Swift 5 language mode with the main actor as the default
isolation (check each new target's Build Settings: Swift Language Version,
Default Actor Isolation). Keep that, but mark every WatchConnectivity and
HealthKit delegate method `nonisolated`: both frameworks call them on
background threads, which quietly misbehaves in Swift 5 mode and crashes in
Swift 6 mode. Copy the values out and hop to the main actor for the UI. The
watch app uses `WKApplicationDelegate`; `WKExtensionDelegate` is deprecated
in watchOS 27.

### 4.3 A workout session keeps the watch app on your wrist

Without one, a watch app drops into the background as soon as you lower your
wrist and stops running. Strength apps on the watch use an `HKWorkoutSession`
(`traditionalStrengthTraining`) for this:

- the app comes back on screen when you raise your wrist, and stays on the
  always-on display (the countdown keeps ticking at the lower rate);
- timers and haptics keep running;
- you get heart rate and elapsed time;
- if the watch app crashes, watchOS relaunches it and the session is
  recovered.

**The watch is the primary session, and the phone mirrors it.** That is
Apple's own advice when there is a watch app. Starting a workout on the phone
opens the watch app on its own (`startWatchApp(with:)`); the watch starts the
session and mirrors it to the phone (`startMirroringToCompanionDevice`),
which keeps the two in step. The phone's mirroring handler is set in native
launch code, because the web view may be frozen. With no watch, the phone runs
its own session (possible since iOS 26).

Capabilities: HealthKit on both targets, Background Modes on the watch
(Workout processing, plus Audio for the haptic), and Health usage strings on
both. Starting Apple's own Workout app during a GymGo session ends GymGo's,
because the watch runs one workout at a time.

### 4.4 What you can do on the wrist

- **The set in hand:** the exercise, "Set 2 of 4" (from `setOrdinals`) and
  the weight × reps, poster-sized, with the exercise's short setup note under
  it (decision 10) and the heart rate small under the clock.
- **Done** logs the set in hand, the way the phone's Done bar does
  ("Done · 102.5 × 6").
- **The Action button logs the set too.** While GymGo's workout is running,
  the app donates "log this set" as the Action button's next action, so one
  press means Done. You choose GymGo as the Action button's workout app once,
  in the watch's Settings. To be listed there at all, the watch app must adopt
  `StartWorkoutIntent` (in the watch app itself, not an extension), whose
  `perform()` has to start a workout session. In this phase a press with no
  session running starts the watch's session and says "Start the session on
  your iPhone"; Phase 5 lets the watch start the planned session itself.
  *Superseded by decision 21 and `docs/watch-protocol.md` ("The Action
  button, Pause and Siri"): a first press starts today's session when it is
  due today.*
  **Double tap** does the same as Done while the app is on screen.
- **The Digital Crown** moves the weight through the weights your gym can
  actually load: the same steps as the phone's steppers, from a ladder the
  snapshot carries. Tap the reps to put the Crown on reps.
- **The rest** starts after a set exactly where the phone would start one,
  including supersets (A1 straight into A2, rest after the pair): the
  countdown from the end time, "Up next", and "New record" in blue when there
  is one. **One firm tap on the wrist when it ends.** The watch counts down by
  itself, so this works with the phone locked. (A haptic briefly pauses
  heart-rate collection, which is why it is one tap and not a pattern.)
- **This session:** every station in order and how far along each is. Tap one
  to go there.
- **Finish** asks on the watch, then goes to the phone.

These stay on the phone: adding exercises, swaps, adding sets and child sets,
the warm-up generator and fixing a done set. Phase 5 gives them a screen of
their own while the watch logs.

From this phase the watch gives the rest cue whenever it runs the session, so
the phone's notification stands down (one cue per rest, Phase 3).

### 4.5 The session snapshot: the watch walks a list, the phone does the thinking

The phone sends the watch every set still to do, already in the order
`setInHand` walks them: warm-ups first, then working sets round by round
across a superset, with each child set straight after its parent. Each entry
carries:

- the set ID, exercise, station and label;
- the weight and reps to show, and where they came from (scheme, carried,
  suggestion, last time);
- the loadable-weight ladder for the Crown, and the unit ("kg", "kg each",
  "kg added");
- the rest after it, from `restSecondsFor`, the routine's override and
  `restsAfterSet`, worked out by simulating the round;
- the "Up next" lines, the short setup note, and the marks to beat for a
  record.

The snapshot is built in TypeScript from the existing rules, so they still
live in one place, and the watch only follows the list. The phone sends a new
snapshot every time it can, and that corrects anything the watch had to
estimate.

### 4.6 The three rules the watch needs for itself

*Status: three were planned here. As of build 8 there are five, with
`nextStation` and `upNextFor`, and carry forward includes the step-down; see
`CLAUDE.md` and `docs/watch-protocol.md`, "The watch's own rules".*

With the phone frozen, the watch has to work out three things on its own:

1. **Carry forward.** From the second set on, the placeholder is the set just
   done (`latestWorkingSet`). Warm-ups, drops and back-offs are never carried.
2. **The back-off target.** In a pyramid it comes from today's top set
   (`schemeTarget`): 10% lighter per step, rounded down through the ladder,
   two more reps.
3. **The record check.** It uses `marksBroken` against the marks in the
   snapshot: the heaviest top set, the best Epley estimate, and the most reps
   at 0kg. The same gate applies, so a first, a tie, a warm-up, a drop and a
   back-off never flash.

These are ported to Swift and held to the TypeScript by shared fixtures.
`npm run fixtures:watch` runs the TypeScript functions over a set of cases
and writes `fixtures/watch/*.json`. Vitest checks them, and an XCTest runs
the Swift port over the same files. If either side changes, the other side's
test fails.

### 4.7 Events and the inbox

- The watch writes each action to its own log first, so a crash or a relaunch
  mid-session keeps its place. The actions are: complete set X with W × R at
  time T, skip rest, and finish. *As built, the events are start, complete
  set, skip rest, finish (carrying the sets the phone has not confirmed) and
  discard: `docs/watch-protocol.md`, "Watch → phone: events".*
- Each event goes by `transferUserInfo` (queued, in order, delivered for
  certain), and by `sendMessage` as well when the phone is reachable, which
  is faster and wakes the phone app's native code. Every event carries its
  own UUID, so the copy that arrives second is dropped.
- On the phone, the native side writes events to the inbox; the React app
  drains it in order:
  - on launch and on resume, before anything else;
  - straight away if the app is already open.

  Each event goes through the same mutations as a tap. A completed set goes
  through `completeSetWith`, so `updated_at`, the outbox and the backup all
  work unchanged.
- **`completeSetWith` gains an optional `completedAt`,** so a set logged on
  the wrist at 18:42 is stamped 18:42, not when you next opened the phone.
  That matters because records (`recordSetIds`) and the early bird and night
  owl badges read those times.
- **The drain skips a set the phone has deleted.** `completeSetWith` checks
  only that the workout is unfinished, not that the set still exists, so the
  drain has to.
- **Finish on the phone drains the inbox first.** `finishWorkout` soft-deletes
  every unticked set, and a finished workout is immutable, so sets the watch
  logged but the phone had not yet applied would otherwise be lost.
- **If the same set is logged on both,** the later time wins. That is the
  same last-write-wins rule as everywhere else. From Phase 5 the phone does
  not log while the watch's session runs, so this covers the handover only.

**Testing reality:** watch installs from Xcode are slow, `transferUserInfo`
(which the inbox relies on) does not work in the Simulator, and workout
mirroring needs real devices. Screens are built in the Simulator; the link
with the phone, HealthKit and the workout session are tested on the real
devices; and day-to-day use comes from TestFlight.

**Done when:**

- You start a session on the phone and the watch app opens on its own.
- A whole session (a superset, a pyramid and a record) is logged on the watch,
  some of it with the Action button, with the phone locked in a bag. Each rest
  ends with one tap on the wrist and nothing from the phone.
- Opening the phone shows every set with the right times, the right records
  and the right session list, and it backs up.

## Phase 5: The phone as the companion, and a session from either device (L)

### 5.1 The phone does not log while the watch runs the session

Decision 8. The phone knows a watch session is running from its native side:
the watch mirrors its workout session to the phone (4.3), and `WatchBridge`
publishes that to the web app as a store in `src/platform/watch.ts`. While it
is active, the logging screen is in **companion mode**:

- **Shown:** the session list that `SessionSheet` holds today, promoted to
  the screen itself: every station in order, how far along each is, and where
  the watch is, in blue, kept live from the inbox while the app is open. The
  station in hand with its **setup notes** (which nothing reads during a set
  today) and the exercise's information. The exercise overflow: swap, move,
  add an exercise, remove, the warm-up generator. The set chips and
  `SetSheet`, to fix a set already logged. What is next in this session, and
  the sessions coming up from the schedule.
- **Not shown:** `SetInHand`, the Done bar, the steppers and the rest
  takeover. The rest is one line; the watch has the clock.
- **A change on the phone reaches the watch at once.** A swap or an added set
  sends a new snapshot: the phone is open, so its JavaScript is live.
- **Logging returns to the phone the moment there is no watch session:** the
  watch's session ended, the watch dropped, or there was never a watch. Same
  screen, same mutations, nothing duplicated. A flat battery never strands a
  session.
- One screen, two densities on one data model, as Beginner and Pro are. The
  companion mode reads the store; nothing under `src/features/` imports
  `@capacitor/*` for it, and with no watch the existing browser suites see
  the screen they always have.

### 5.2 A session from either device

Decision 9. Starting on the phone is unchanged, and the watch opens by itself
(4.3). Starting on the watch, with the phone in a locker:

- The phone sends ahead what Today would show (`currentSession` and the
  routine's outline, as a snapshot of a session not yet started) whenever the
  schedule changes, in the same application context as the live snapshot.
- The watch starts it with IDs it makes itself: the workout, its exercises
  and its sets. `StartWorkoutIntent` (4.4) does the same from the Action
  button.
- When the inbox drains, the phone replays the start through
  `startWorkoutFromRoutine` with those IDs, before any set event. The copy
  from the routine, `slotForRoutine` and `runningPlan` all run as they would
  for a tap, so the session is filed under the right block and week.
- **A start for a routine whose workout is already running today joins it**
  rather than opening a second one: the watch's sets are matched onto the
  running workout's sets by station and ordinal. The snapshot says when a
  workout is running, so this only happens when the two devices were out of
  touch. *As built (decision 15): no join. `replayWatchStart` writes the
  layout's rows; an empty workout open on the phone is discarded first, and
  one with sets is kept, so both stay open (`docs/watch-protocol.md`,
  `startWorkout`).*
- This touches the immutability copy and the schedule rules, so it is the
  riskiest item in the plan. It goes last in this phase, behind the companion
  screen, with its own mutation tests.

**Done when:** while the watch runs the session, the phone shows the session,
the notes and the swaps, and no Done bar; a swap on the phone shows on the
watch at once; end the watch's session and the Done bar is back. Start a
session from the watch with the phone in a locker, log it, open the phone: it
is there under the right block and week with every set, and it backs up.
Start from the phone: the watch opens by itself.

## Phase 6: Apple Health (M)

> **Status, 15 October 2026.** The watch saves the workouts it records
> (decision 16). Not built: saving a workout the phone logs with no watch,
> body weight from Health, the Settings switches and the privacy policy. The
> phone uses HealthKit only to wake the watch app and to pick up its
> mirrored session for the Live Activity; it reads nothing from Health and
> saves nothing to it.

1. **Every workout saved to Apple Health** as Traditional Strength Training,
   with the duration, heart rate and active energy.
   - With the watch: the watch's primary session saves it at Finish
     (`finishWorkout` on the builder), so it counts towards your Activity
     rings. Only the primary session saves, so there is no duplicate.
   - Without the watch: the phone saves it (not built).
   - Either way the workout carries GymGo's workout ID as its sync
     identifier, so saving again replaces rather than duplicates.
   - `finishWorkout` can report nothing even when it worked (when the watch
     is locked), so that is not treated as a failure.
2. **Body weight read from Apple Health** into Progress → Body, one entry a
   day through `logBodyMetric`, read when the app opens.
   - **A weight you typed in GymGo is never overwritten.** Health fills the
     days you have no entry for.
   - HealthKit does not say when you have refused access: refused looks like
     "no data". So an empty list says so and points to Health's settings,
     rather than claiming there are no weigh-ins.
   - On iOS 27 you can grant access to only recent history, so an import
     after updating may come back shorter. The app checks for that.
3. **One more switch in Settings** for each (save workouts, read weight), under
   Sound and Vibrate. That is the only change to the iPhone screens.
4. **A privacy policy.** Apple requires one for any app using HealthKit. TestFlight
   internal testing may not enforce it, but it costs a paragraph:
   `docs/privacy.md`, with a public URL because the repo is public.

**Done when:** a finished session appears in the Health and Fitness apps once,
with heart rate, and a weigh-in from your scales appears in Progress → Body.

## Phase 7: Extras (M, optional)

**Complications and the Smart Stack:** the next session and its day, and
during a session the rest countdown. Starting a session from the watch used
to sit here; decision 9 moved it into Phase 5.

## Risks

| Risk | What it would do | How it is handled |
|---|---|---|
| iOS reclaims web storage on a full phone | The database disappears | Supabase restore, a daily snapshot in Documents, restore on an empty launch, important keys in native storage (1.5) |
| JavaScript frozen while the phone is locked | The watch cannot reach the app's logic | The watch walks a precomputed list; events wait in a native inbox (4.1, 4.7, 5.2) |
| Logging on both devices at once | Two versions of one set | Event IDs, last write wins on time, the inbox drained before Finish (4.7) |
| The Swift rules drift from the TypeScript | The watch shows a different number | Only small rules are ported (three planned; five as of build 8), held by shared fixtures (4.6) |
| Test sessions uploaded into real history | Fake workouts in your records, which can never be deleted | Phase 1: stay signed out. Phase 2: wipe before the first sign-in. After that: test in real sessions, or in an empty workout that is discarded |
| Both devices buzz at the end of a rest | Two cues for one rest | One cue per rest: the watch takes over once it runs the session (Phase 3) |
| A TestFlight build expires after 90 days | The app stops opening | A weekly scheduled Xcode Cloud build (Phase 2) |
| Watch debugging is slow and flaky | Slow progress on the watch | Simulator for screens, devices for HealthKit and the link, TestFlight for daily use |
| Updates are no longer instant | A fix takes 20 to 40 minutes to arrive | Xcode Cloud on every push to `main` |
| Web view differences (wake lock, vibration, download, keyboard, focus) | Something quietly behaves differently | Each goes through `src/platform/` with a web fallback, and is checked in 1.4 |
| A secret committed to a public repo | Anyone can read it | Only the publishable Supabase key ever goes into a build; `.env.local` stays gitignored |
| Capacitor's prebuilt framework is still built with the iOS 26 SDK | From April 2027 Apple requires the iOS 27 SDK; one user reports an upload rejected over it | Uploads with Xcode 27 are accepted today. Watch for Capacitor 9 (due by the end of 2026) and move to it before April |
| Xcode Cloud's "Latest Release" might not be Xcode 27 | A build on the wrong toolchain | Pick Xcode 27.0 or 27.1 by name in the workflow's Environment |
| Two copies of the app on one phone | History split across two databases | Remove the home-screen icon after moving across (Phase 2) |
| Both devices start the same session | Two workouts for one slot | A watch start for a routine whose workout is already running today joins it (Phase 5). *As built (decision 15): no join; an empty workout open on the phone is discarded, one with sets is kept, and both stay open* |
| The watch's session ends mid-workout: a flat battery, a relaunch | No way to log the rest of the session | Logging returns to the phone the moment there is no watch session (Phase 5) |

## Testing

- **Everything that exists stays valid.** The app runs the same bundle, so
  `npm test` and the 17 browser suites still prove its behaviour, once Phase 0
  makes them run on the Mac.
- **New unit tests:** the `src/platform/` fallbacks, `buildWatchSnapshot`, the
  inbox drain (idempotent, in order, refused on a finished workout, skipping
  deleted sets), a watch start replayed with its own IDs and one that joins a
  running workout, and the fixture generator. *(No join was built; see 5.2.)*
- **A browser suite for the companion screen** (`test:companion`): with the
  watch-session store stubbed on, the logging screen shows the session, the
  notes and the swaps and no Done bar; stubbed off, the Done bar is back and
  every existing suite is unchanged.
- **XCTest:** `GymGoKit` decoding every fixture, the three ported rules, and
  the bridge's inbox file.
- **A short device checklist** in `docs/ios-guide.md`, run before relying on a
  build:
  - a cold start in aeroplane mode;
  - a rest that ends with the phone locked;
  - a session logged on the watch with the phone in a bag;
  - killing the app mid-rest;
  - a snapshot from the last Finish in Files, under On My iPhone → GymGo.
  Restoring from a snapshot is checked by Claude in the simulator, since it
  needs an emptied database.

## Rules drafted for CLAUDE.md

*Historical: `CLAUDE.md` holds the rules as built. Where this draft differs
(three watch rules rather than five, a watch start joining a running
workout), `CLAUDE.md` is right.*

Draft wording, to be added as each phase lands:

- **The native shell.** The iPhone app is the web build inside Capacitor.
  Nothing outside `src/platform/` may import `@capacitor/*`, and every module
  there has a web fallback, so the browser suites keep working.
  `scripts/boundaries.test.ts` enforces this.
- **The watch walks a list.** The phone works out the order, the rests and
  the targets (`buildWatchSnapshot`). The watch keeps exactly three rules of
  its own (carry forward, the back-off target, the record check), held to the
  TypeScript by `fixtures/watch/`. A fourth rule on the watch needs a fixture
  too, or it does not go in.
- **Watch events are taps.** They go through `src/db/mutations.ts` like any
  other write, with the time they happened on the wrist. The inbox is drained
  before anything else, and always before Finish.
- **One cue per rest.** Whichever device runs the session gives the cue; the
  other stays quiet.
- **The phone does not log while the watch runs the session.** The watch's
  workout session is the signal, published by `src/platform/watch.ts`. While
  it is active the logging screen is in companion mode: no set in hand, no
  Done bar, no steppers. They come back the moment there is no watch session.
  Nothing outside `src/platform/` asks the native side whether a watch is
  there.
- **A session starts from either device.** The watch starts it with IDs it
  makes itself; the phone replays the start through `startWorkoutFromRoutine`
  with those IDs before it drains any set, and a start for a routine whose
  workout is already running today joins that workout.
- **Distribution.** TestFlight internal testing only. Only the publishable
  Supabase key goes into a build, as now; the repo is public, so nothing
  secret is ever committed.

## Found while reading (these carry across as they are)

These are gaps in the app as it stands. They are not caused by this plan, but
because the app moves across unchanged, they come with it:

- **Setup notes never show during a set.** The brief asks for "Setup notes per
  exercise that persist and appear during the set", and the exercise screen
  says they are "Shown while you are logging this exercise". In fact nothing
  under `src/features/workout/` reads `setup_notes`. Phase 5 puts them on the
  phone's companion screen, and the short form on the watch (decision 10).
- **The exercise picker's Pro hint says "Create a custom exercise from the
  library",** but the library has no control for it. `createCustomExercise`
  exists in `src/db/mutations.ts`, and nothing calls it.
- **`settings.units` and `settings.week_starts_on` have no control in
  Settings.** The week start does drive the calendar.

## Decisions (7 October 2026)

1. **Mac:** yes, Apple silicon with **Xcode 27**. The native work runs in a
   local Claude Code session on the Mac (see `docs/ios-guide.md`).
2. **Devices:** iPhone 14 Pro and Apple Watch Ultra 2, on 26.6.x. The
   minimum versions are **iOS 26.0 and watchOS 26.0**, so the app works now
   and after the devices move to 27.
3. **The website:** retired once the app is working and your history has
   moved across (end of Phase 2). The Supabase keepalive in GitHub Actions
   stays, because it has nothing to do with Vercel.
4. **Phase 3:** yes.
5. **Apple Health:** yes to both. Save every workout, and read body weight
   (Phase 6).
6. **Bundle IDs:** `com.liamdaly.gymgo` for the phone,
   `com.liamdaly.gymgo.watchkitapp` for the watch,
   `com.liamdaly.gymgo.restactivity` for the Live Activity, and the App Group
   `group.com.liamdaly.gymgo`. *As built (14 October): the Live Activity is
   `com.liamdaly.gymgo.GymGo-Live-Activity`, Xcode's default, so
   `restactivity` was never used; the complications are
   `com.liamdaly.gymgo.watchkitapp.GymGo-Complications`; the App Group is on
   the watch app and the complications only.*
7. **The three gaps:** still open. The first two are queued as separate
   tasks, and none of them blocks the port.

## Decisions (9 October 2026)

8. **The watch runs the session; the phone does not log sets while it does.**
   The watch is the logging surface from its first build: the set in hand,
   the weight and reps, Done, the rest, the record flash. While the watch's
   workout session is running, the phone's set in hand, Done bar and steppers
   are not shown. The phone is the companion you pick up between stations:
   the session list, setup notes and exercise information, swaps, moving,
   adding and removing exercises, fixing a set already logged, and the
   sessions coming up. The phone takes logging back only when there is no
   watch session: no watch at all, or the watch's session ended or dropped
   mid-workout, so a flat battery never strands a session. Phases 4 and 5 are
   one piece of work in two halves: the watch runs the session, then the
   phone becomes the companion. Phase 3's Live Activity becomes the phone-only
   fallback.
9. **A session can be started from either device.** Starting from the watch
   moves from Phase 7 into Phase 5. The phone sends ahead what Today
   would show whenever the schedule changes; the watch starts it with IDs it
   makes itself, and the phone replays the start through
   `startWorkoutFromRoutine` with those IDs when the inbox drains. A start
   arriving for a routine that already has today's workout running joins it
   rather than opening a second one. This is the same work the Action
   button's `StartWorkoutIntent` needs, so the two land together.
   *Superseded in part by decision 15: there is no join, and the Action
   button came later (decision 21).*
10. **What the watch shows beyond the set:** the short setup note and "Up
    next". Everything else stays on the phone. Setup notes are not read by
    any workout screen today (see "Found while reading"), so the companion
    screen is where they first appear.

## Decisions (10 October 2026)

11. **The shell is on trial for a week.** Liam does not want a web app
    pretending to be an iPhone app. The Capacitor shell goes on the phone as
    built and is used in the gym for about a week; the feel of the real
    thing decides whether it stays or the iPhone app is rewritten in SwiftUI,
    with every rule ported. Until then nothing more is built on the phone
    side beyond what the week needs. The watch app is native Swift either
    way, and signing, TestFlight, Xcode Cloud and Apple Health carry over.

## Decisions (14 October 2026)

12. **The shell stays.** Four days into the trial Liam found the app "pretty
    much the same as the Vercel app", which was the whole test. No SwiftUI
    rewrite of the phone screens.
13. **The watch comes next.** Phase 4 (the watch runs the session) starts
    now. Phase 2's remaining steps (Xcode Cloud, retiring Vercel) and Phase 3
    (rest alerts with the phone locked, the Live Activity) wait until after
    the watch: builds already reach TestFlight by hand, and once the watch
    runs the session Phase 3 is only the phone-only fallback.
    The watch's logic and screens live in a Swift package, `GymGoKit`
    (`ios/GymGoKit`), which builds and tests without Xcode's interface; the
    watch target Liam adds in Xcode (guide 9.2) is a thin shell around it.

## Feedback from build 4 on real devices (14 October 2026)

The first build with the watch app, used on the iPhone 14 Pro and the Ultra 2:

1. **The day's workout cannot be started from the watch.** With no workout
   running the watch only says to start one on the iPhone. It needs pages of
   its own: today's (next) session, its exercises, and Start.
2. **No workout reaches Apple Health or Fitness.** The watch never starts a
   workout session, so nothing is recorded, the screen sleeps when the wrist
   drops, and heart rate and calories are not shown. They should be, live, on
   the watch.
3. **The vibrations are too weak.** Strong cues for the start and end of a
   rest, and for any other event worth one.
4. **The set screen wastes space.** "Set the reps" is a disabled button that
   reads as broken. Wanted: -/+ buttons that switch between the weight and
   the reps, and better use of the main screen.
5. **Finish or Discard on the phone does not reach the watch**, which keeps
   the workout running.
6. **The phone mirrors the watch.** While the watch logs, the phone should
   show different, useful things: the exercise's details, what is coming up,
   swaps and difficulty or Pro settings (decision 8, Phase 5.1).
7. **Finish on the watch had to be done again on the phone** before the
   workout was saved.

Items 1, 2, 3 and 4 complete Phase 4; 5 and 7 are bugs in the link; 6 is
Phase 5.1, brought forward. All seven were built in round 2 and shipped in
build 6.

## Decisions (14 October 2026, round 2)

14. **The phone never logs a set while the watch runs the session**; the
    watch does the timer, sets, reps and weight. The phone is the companion:
    exercise details, swaps, readiness and Pro settings, what is coming up.
    "Log on this phone" takes logging back. One rule decides it:
    `loggingSurface` in `src/domain/companion.ts`.
15. **A session can start on either device.** The phone lays out the next
    session with real IDs without writing it; the watch echoes the layout
    back when it starts, and the phone replays exactly those rows.
16. **The watch records the workout to Health** (an `HKWorkoutSession`); the
    phone never saves a copy. Finish or Discard on either device ends it on
    both.
17. **The watch shows the setup note and Up next** beyond the set in hand
    (Liam: "we can always adjust later").

## Decisions (14–15 October 2026, build 7)

18. **Build 7 is the brainstorm's top 5 plus watch face complications and
    the Lock Screen countdown** (`docs/feature-ideas.md`, `docs/build7-plan.md`).
    The smart coaching ideas wait (`docs/backlog.md`).
19. **The step-down when reps fall short:** the next set drops to the weight
    that should give the bottom of the range (Epley), at least one loadable
    step and at most 10% lighter unless one step is more; unchanged when
    nothing lighter can be loaded, for AMRAP, bodyweight-plus-load kit and
    with no range. It is part of the carry-forward rule on both devices.
20. **After a step-down the next session builds from the weight that
    worked** (`stepDownSets` in `progression.ts`), found by the review:
    otherwise the step-down's in-range sets ended every failure streak and
    the deload rule never fired. The failure counter is unchanged.
21. **The Action button:** the first press starts today's session only when
    it is due today (never "Start early"); during a session a press logs the
    set on screen, skips a rest, or resumes a pause, and never finishes.
    Action + side pauses and resumes. Every set logged on the wrist has a 5 s
    Undo, and its event waits for the window to close.
22. **Logging a set while paused resumes** (once its Undo window closes); a
    phone claim while paused resumes too. Pause and resume asked for on the
    wrist tap once each.
23. **The Lock Screen countdown is driven natively from the watch's
    reports** (the web view is frozen while the phone is locked), started at
    the phone's Start, on opening GymGo, or through HealthKit workout
    mirroring for a wrist start. Its clock is wall-clock time, like the
    phone's own duration. A countdown for a rest the phone logs with no watch
    is not built.
24. **Complications read a glance file** the watch app writes to the App
    Group `group.com.liamdaly.gymgo`; one rule words the Today card for the
    app and the face. System fonts on the face.

## Decisions (21 October 2026, readiness and effort on the watch)

Liam's answers before two of their 20 October picks were built
(`CLAUDE.md`, "Readiness before Start, and effort after it"; device test
list in guide 9.12):

25. **Rough / OK / Good sit above Start on the watch's Today page**, and
    nothing picked is as planned. The phone sends each offered session's
    rough day with it, so the watch picks between two answers and keeps no
    rule; the start event carries the pick, which the phone writes as
    `workout.readiness`.
26. **Last night's sleep, HRV and resting heart rate show on Today**, under
    the answers, each over its 30-day usual. Shown, never chosen for Liam.
27. **Easy / Solid / Max are 3 / 6 / 9 on Apple's 1–10 effort score**, one
    rating for the whole workout on the Done page.
28. **The effort is kept in Apple Health only.** No column, so no Supabase
    migration; it never reaches the phone, the backup or the progression
    engine.

## Decisions (24 October 2026, reps in reserve on the watch)

Liam asked for the watch to ask for RIR at the end of a lift's last set, and
chose from three drafts (`CLAUDE.md`, "Reps in reserve on the wrist"; device
test list in guide 9.14). Decision 28 stands: the whole-workout effort score
is still Health's alone. This is a second, separate answer, per lift, that
does reach the phone.

29. **Chips on the rest screen**, 0 to 4 under "Reps left · <lift>", on the
    rest that follows a lift's last set, rather than a card over the rest or
    the Crown. One tap, never in the way; ignored, nothing is recorded.
30. **One rating on the last set counts, both ways.** The engine used to read
    RIR only when every working set was rated; now the last set done is
    enough. After the top of the range on every set, 3 or 4 left is the
    double jump, and 0 left holds the weight. The same answer on every set
    now counts too; the guard against the old stamped targets applies only to
    sessions from when the app stamped them (before 1 October 2026).
31. **Asked in Beginner and Pro alike.** The watch does not know the mode,
    and the question sits on the rest, not the set screen.

## Decisions (15 December 2026, no redesign)

On 11 December Liam asked for a redesign of the whole interface ("bespoke,
custom and beautiful"), to start from three drafts to choose between, with a
wider bug hunt. Four days later, before any draft was made:

32. **The interface is not being redesigned.** Liam: "Forget the redesign".
    "Bold" stays as it is (the design section of `CLAUDE.md`), and no chat
    should draft, plan or bring up a redesign unless Liam asks for one again.
    Whether the bug hunt is still wanted was not said, so it is a question
    for Liam (What is next, item 9), not a plan.
