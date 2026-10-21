import Foundation
import Testing
@testable import GymGoKit
@testable import GymGoWatchUI

// Readiness before Start: Rough, OK or Good on the Today page picks between
// the two days the phone worked out for the session it offers, and the start
// tells the phone which. Last night's figures sit beside the question,
// worked out from what Health holds, and never pick for the lifter.

private struct ContextCase: Decodable {
    var name: String
    var context: WatchContext
}

/// The context from fixtures/watch/context.json that offers a session to
/// start: its ready session carries the phone's rough day.
private func offering() throws -> WatchContext {
    let data = try Data(contentsOf: fixturesFolder.appendingPathComponent("context.json"))
    guard let found = try JSONDecoder().decode([ContextCase].self, from: data).first(where: { $0.context.home.ready != nil }) else {
        throw CocoaError(.fileReadCorruptFile)
    }
    return found.context
}

// MARK: - The phone's answer, picked

/// Rough starts on exactly the rough day the phone worked out, and anything
/// else on the offer's own numbers: `forReadiness` against the TypeScript
/// `snapshotForReadiness`, over fixtures/watch/readiness.json.
@Test func readinessStartsOnThePhonesAnswer() throws {
    struct Case: Decodable { var name: String; var snapshot: WatchSnapshot; var rough: WatchSnapshot; var plain: WatchSnapshot }
    let data = try Data(contentsOf: fixturesFolder.appendingPathComponent("readiness.json"))
    let cases = try JSONDecoder().decode([Case].self, from: data)
    #expect(cases.count >= 2)
    for c in cases {
        #expect(c.snapshot.sets.contains { $0.rough != nil }, "\(c.name)")
        #expect(c.snapshot.forReadiness(.low) == c.rough, "\(c.name)")
        for readiness in [Readiness.normal, .high, nil] {
            #expect(c.snapshot.forReadiness(readiness) == c.plain, "\(c.name): \(String(describing: readiness))")
        }
        #expect(c.rough != c.plain, "\(c.name)")
    }
}

@Test func theReadyOffersRoughDayDecodes() throws {
    let ready = try #require(try offering().home.ready)
    let bench = try #require(ready.snapshot.sets.first)
    #expect(bench.weight == 82.5)
    #expect(bench.rough?.weight == 72.5)
    #expect(bench.rough?.upNext.detail == "Set 2 of 4 · 72.5 × 8")
    #expect(ready.snapshot.lifts.values.contains { $0.roughPlan?.reason.hasSuffix("low readiness.") == true })
    // A set that starts the same on a rough day carries nothing.
    #expect(ready.snapshot.sets.contains { $0.rough == nil })
}

@Test func aStartCarriesTheReadinessPickedBeforeIt() throws {
    let data = try Data(contentsOf: fixturesFolder.appendingPathComponent("events.json"))
    let start = try #require(try JSONDecoder().decode([WatchEvent].self, from: data).first { $0.kind == .startWorkout })
    #expect(start.readiness == .low)
    let written = try #require(try JSONSerialization.jsonObject(with: Data(start.json().utf8)) as? [String: Any])
    #expect(written["readiness"] as? String == "low")
    // Nothing picked: left out, as a build 9 watch sends it.
    var none = start
    none.readiness = nil
    let bare = try #require(try JSONSerialization.jsonObject(with: Data(none.json().utf8)) as? [String: Any])
    #expect(bare["readiness"] == nil)
    #expect(try WatchEvent.decode(none.json()) == none)
}

@Test func roughStartsOnTheRoughDayAndSaysSo() throws {
    var state = WatchAppState()
    let context = try offering()
    state.apply(context)
    let ready = try #require(context.home.ready)

    let picked = state.pickReadiness(.low, at: minute(10))
    #expect(picked)
    #expect(state.readiness(for: ready, now: minute(11)) == .low)
    let started = state.start(ready, at: minute(12), eventId: "start")
    let event = try #require(started)

    #expect(event.readiness == .low)
    let session = try #require(state.session)
    var expected = ready.snapshot.forReadiness(.low)
    expected.startedAt = iso(minute(12))
    #expect(session.snapshot == expected)
    #expect(session.setInHand?.weight == 72.5)
    #expect(session.snapshot.sets.allSatisfy { $0.rough == nil })
    #expect(session.snapshot.lifts.values.allSatisfy { $0.roughPlan == nil })
}

@Test func okGoodOrNothingStartsAsPlanned() throws {
    for pick in [Readiness.normal, .high, nil] {
        var state = WatchAppState()
        let context = try offering()
        state.apply(context)
        let ready = try #require(context.home.ready)
        if let pick { state.pickReadiness(pick, at: minute(10)) }
        let started = state.start(ready, at: minute(12))
        let event = try #require(started)
        #expect(event.readiness == pick)
        #expect(state.session?.setInHand?.weight == 82.5, "\(String(describing: pick))")
        #expect(state.session?.snapshot.sets.allSatisfy { $0.rough == nil } == true)
    }
}

@Test func aPickIsForItsOfferAndItsDayAlone() throws {
    var state = WatchAppState()
    let context = try offering()
    state.apply(context)
    let ready = try #require(context.home.ready)
    state.pickReadiness(.low, at: minute(10), timeZone: london)

    #expect(state.readiness(for: ready, now: minute(600), timeZone: london) == nil, "the next day")
    var other = ready
    other.key = "another-plan:1:0"
    #expect(state.readiness(for: other, now: minute(11), timeZone: london) == nil, "another session")
    #expect(state.readiness(for: nil, now: minute(11), timeZone: london) == nil)

    // Taken back.
    state.pickReadiness(nil, at: minute(12), timeZone: london)
    #expect(state.readiness(for: ready, now: minute(12), timeZone: london) == nil)
}

@Test func aPickStaysWithAStartAgainAfterADiscard() throws {
    var state = WatchAppState()
    let context = try offering()
    state.apply(context)
    let ready = try #require(context.home.ready)
    state.pickReadiness(.low, at: minute(10))
    let first = state.start(ready, at: minute(11))
    let thrownAway = state.discard(at: minute(12))
    #expect(first != nil && thrownAway != nil)

    // The same session again under IDs the watch mints, on the same rough day.
    let restarted = state.start(ready, at: minute(13))
    let again = try #require(restarted)
    #expect(again.workoutId != ready.snapshot.workoutId)
    #expect(again.readiness == .low)
    #expect(state.session?.setInHand?.weight == 72.5)
}

@Test func nothingIsPickedWithNothingToStartOrWhileASessionRuns() throws {
    var empty = WatchAppState()
    let pickedWithNothing = empty.pickReadiness(.low, at: minute(1))
    #expect(!pickedWithNothing)

    var running = WatchAppState()
    let context = try offering()
    running.apply(context)
    let ready = try #require(context.home.ready)
    let started = running.start(ready, at: minute(2))
    #expect(started != nil)
    let pickedWhileRunning = running.pickReadiness(.low, at: minute(3))
    #expect(!pickedWhileRunning)
    #expect(running.readinessPick == nil)
}

@Test func readinessIsWordedAsThePhoneWordsIt() {
    #expect(Readiness.allCases.map(\.label) == ["Rough", "OK", "Good"])
    #expect(Readiness.allCases.map(\.rawValue) == ["low", "normal", "high"])
    #expect(Readiness.low.answer == "10% lighter today")
    #expect(Readiness.normal.answer == "As planned")
    #expect(Readiness.high.answer == "As planned")
}

// MARK: - Last night, from Health

private let hour: TimeInterval = 3600

/// A span asleep, by hours from `base` (Wed 14 Oct 2026, 17:00 UTC).
private func asleep(_ from: Double, _ to: Double) -> DateInterval {
    DateInterval(start: base.addingTimeInterval(from * hour), end: base.addingTimeInterval(to * hour))
}

private func reading(_ at: Double, _ value: Double, lasting: Double = 0) -> HealthReading {
    HealthReading(start: base.addingTimeInterval(at * hour), end: base.addingTimeInterval((at + lasting) * hour), value: value)
}

/// Last night 22:30 to 05:00 UTC with a 20-minute wake (6:10 asleep), a
/// second source inside it, a nap this afternoon, three nights before it
/// (7:00, 7:20, 7:40) and one too old to count.
private let spans: [DateInterval] = [
    asleep(-18.5, -15), asleep(-14 - 40.0 / 60, -12), asleep(-18, -16),
    asleep(-4, -4 + 40.0 / 60),
    asleep(-42, -35), asleep(-66, -58 - 40.0 / 60), asleep(-90, -82 - 20.0 / 60),
    asleep(-40 * 24, -40 * 24 + 8),
]

private let hrvReadings: [HealthReading] = [
    reading(-17, 36), reading(-13, 40),          // last night: 38
    reading(-3.5, 70),                            // this afternoon, awake: left out
    reading(-38, 50), reading(-62, 52), reading(-86, 54),
]

private let restingReadings: [HealthReading] = [
    reading(-16.9, 58, lasting: 16.4),            // today's, so far
    reading(-40.9, 55, lasting: 23), reading(-64.9, 53, lasting: 23), reading(-88.9, 54, lasting: 23),
    reading(-40 * 24, 70, lasting: 23),           // too old
]

@Test func lastNightIsTheLatestNightToEndInTheDayBefore() {
    let evidence = ReadinessEvidence.from(asleep: spans, hrv: hrvReadings, restingHeartRate: restingReadings, now: base, timeZone: london)
    #expect(evidence.sleep.last == 6 * hour + 10 * 60)
    #expect(evidence.sleep.usual == 7 * hour + 20 * 60)
    #expect(evidence.hrv.last == 38)
    #expect(evidence.hrv.usual == 52)
    #expect(evidence.restingHeartRate.last == 58)
    #expect(evidence.restingHeartRate.usual == 54)
    #expect(evidence.readAt == base)
    #expect(!evidence.isEmpty)
    #expect(evidence.lastTexts == ["6:10", "38", "58"])
    #expect(evidence.usualLine == "usual 7:20 · 52 · 54")
    #expect(evidence.spoken == "Last night. Slept 6 hours 10 minutes, usual 7 hours 20 minutes. Heart rate variability 38 milliseconds, usual 52 milliseconds. Resting heart rate 58 beats a minute, usual 54 beats a minute")
}

/// Read on a Monday morning: Sunday's 10-hour lie-in ended 22 hours before,
/// inside the day, but last night is Sunday night's short one.
@Test func lastNightIsNotYesterdaysLieIn() {
    let lieIn = asleep(-32, -22)
    let sundayNight = asleep(-8, -1.25)
    let evidence = ReadinessEvidence.from(
        asleep: [lieIn, sundayNight], hrv: [reading(-30, 70), reading(-4, 40)], restingHeartRate: [], now: base, timeZone: london
    )
    #expect(evidence.sleep.last == 6.75 * hour)
    #expect(evidence.hrv.last == 40)
    #expect(evidence.lastTexts[0] == "6:45")

    // A night too short to be one is still shown when it is all there is.
    let short = ReadinessEvidence.from(asleep: [asleep(-6, -4)], hrv: [], restingHeartRate: [], now: base, timeZone: london)
    #expect(short.sleep.last == 2 * hour)
}

@Test func spansCloseTogetherAreOneNightAndOverlapsCountOnce() {
    let found = nights([asleep(-10, -8), asleep(-9, -7.5), asleep(-6, -5)], now: base)
    #expect(found.count == 1, "a wake of 1.5 hours is still the night")
    #expect(found.first?.asleep == 3.5 * hour)
    let apart = nights([asleep(-10, -8), asleep(-5, -4)], now: base)
    #expect(apart.count == 2, "three hours apart are two")
    // Nothing after now counts.
    #expect(nights([asleep(-1, 2)], now: base).first?.asleep == hour)
}

@Test func withoutANightThereIsNoSleepOrHeartRateVariability() {
    let evidence = ReadinessEvidence.from(asleep: [], hrv: hrvReadings, restingHeartRate: restingReadings, now: base, timeZone: london)
    #expect(evidence.sleep.last == nil)
    #expect(evidence.hrv.last == nil)
    #expect(evidence.hrv.usual == nil)
    #expect(evidence.restingHeartRate.last == 58)
    #expect(evidence.lastTexts == ["--", "--", "58"])
    #expect(evidence.usualLine == "usual -- · -- · 54")
    #expect(evidence.spoken == "Last night. Resting heart rate 58 beats a minute, usual 54 beats a minute")
}

@Test func aUsualNeedsThreeDays() {
    let evidence = ReadinessEvidence.from(
        asleep: Array(spans.prefix(5)), hrv: [], restingHeartRate: Array(restingReadings.prefix(2)), now: base, timeZone: london
    )
    #expect(evidence.sleep.last == 6 * hour + 10 * 60)
    #expect(evidence.sleep.usual == nil, "one night before is not a usual")
    #expect(evidence.restingHeartRate.usual == nil)
    #expect(evidence.usualLine == nil)
}

@Test func nothingReadIsEmpty() {
    let evidence = ReadinessEvidence.from(asleep: [], hrv: [], restingHeartRate: [], now: base)
    #expect(evidence.isEmpty)
    #expect(evidence.lastTexts == ["--", "--", "--"])
}

@Test func lastNightIsShownOnTheDayItWasReadAndKeptThroughAnEmptyRead() {
    var state = WatchAppState()
    let full = ReadinessEvidence.from(asleep: spans, hrv: hrvReadings, restingHeartRate: restingReadings, now: base, timeZone: london)
    state.updateEvidence(full, timeZone: london)
    #expect(state.evidence(now: base.addingTimeInterval(hour), timeZone: london) == full)

    // A read that found nothing the same day (Health locked) keeps it.
    state.updateEvidence(ReadinessEvidence.from(asleep: [], hrv: [], restingHeartRate: [], now: base.addingTimeInterval(hour)), timeZone: london)
    #expect(state.evidence == full)

    // The next day it is not last night's, and an empty read replaces it.
    let tomorrow = base.addingTimeInterval(24 * hour)
    #expect(state.evidence(now: tomorrow, timeZone: london) == nil)
    state.updateEvidence(ReadinessEvidence.from(asleep: [], hrv: [], restingHeartRate: [], now: tomorrow), timeZone: london)
    #expect(state.evidence?.isEmpty == true)
    #expect(state.evidence(now: tomorrow, timeZone: london) == nil)
}

@Test func thePickAndLastNightAreSavedAndAnOlderStateStillReads() throws {
    var state = WatchAppState()
    state.apply(try offering())
    state.pickReadiness(.high, at: minute(10))
    state.updateEvidence(ReadinessEvidence.from(asleep: spans, hrv: hrvReadings, restingHeartRate: restingReadings, now: base))
    let again = try JSONDecoder().decode(WatchAppState.self, from: JSONEncoder().encode(state))
    #expect(again == state)
    #expect(again.readinessPick?.readiness == .high)

    var older = try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(state)) as? [String: Any])
    older.removeValue(forKey: "readinessPick")
    older.removeValue(forKey: "evidence")
    let restored = try JSONDecoder().decode(WatchAppState.self, from: JSONSerialization.data(withJSONObject: older))
    #expect(restored.readinessPick == nil && restored.evidence == nil)
}

// MARK: - The store

@MainActor
private func storeOffering() throws -> WatchSessionStore {
    let store = WatchSessionStore(workout: WorkoutController(), fileURL: nil, restAlerts: RestAlerts())
    var context = try offering()
    context.sentAt = iso(Date())
    store.receive(context)
    return store
}

@MainActor
@Test func theTodayPagesAnswersPickAndTakeBack() throws {
    let store = try storeOffering()
    let ready = store.state.home?.ready
    store.pickReadiness(.low)
    #expect(store.state.readiness(for: ready, now: Date()) == .low)
    store.pickReadiness(.high)
    #expect(store.state.readiness(for: ready, now: Date()) == .high)
    store.pickReadiness(.high)
    #expect(store.state.readiness(for: ready, now: Date()) == nil)
}

@MainActor
@Test func startTellsThePhoneWhatWasPicked() throws {
    let store = try storeOffering()
    var sent: [WatchEvent] = []
    store.sendEvent = { sent.append($0) }
    store.pickReadiness(.low)
    store.startToday()
    #expect(sent.map(\.kind) == [.startWorkout])
    #expect(sent.first?.readiness == .low)
    #expect(store.setInHand?.weight == 72.5)
}

/// Last night's figures as Health gives them now, for the store's own clock.
private func figuresNow() -> ReadinessEvidence {
    ReadinessEvidence(
        readAt: Date(), sleep: .init(last: 22200, usual: 26400), hrv: .init(last: 38, usual: 52),
        restingHeartRate: .init(last: 58, usual: 54)
    )
}

@MainActor
@Test func lastNightIsReadWhileThereIsASessionToStartAndNotOverAndOver() async throws {
    let store = try storeOffering()
    var reads = 0
    let figures = figuresNow()
    store.readEvidence = { _ in
        reads += 1
        return figures
    }
    store.refreshEvidence()
    await store.healthQueueIdle()
    #expect(reads == 1)
    #expect(store.state.evidence(now: Date()) == figures)

    // Read a moment ago, with figures to show: not again.
    store.refreshEvidence()
    await store.healthQueueIdle()
    #expect(reads == 1)

    // A session running: nothing to start, nothing read.
    let running = try storeOffering()
    running.readEvidence = { _ in
        reads += 1
        return figures
    }
    running.startToday()
    running.refreshEvidence()
    await running.healthQueueIdle()
    #expect(reads == 1)
}

/// The Today page can ask before the app has put its Health question on the
/// queue: that read finds nothing, and the one asked for meanwhile runs after
/// the question, so what was just allowed shows. Nothing found never holds
/// the next read back.
@MainActor
@Test func aReadAskedForWhileOneIsOnItsWayRunsAfterItAndNothingFoundNeverWaits() async throws {
    let store = try storeOffering()
    let nothing = ReadinessEvidence.from(asleep: [], hrv: [], restingHeartRate: [], now: Date())
    let figures = figuresNow()
    var answers = [nothing, figures]
    var reads = 0
    store.readEvidence = { _ in
        reads += 1
        return answers.isEmpty ? figures : answers.removeFirst()
    }
    store.refreshEvidence()
    store.refreshEvidence()
    await store.healthQueueIdle()
    #expect(reads == 2)
    #expect(store.state.evidence(now: Date()) == figures)

    let empty = try storeOffering()
    var emptyReads = 0
    empty.readEvidence = { _ in
        emptyReads += 1
        return nothing
    }
    empty.refreshEvidence()
    await empty.healthQueueIdle()
    empty.refreshEvidence()
    await empty.healthQueueIdle()
    #expect(emptyReads == 2)
}
