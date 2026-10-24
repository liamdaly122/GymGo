import Foundation
import GymGoKit
import Observation
#if os(watchOS)
import WatchKit
#endif

/// The watch app's state, and everything that happens because it changed.
///
/// `WatchAppState` (GymGoKit) decides; this does. It owns the state and saves
/// it after every change, including a rest under way, so a crash or a
/// relaunch keeps its place and its countdown. It hands events and state
/// reports to the link, starts and ends the HealthKit workout, plays the
/// haptics and times each rest's cues.
@MainActor
@Observable
public final class WatchSessionStore {
    public private(set) var state: WatchAppState
    public let workout: WorkoutController

    /// Hands an event to the phone. Wired by PhoneLink.
    @ObservationIgnored public var sendEvent: @MainActor (WatchEvent) -> Void = { _ in }
    /// Hands a state report, as JSON, to the phone. Wired by PhoneLink.
    @ObservationIgnored public var sendState: @MainActor (String) -> Void = { _ in }
    /// Called at the end of every save, whether or not there is a file to
    /// save to, with the state just saved. The complications hang off it.
    @ObservationIgnored public var onSaved: (@MainActor (WatchAppState) -> Void)?

    /// Internal for the tests.
    @ObservationIgnored let haptics = Haptics()
    @ObservationIgnored private let fileURL: URL?
    @ObservationIgnored private var restTask: Task<Void, Never>?
    /// The rest-over cue once more, 8 s on. Internal for the tests.
    @ObservationIgnored var repeatTask: Task<Void, Never>?
    @ObservationIgnored private var heartbeat: Task<Void, Never>?
    /// Closes the Undo window of the set just logged, and sends its event.
    @ObservationIgnored private var undoTask: Task<Void, Never>?
    @ObservationIgnored private var healthChain: Task<Void, Never>?
    @ObservationIgnored private var lastReported: (key: WatchAppState.ReportKey, health: WatchStateReport.Health)?
    @ObservationIgnored private var screenAwake = true
    @ObservationIgnored private var lastWoke = Date.distantPast
    @ObservationIgnored private var lastTouch = Date.distantPast
    @ObservationIgnored private var askedForHealth = false
    /// A workout whose Health workout would not start: not retried on every wake.
    @ObservationIgnored private var healthRetry = HealthRetry()
    /// The rest-over cue as a notification, for when nothing keeps the app running.
    @ObservationIgnored let restAlerts: RestAlerts
    /// Who played the last rest's rest-over cue. Internal for the tests.
    struct RestOverCue: Equatable {
        var restId: String
        var by: RestOverCuer
    }
    @ObservationIgnored private(set) var restOverCue: RestOverCue?

    public init(
        workout: WorkoutController = .shared, fileURL: URL? = WatchSessionStore.defaultFileURL,
        restAlerts: RestAlerts = RestAlerts()
    ) {
        self.workout = workout
        self.fileURL = fileURL
        self.restAlerts = restAlerts
        state = Self.load(from: fileURL)
        haptics.enabled = state.settings.vibrate
        workout.onFailure = { [weak self] failure in
            guard let self else { return }
            // A failure while Health is allowed is not retried on every wake:
            // this workout runs without it. Not asked yet is asked on the
            // next foreground, and then tried again.
            self.healthRetry.failed(
                self.state.session?.workoutId, authorized: self.workout.authorization == .authorized,
                notDetermined: failure == .notDetermined
            )
            if failure != .notDetermined { self.haptics.play(.failed) }
            self.updateRestAlert()
            self.keepReporting()
            self.reportIfChanged()
        }
        workout.onButtonsPausedOrResumed = { [weak self] answer in self?.buttonsPausedOrResumed(answer) }
        restAlerts.onPresented = { [weak self] restId in self?.restRanOut(id: restId) ?? true }
        restAlerts.activate()
        // A launch in the background (a rest restored from disk) must know
        // whether its notification sounds before the rest runs out, or the
        // cue goes to a haptic that may not reach the wrist.
        Task { await self.restAlerts.refreshPermission() }
        retireLegacyFile()
        if state.expireRest(now: Date()) { save() }
        // A set whose Undo window ran out while the app was not running stays
        // logged; its event goes with the others once the link is up.
        if state.closeUndo(ifOverAt: Date()) != nil { save() }
        scheduleRest()
        scheduleUndo()
        keepReporting()
    }

    public nonisolated static var defaultFileURL: URL? {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?
            .appendingPathComponent("watch-state.json")
    }

    /// What was dialled in for the set in hand (`SetDraft` in GymGoKit), so
    /// the numbers survive the set screen going away behind the rest and
    /// coming back, and so a Done from outside the screen (the Action
    /// button) logs what the screen shows.
    @ObservationIgnored public var draft: SetDraft?

    /// A set logged while Health was paused resumes it, but only once the
    /// set's Undo window has closed with the set still logged
    /// (`settleHeldResume`): an Undo inside the window takes the whole log
    /// back, the pause it ended included. The set's ID. Not saved: a
    /// relaunch inside the window leaves Health paused, and the screen says
    /// so. Internal for the tests.
    @ObservationIgnored var resumeAfterUndo: String?

    /// Reads last night's figures; nil reads Health (`WorkoutController.readEvidence`).
    /// The tests, where HealthKit is compiled out, set it.
    @ObservationIgnored var readEvidence: (@MainActor (Date) async -> ReadinessEvidence?)?
    /// When Health was last read for them, whether a read is on its way, and
    /// whether another was asked for while it was.
    @ObservationIgnored private var evidenceReadAt: Date?
    @ObservationIgnored private var readingEvidence = false
    @ObservationIgnored private var readEvidenceAgain = false
    /// Last night's figures are read again no more often than this.
    static let evidenceInterval: TimeInterval = 10 * 60

    /// Writes an effort score to Health; nil writes it through
    /// `WorkoutController.saveEffort`. The tests set it.
    @ObservationIgnored var writeEffort: (@MainActor (_ score: Int, _ workoutId: String) async -> WorkoutController.EffortWrite)?
    /// Why Health has not got a workout's rating, for the Done page to say:
    /// the workout, and what the last write came to.
    public private(set) var effortProblem: (workoutId: String, write: WorkoutController.EffortWrite)?
    /// The "Reps left" question just answered, held on screen for
    /// `rirAnswerHeld` so the answer shows in blue and a second tap of it
    /// clears it, before a superset's partner is asked. Not saved: after a
    /// relaunch the screen asks whatever is unanswered.
    public private(set) var rirHeld: String?
    @ObservationIgnored private var rirHoldTask: Task<Void, Never>?
    /// How long an answer stays on screen before the partner's question. The
    /// tests shorten it.
    @ObservationIgnored var rirAnswerHeld: Duration = .milliseconds(1200)

    // MARK: - What the screens read

    public var session: WatchSession? { state.session }
    public var setInHand: SetInHand? { state.setInHand }
    public var rest: RestState? { state.rest }
    /// The "Reps left" question to show (`WatchAppState.shownRirAsk(holding:)`).
    public var rirAsk: RirAsk? { state.shownRirAsk(holding: rirHeld) }
    public var todayCard: TodayCard { state.todayCard(now: Date()) }

    // MARK: - From the phone

    /// The phone's context, as JSON under "context".
    public func receive(_ context: WatchContext) {
        let ratingsBefore = sendableRatings()
        let change = state.apply(context)
        guard change.applied else { return }
        haptics.enabled = state.settings.vibrate
        // The session ended, or the phone logs now: a set held for its Undo
        // window goes at once, and then the answers given on the wrist.
        if let released = change.released {
            undoTask?.cancel()
            sendEvent(released)
        }
        sendRatings(since: ratingsBefore)
        if change.claimed, workout.isPaused {
            // "Log on this phone": training carries on there, and a set
            // logged on the phone never passes through `done`, so nothing
            // would ever resume Health. Silent: asked for on the phone.
            resumeAfterUndo = nil
            workout.resume()
        }
        settleHeldResume()

        if let ended = change.ended {
            haptics.play(.endedOnPhone)
            stopRestCues()
            if ended.how == .finished {
                captureMetricsInSummary()
                endHealthWorkout()
            } else {
                health { await self.workout.discard() }
            }
        }
        if let adopted = change.adopted {
            if change.replaced != nil { stopRestCues() }
            if change.replaced == nil, change.ended == nil { haptics.play(.workoutStarted) }
            health {
                // One left over from a workout already over is ended, never
                // relabelled; one untagged is this session's.
                await self.settleHealthRecording()
                if self.workout.isRunning {
                    await self.workout.tag(adopted)
                } else if self.isForeground {
                    await self.startHealth(for: adopted)
                }
            }
        }
        if change.claimed { stopRestCues() }
        // A Health workout recording with nothing behind it any more: the
        // phone ended the workout it was opened for before this watch adopted it.
        health { await self.settleHealthRecording() }
        scheduleRest()
        save()
        keepReporting()
        reportIfChanged()
    }

    /// The phone has applied these events.
    public func acknowledge(_ ids: Set<String>) {
        state.acknowledge(ids)
        save()
    }

    /// Every event not yet confirmed, to send again after a reconnection,
    /// less a set still in its Undo window.
    public func unconfirmedEvents() -> [WatchEvent] {
        state.prune(now: Date())
        return state.sendable(now: Date())
    }

    // MARK: - From the wrist

    /// Start on the Today page.
    public func startToday() {
        guard state.todayCard(now: Date()).canStart, let ready = state.home?.ready,
              let event = state.start(ready, at: Date()) else { return }
        sendEvent(event)
        haptics.play(.workoutStarted)
        save()
        keepReporting()
        reportIfChanged()
        // The session's own ID: a start again after a Discard here runs under new ones.
        let workoutId = event.workoutId
        health { await self.startHealth(for: workoutId) }
    }

    /// Done: logs the set in hand with these numbers and starts whatever rest
    /// follows. A set logged while the workout is paused resumes it once its
    /// Undo window closes (`resumeAfterUndo`). Its event waits out the Undo
    /// window ("Logged · Undo", 5 s) before it goes to the phone; the set
    /// before it, if still waiting, goes now, and so does any resume it held.
    /// A set at another station sends the answers given at the one before.
    public func done(weight: Double, reps: Int) {
        touched()
        // Paused, and not already on the way back from a set logged earlier.
        let pausedBefore = workout.isPaused && resumeAfterUndo == nil
        let ratingsBefore = sendableRatings()
        guard let result = state.logSet(weight: weight, reps: reps, at: Date()) else { return }
        draft = nil
        settleHeldResume()
        if pausedBefore { resumeAfterUndo = result.outcome.set.id }
        if let released = result.released { sendEvent(released) }
        sendRatings(since: ratingsBefore)
        scheduleUndo()
        repeatTask?.cancel()
        haptics.play(result.cue)
        scheduleRest()
        save()
        reportIfChanged()
    }

    /// "Logged · Undo", inside its window: the set is back in hand with the
    /// numbers it was logged at, the rest it started is cancelled, and the
    /// phone never hears of it. Past the window, the set stays logged.
    public func undoLastSet() {
        touched()
        guard let entry = state.undoLastSet(at: Date()) else {
            releaseUndo(now: Date())
            return
        }
        // The pause the set would have ended stays.
        if resumeAfterUndo == entry.setId { resumeAfterUndo = nil }
        undoTask?.cancel()
        haptics.cancel()
        if let hand = setInHand, hand.set.id == entry.setId {
            draft = SetDraft(setId: entry.setId, weightIndex: Double(hand.dial.index(for: entry.weight)), reps: Double(entry.reps), onReps: false)
        }
        repeatTask?.cancel()
        scheduleRest()
        save()
        reportIfChanged()
    }

    /// Closes the Undo window when its time is up, sending the set's event.
    private func scheduleUndo() {
        undoTask?.cancel()
        guard let until = state.undo?.until else { return }
        undoTask = Task { @MainActor [weak self] in
            let wait = until.timeIntervalSinceNow
            if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
            guard !Task.isCancelled, let self else { return }
            self.releaseUndo(now: Date())
        }
    }

    /// The Undo window, if its time is up by `now`, closes: the set's event
    /// goes, then any rating of it the window held, and the resume it held.
    private func releaseUndo(now: Date) {
        let ratingsBefore = sendableRatings()
        let held = state.closeUndo(ifOverAt: now)
        settleHeldResume()
        guard let held else { return }
        sendEvent(held)
        sendRatings(since: ratingsBefore)
        save()
    }

    /// The ratings that may go to the phone now, by event ID: taken before a
    /// change, so `sendRatings(since:)` sends only those it made sendable.
    private func sendableRatings() -> Set<String> {
        Set(state.sendable(now: Date()).lazy.filter { $0.kind == .rateSet }.map(\.id))
    }

    /// Sends the ratings a change made sendable, in the order they were
    /// made: answers to the questions it closed, and those an Undo window
    /// held until it closed. Called after the set a window released has
    /// gone, so a rating never reaches the phone before its set.
    private func sendRatings(since before: Set<String>) {
        for event in state.sendable(now: Date()) where event.kind == .rateSet && !before.contains(event.id) {
            sendEvent(event)
        }
    }

    /// The resume a set logged while paused held (`resumeAfterUndo`) goes
    /// ahead once that set's Undo window has closed. Silent: the set's own
    /// cue has played, and a resume tap now would only cut into whatever
    /// plays next.
    private func settleHeldResume() {
        guard let held = resumeAfterUndo, state.undo?.setId != held else { return }
        resumeAfterUndo = nil
        workout.resume()
    }

    /// Done with the numbers on the set screen (`SetInHand.numbersOnScreen`,
    /// the same rule the screen reads), for a Done from outside it: the
    /// Action button. False, and the failure tap, with no reps on screen,
    /// never 0 × 0; false with nothing to log.
    @discardableResult
    public func logSetOnScreen() -> Bool {
        guard let hand = setInHand else { return false }
        let numbers = hand.numbersOnScreen(draft)
        guard numbers.reps > 0 else {
            haptics.play(.failed)
            return false
        }
        done(weight: numbers.weight, reps: numbers.reps)
        return true
    }

    /// "Skip this set", from the lift sheet.
    public func skipSetInHand() {
        touched()
        guard state.skipSetInHand(at: Date()) else { return }
        moved()
    }

    /// "Done with this lift": the rest of the station in hand.
    public func doneWithLift() {
        touched()
        guard state.skipStationInHand(at: Date()) else { return }
        moved()
    }

    /// A station tapped on This session. False for one with nothing to do.
    @discardableResult
    public func go(toStation index: Int) -> Bool {
        touched()
        guard state.go(toStation: index, at: Date()) else { return false }
        moved()
        return true
    }

    /// The set in hand moved on the wrist: a rest under way says what is next
    /// now, or one handed on by a skipped partner has begun.
    private func moved() {
        scheduleRest()
        save()
        reportIfChanged()
    }

    /// Skip on the rest: the answer given on it goes (`sendRatings`), held
    /// back with its set while that is still in its Undo window.
    public func skipRest() {
        touched()
        let ratingsBefore = sendableRatings()
        guard let event = state.skipRest(at: Date()) else { return }
        sendEvent(event)
        sendRatings(since: ratingsBefore)
        scheduleRest()
        haptics.play(.restAdjusted)
        save()
        reportIfChanged()
    }

    /// +30 s.
    public func addRest(_ seconds: Int = 30) {
        touched()
        guard state.adjustRest(by: seconds, now: Date()) != nil else { return }
        haptics.play(.restAdjusted)
        scheduleRest()
        save()
        reportIfChanged()
    }

    /// A chip under "Reps left", for the question it was drawn for: that
    /// question's answer, or, tapped again, taken back. Tied to the question
    /// rather than to whatever is shown by the time the tap lands, so in a
    /// superset a second tap never answers the partner. The answer stays on
    /// screen for a moment (`rirHeld`), then the next unanswered question
    /// comes up. Nothing goes to the phone until the lifter moves on.
    public func pickRir(_ value: Int, setId: String) {
        touched()
        guard let ask = state.rirAsks.first(where: { $0.setId == setId }),
              state.pickRir(ask.picked == value ? nil : value, setId: setId, at: Date()) else { return }
        rirHeld = setId
        rirHoldTask?.cancel()
        rirHoldTask = Task { [weak self] in
            try? await Task.sleep(for: self?.rirAnswerHeld ?? .zero)
            guard !Task.isCancelled, let self, self.rirHeld == setId else { return }
            self.rirHeld = nil
        }
        save()
    }

    /// Finish and save, after the screen has asked. A set still in its Undo
    /// window goes at once, then the answers given on the wrist, ahead of
    /// the finish that carries them all.
    public func finish() {
        touched()
        guard state.session?.isOver == false else { return }
        undoTask?.cancel()
        let ratingsBefore = sendableRatings()
        if let held = state.closeUndo() { sendEvent(held) }
        settleHeldResume()
        let finished = state.finish(at: Date())
        sendRatings(since: ratingsBefore)
        guard let event = finished else { return }
        sendEvent(event)
        stopRestCues()
        scheduleRest()
        captureMetricsInSummary()
        save()
        keepReporting()
        reportIfChanged()
        endHealthWorkout()
    }

    /// Discard, before the first set, after the screen has asked.
    public func discard() {
        touched()
        guard let event = state.discard(at: Date()) else { return }
        sendEvent(event)
        stopRestCues()
        scheduleRest()
        save()
        keepReporting()
        reportIfChanged()
        health { await self.workout.discard() }
    }

    /// "Log here instead".
    public func reclaim() {
        touched()
        guard state.reclaim() else { return }
        save()
        reportIfChanged()
    }

    /// Done on the Done page. A rating Health does not have yet is kept in
    /// the state apart from the summary, and still written.
    public func closeSummary() {
        state.closeSummary()
        save()
    }

    // MARK: - Readiness, before Start

    /// Rough, OK or Good on the Today page; the one already picked again
    /// takes it back.
    public func pickReadiness(_ readiness: Readiness) {
        touched()
        let now = Date()
        let picked = state.readiness(for: state.home?.ready, now: now)
        guard state.pickReadiness(picked == readiness ? nil : readiness, at: now) else { return }
        save()
    }

    /// Last night's figures, read again from Health while there is a session
    /// to start, at most every 10 minutes once there are figures to show. On
    /// the Health queue, behind any permission question asked first. Asked
    /// for while a read is on its way (the Today page can ask before the app
    /// has put its permission question on the queue), it reads again after
    /// that one, so what was just allowed is read.
    public func refreshEvidence() {
        let now = Date()
        guard state.session == nil, state.todayCard(now: now).canStart else { return }
        guard !readingEvidence else {
            readEvidenceAgain = true
            return
        }
        if let last = evidenceReadAt, now.timeIntervalSince(last) < Self.evidenceInterval,
           state.evidence(now: now) != nil { return }
        readLastNight()
    }

    private func readLastNight() {
        readingEvidence = true
        health {
            let read: ReadinessEvidence?
            if let readEvidence = self.readEvidence {
                read = await readEvidence(Date())
            } else {
                read = await self.workout.readEvidence(now: Date())
            }
            if let read {
                self.state.updateEvidence(read)
                self.save()
            }
            self.evidenceReadAt = Date()
            self.readingEvidence = false
            if self.readEvidenceAgain {
                self.readEvidenceAgain = false
                self.readLastNight()
            }
        }
    }

    // MARK: - Effort, after the workout

    /// Easy, Solid or Max on the Done page: kept in the state, and saved to
    /// Health as the workout's effort score once Health has the workout.
    public func rateEffort(_ effort: SessionEffort) {
        touched()
        guard let summary = state.summary, summary.canRateEffort else { return }
        state.rate(effort, workoutId: summary.workoutId, at: Date())
        if effortProblem?.workoutId == summary.workoutId { effortProblem = nil }
        save()
        let workoutId = summary.workoutId
        health { await self.settleEffort(workoutId) }
    }

    /// Writes a workout's rating to Health until Health has the latest pick:
    /// one changed while a write was on its way is written next, over it.
    /// Stops at the first write Health will not take, which the Done page
    /// says, and which is tried again when the app next comes to the front.
    private func settleEffort(_ workoutId: String) async {
        while let rating = state.rating(for: workoutId), !rating.isSettled {
            let picked = rating.picked
            let write: WorkoutController.EffortWrite
            if let writeEffort {
                write = await writeEffort(picked.score, workoutId)
            } else {
                write = await workout.saveEffort(score: picked.score, for: workoutId)
            }
            guard write == .saved else {
                effortProblem = (workoutId, write)
                return
            }
            if effortProblem?.workoutId == workoutId { effortProblem = nil }
            state.ratingSaved(picked, workoutId: workoutId)
            save()
        }
    }

    /// The Health workout runs with no GymGo session behind it (the phone
    /// opened the app, and no workout followed): end it, not saved. A
    /// workout that ended as a finish is saved without asking
    /// (`settleHealthRecording`); what is left here has nothing to save.
    public func endStrayRecording() {
        health { await self.workout.discard() }
    }

    // MARK: - The app and the screen

    /// Any touch: the rest-over cue does not need repeating.
    public func touched() {
        lastTouch = Date()
    }

    /// The screen is on and showing the app (raised, not dimmed), or not.
    public func screenChanged(awake: Bool) {
        if awake && !screenAwake { lastWoke = Date() }
        screenAwake = awake
    }

    /// Whether the app is in the foreground: the only time, apart from
    /// `handle(_ workoutConfiguration:)`, it may start a Health workout.
    var isForeground: Bool { appIsActive() }

    /// `WKApplicationState.active`, read on the main actor. Wrist down with
    /// the app still frontmost is `.inactive`, not this. The tests, where
    /// WatchKit is compiled out, set it.
    @ObservationIgnored var appIsActive: @MainActor () -> Bool = {
        #if os(watchOS)
        WKApplication.shared().applicationState == .active
        #else
        true
        #endif
    }

    /// The app came to the foreground: ask for Health once, and start the
    /// Health workout for a session adopted while the app could not.
    public func appBecameActive() {
        screenChanged(awake: true)
        // An Undo window that ran out while the app was suspended.
        releaseUndo(now: Date())
        let ratingsBefore = sendableRatings()
        if state.expireRest(now: Date()) {
            sendRatings(since: ratingsBefore)
            save()
            reportIfChanged()
        }
        updateRestAlert()
        restAlerts.clearDelivered()
        // Settings can turn the notification, or its sound, off at any time.
        // Read now, not behind Health's questions, which may wait on the lifter.
        Task { await self.restAlerts.refreshPermission() }
        health {
            // Health can be turned on or off in Settings at any time.
            self.workout.refreshAuthorization()
            if !self.askedForHealth, await self.workout.needsAuthorization() {
                self.askedForHealth = true
                if await self.workout.authorize() { self.healthRetry.granted() }
            }
            // `start` reads the authorisation afresh: refused or unavailable
            // returns at once, and a grant since the last wake starts it.
            if let session = self.state.session, !self.workout.isRunning, self.healthRetry.mayStart(session.workoutId) {
                await self.startHealth(for: session.workoutId)
            }
            await self.settleSavingSummary()
            // Ratings Health would not take, or that a relaunch cut off.
            for rating in self.state.unsettledRatings(now: Date()) { await self.settleEffort(rating.workoutId) }
            await self.restAlerts.requestPermissionOnce()
            await self.restAlerts.refreshPermission()
        }
        // After the Health questions above, on the same queue.
        refreshEvidence()
        reportIfChanged()
    }

    /// The phone started a workout and opened the app for it
    /// (`startWatchApp`). Start the Health workout now, the one moment the
    /// app may do so from the background; the context names the workout.
    public func phoneStartedWorkout() {
        health {
            await self.settleHealthRecording()
            let ok = await self.workout.start(workoutId: self.state.session?.workoutId)
            // Expected while Health has not been asked yet: the next foreground asks.
            if !ok, self.workout.authorization == .authorized { self.haptics.play(.failed) }
        }
    }

    /// watchOS relaunched the app mid-workout.
    public func recoverWorkout() {
        health {
            await self.workout.recover()
            // Tagged for the running session, or ended if the GymGo workout
            // it recorded is over: a crash mid-finish leaves one behind.
            await self.settleHealthRecording()
        }
    }

    // MARK: - Health

    /// Runs Health work one piece at a time, in order, so a finish and the
    /// next start cannot interleave.
    private func health(_ operation: @escaping @MainActor () async -> Void) {
        let previous = healthChain
        healthChain = Task { @MainActor in
            await previous?.value
            await operation()
            self.updateRestAlert()
            self.keepReporting()
            self.reportIfChanged()
        }
    }

    /// Waits until the Health queue is empty, including work the queue
    /// itself put on it. Internal for the tests.
    func healthQueueIdle() async {
        while let chain = healthChain {
            await chain.value
            if healthChain == chain { return }
        }
    }

    #if !os(watchOS)
    /// The Mac has no HealthKit: a test says what became of the summary's
    /// Health workout.
    func summaryHealthForTests(_ health: WatchSummary.Health) {
        state.updateSummary { $0.health = health }
    }
    #endif

    private func startHealth(for workoutId: String) async {
        if !askedForHealth, await workout.needsAuthorization() {
            askedForHealth = true
            if await workout.authorize() { healthRetry.granted() }
        }
        // A Health workout left over from a workout already over is ended
        // first, so it is never relabelled as this one.
        await settleHealthRecording()
        let ok = await workout.start(workoutId: workoutId)
        // Failing while Health is allowed is not retried on every wake. Not
        // asked yet, refused or unavailable is read afresh next time.
        if !ok, workout.authorization == .authorized {
            healthRetry.failed(workoutId, authorized: true)
            haptics.play(.failed)
        }
    }

    /// The Health workout recording now, set straight: tagged with the
    /// running session, or ended when the GymGo workout it recorded is over
    /// (`WatchAppState.healthRecordingAction`).
    private func settleHealthRecording() async {
        guard workout.isRunning else { return }
        switch state.healthRecordingAction(taggedWith: workout.workoutId, startedAt: workout.startDate, now: Date()) {
        case .keep:
            break
        case .tag(let workoutId):
            await workout.tag(workoutId)
        case .finish(let tag):
            if let tag { await workout.tag(tag) }
            await saveHealthWorkout()
        case .discard:
            await workout.discard()
        }
    }

    /// A summary still "Saving to Health…" with nothing saving it now: the
    /// app was relaunched mid-save and no workout session came back. Health
    /// says whether the save landed.
    private func settleSavingSummary() async {
        guard let summary = state.summary, summary.health == .saving, !workout.isRunning else { return }
        let saved = await workout.isSaved(summary.workoutId)
        guard state.summary?.workoutId == summary.workoutId, state.summary?.health == .saving else { return }
        state.updateSummary { $0.health = saved == true ? .saved : .notSaved }
        save()
    }

    private func captureMetricsInSummary() {
        let average = workout.averageHeartRate, kcal = workout.activeKcal
        let recording = workout.isRunning
        state.updateSummary {
            $0.averageHeartRate = average
            $0.activeKcal = kcal
            $0.health = recording ? .saving : .off
        }
    }

    private func endHealthWorkout() {
        health { await self.saveHealthWorkout() }
    }

    /// Ends the Health workout, saved, and says so on the summary of the
    /// workout it recorded.
    private func saveHealthWorkout() async {
        guard workout.isRunning else { return }
        let summaryFor = state.summary?.workoutId
        let tagged = workout.workoutId
        var saved = await workout.finish()
        // A save begun before a relaunch may have landed already.
        if !saved, let tagged, await workout.isSaved(tagged) == true { saved = true }
        if let summaryFor, state.summary?.workoutId == summaryFor, tagged == nil || tagged == summaryFor {
            let average = workout.averageHeartRate, kcal = workout.activeKcal
            state.updateSummary {
                $0.health = saved ? .saved : .notSaved
                if let average { $0.averageHeartRate = average }
                if let kcal { $0.activeKcal = kcal }
            }
            save()
        }
        haptics.play(saved ? .savedToHealth : .failed)
    }

    // MARK: - The rest's cues

    /// Times the cues for the rest under way: 10 s left, 3-2-1, the end.
    /// Rescheduled whenever the rest changes.
    private func scheduleRest() {
        restTask?.cancel()
        updateRestAlert()
        guard let rest = state.rest else { return }
        let cues = restCues(endsAt: rest.endsAt, seconds: rest.seconds, now: Date())
        let id = rest.id
        restTask = Task { @MainActor [weak self] in
            for (at, cue) in cues {
                let wait = at.timeIntervalSinceNow
                if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
                guard !Task.isCancelled, let self else { return }
                if cue == .restOver {
                    self.restRanOut(id: id)
                } else {
                    self.haptics.play(cue)
                }
            }
        }
    }

    /// After every pause and resume of the Health workout (watch-platform
    /// calls it): the rest-over notification follows, and the phone hears of
    /// the pause at once.
    public func syncRestAlert() {
        updateRestAlert()
        reportIfChanged()
    }

    /// The rest-over notification follows the rest and Health: wanted while
    /// a rest runs and no Health workout keeps the app running. A paused
    /// workout counts as not recording.
    private func updateRestAlert() {
        restAlerts.sync(RestAlert.wanted(
            for: state.rest, healthRecording: workout.isRunning && !workout.isPaused,
            vibrate: state.settings.vibrate, now: Date()
        ))
    }

    /// The rest's cues, and the rest-over repeat, stop: the session they
    /// belonged to ended, was replaced, or went to the phone.
    private func stopRestCues() {
        restTask?.cancel()
        repeatTask?.cancel()
    }

    /// The rest is over: the strong cue, and once more 8 s later unless the
    /// screen was woken or touched in between, another rest began, or the
    /// session it belonged to is over. From the rest's own timer, or from its
    /// notification while the app is in front, active or not: whichever comes
    /// first decides who plays the cue, the app or the notification
    /// (`RestAlert.cuer`), and the other stays quiet. The answer given on the
    /// rest goes now, as after a skip. Returns whether the notification,
    /// arriving now, plays the system's sound and haptic.
    @discardableResult
    func restRanOut(id: String) -> Bool {
        let ratingsBefore = sendableRatings()
        guard state.restRanOut(id: id) else {
            // Over already: the notification sounds if it was handed the cue.
            return restOverCue == RestOverCue(restId: id, by: .system)
        }
        sendRatings(since: ratingsBefore)
        let by = RestAlert.cuer(appActive: isForeground, notificationSounds: restAlerts.sounds(for: id))
        restOverCue = RestOverCue(restId: id, by: by)
        if by == .app {
            haptics.play(.restOver)
            // The notification goes, or arrives silent.
            updateRestAlert()
        }
        // `.system`: the notification stays, and plays it on the wrist.
        let endedAt = Date()
        let awakeAtEnd = screenAwake
        let restSession = state.session?.workoutId
        repeatTask?.cancel()
        repeatTask = Task { @MainActor [weak self] in
            try? await Task.sleep(for: .seconds(restOverRepeatSeconds))
            guard !Task.isCancelled, let self else { return }
            let noticed = awakeAtEnd || self.lastWoke > endedAt || self.lastTouch > endedAt
            if restOverPlaysAgain(
                noticed: noticed, restRunning: self.state.rest != nil,
                restSession: restSession, runningSession: self.state.session?.workoutId
            ) {
                self.haptics.play(.restOver)
            }
        }
        save()
        reportIfChanged()
        return by == .system
    }

    // MARK: - State reports

    /// A report whenever what it says changes.
    private func reportIfChanged() {
        let key = state.reportKey(paused: workout.pausedAt), health = workout.health
        if let last = lastReported, last.key == key, last.health == health { return }
        report()
    }

    private func report() {
        let report = state.report(
            at: Date(), heartRate: workout.heartRate, activeKcal: workout.activeKcal, health: workout.health,
            paused: workout.pausedAt
        )
        lastReported = (state.reportKey(paused: workout.pausedAt), workout.health)
        save()
        if let json = try? report.json() { sendState(json) }
    }

    /// Every 30 s while a session or a Health workout runs, so the phone
    /// knows the watch is still there. A Health workout with no session is
    /// looked at again each time: the context that would end it may have
    /// left the phone before it began (`strayRecordingWait`).
    private func keepReporting() {
        let needed = state.session != nil || workout.isRunning
        if !needed {
            heartbeat?.cancel()
            heartbeat = nil
            return
        }
        guard heartbeat == nil else { return }
        heartbeat = Task { @MainActor [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(30))
                guard !Task.isCancelled, let self else { return }
                if self.state.session == nil && !self.workout.isRunning {
                    self.heartbeat = nil
                    return
                }
                self.report()
                if self.state.session == nil {
                    self.health { await self.settleHealthRecording() }
                }
            }
        }
    }

    /// For a reconnection: the newest report again.
    public func reportNow() {
        report()
    }

    // MARK: - Disk

    private static func load(from fileURL: URL?) -> WatchAppState {
        guard let fileURL else { return WatchAppState() }
        // Build 4 saved only the session, beside where the state now goes.
        // Its session is not brought back as running: see
        // `WatchAppState.init(upgradingFrom:)`.
        let old = legacyFileURL(beside: fileURL)
        return WatchAppState.restore(saved: try? Data(contentsOf: fileURL), build4Session: try? Data(contentsOf: old))
    }

    private nonisolated static func legacyFileURL(beside fileURL: URL) -> URL {
        fileURL.deletingLastPathComponent().appendingPathComponent("session.json")
    }

    /// Build 4's file goes once what came from it is saved in the new one.
    private func retireLegacyFile() {
        guard let fileURL else { return }
        let old = Self.legacyFileURL(beside: fileURL)
        guard FileManager.default.fileExists(atPath: old.path) else { return }
        save()
        try? FileManager.default.removeItem(at: old)
    }

    private func save() {
        defer { onSaved?(state) }
        guard let fileURL else { return }
        do {
            try FileManager.default.createDirectory(at: fileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
            try JSONEncoder().encode(state).write(to: fileURL, options: .atomic)
        } catch {
            print("GymGo watch: could not save the state: \(error)")
        }
    }
}
