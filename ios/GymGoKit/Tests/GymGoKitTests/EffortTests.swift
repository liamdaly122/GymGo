import Foundation
import Testing
@testable import GymGoKit
@testable import GymGoWatchUI

// Effort after a workout: Easy, Solid or Max on the Done page, one rating for
// the whole session, saved to Apple Health as the workout's effort score and
// nowhere else. On the Mac, HealthKit is compiled out: the tests stand in for
// Health through the store's `writeEffort`.

@Test func easySolidAndMaxAreThreeSixAndNine() {
    #expect(SessionEffort.allCases.map(\.label) == ["Easy", "Solid", "Max"])
    #expect(SessionEffort.allCases.map(\.score) == [3, 6, 9])
}

@Test func aRatingIsOfferedWhileThereIsAHealthWorkoutToRate() {
    var summary = WatchSummary(
        workoutId: "w-1", title: "Push A", how: .finishedHere, startedAt: iso(minute(0)), endedAt: iso(minute(50)),
        setsDone: 12, setsTotal: 12, records: 0, averageHeartRate: nil, activeKcal: nil, health: .saving
    )
    #expect(summary.canRateEffort)
    summary.health = .saved
    #expect(summary.canRateEffort)
    for health in [WatchSummary.Health.off, .notSaved] {
        summary.health = health
        #expect(!summary.canRateEffort, "\(health)")
    }
    summary.effort = .solid
    #expect(summary.effortInHealth == nil)
    summary.savedEffort = SavedEffort(effort: .easy, sampleId: "s-1")
    #expect(summary.effortInHealth == nil, "Health has another rating")
    summary.savedEffort = SavedEffort(effort: .solid, sampleId: "s-2")
    #expect(summary.effortInHealth == .solid)
}

@Test func aSummarySavedBeforeRatingsStillReads() throws {
    let summary = WatchSummary(
        workoutId: "w-1", title: "Push A", how: .finishedHere, startedAt: iso(minute(0)), endedAt: iso(minute(50)),
        setsDone: 12, setsTotal: 12, records: 0, averageHeartRate: 120, activeKcal: 300, health: .saved
    )
    var object = try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(summary)) as? [String: Any])
    #expect(object["effort"] == nil && object["savedEffort"] == nil)
    object["effort"] = "max"
    object["savedEffort"] = ["effort": "max", "sampleId": "s-9"]
    let rated = try JSONDecoder().decode(WatchSummary.self, from: JSONSerialization.data(withJSONObject: object))
    #expect(rated.effortInHealth == .max)
}

/// Health, as far as the effort score goes: every write, answered with a
/// new sample's ID, or refused.
@MainActor
private final class FakeHealth {
    var writes: [(score: Int, workoutId: String, replacing: String?)] = []
    var refuses = false

    func write(_ score: Int, _ workoutId: String, _ replacing: String?) -> String? {
        writes.append((score, workoutId, replacing))
        return refuses ? nil : "sample-\(writes.count)"
    }
}

/// A session finished on the wrist whose Health workout saved.
@MainActor
private func finished() throws -> (WatchSessionStore, FakeHealth) {
    let store = WatchSessionStore(workout: WorkoutController(), fileURL: nil, restAlerts: RestAlerts())
    store.receive(try context(sentAt: Date(), live: snapshotObject("two straight lifts", workoutId: "w-1", sentAt: iso(Date()))))
    store.done(weight: 100, reps: 5)
    store.finish()
    store.summaryHealthForTests(.saved)
    let health = FakeHealth()
    store.writeEffort = { score, workoutId, replacing in health.write(score, workoutId, replacing) }
    return (store, health)
}

@MainActor
@Test func aRatingIsSavedToHealthOnceAndAChangeOfMindReplacesIt() async throws {
    let (store, health) = try finished()
    var events: [WatchEvent] = []
    store.sendEvent = { events.append($0) }

    store.rateEffort(.solid)
    await store.healthQueueIdle()
    #expect(health.writes.map(\.score) == [6])
    #expect(health.writes.first?.workoutId == "w-1" && health.writes.first?.replacing == nil)
    #expect(store.state.summary?.effortInHealth == .solid)
    #expect(store.state.summary?.savedEffort == SavedEffort(effort: .solid, sampleId: "sample-1"))

    // Two taps in quick succession: only the last is written, over the first.
    store.rateEffort(.max)
    store.rateEffort(.easy)
    await store.healthQueueIdle()
    #expect(health.writes.map(\.score) == [6, 3])
    #expect(health.writes.last?.replacing == "sample-1")
    #expect(store.state.summary?.effortInHealth == .easy)

    // The same again writes nothing, and none of it ever goes to the phone.
    store.rateEffort(.easy)
    await store.healthQueueIdle()
    #expect(health.writes.count == 2)
    #expect(events.isEmpty)
}

@MainActor
@Test func aRatingStillReachesHealthAfterDone() async throws {
    let (store, health) = try finished()
    store.rateEffort(.max)
    store.closeSummary()
    #expect(store.state.summary == nil)
    await store.healthQueueIdle()
    #expect(health.writes.map(\.score) == [9])
    #expect(health.writes.first?.workoutId == "w-1")
}

@MainActor
@Test func aRatingHealthWouldNotTakeSaysSoAndIsTriedAgain() async throws {
    let (store, health) = try finished()
    health.refuses = true
    store.rateEffort(.solid)
    await store.healthQueueIdle()
    #expect(health.writes.count == 1)
    #expect(store.effortNotSaved == "w-1")
    #expect(store.state.summary?.effortInHealth == nil)

    // Allowed since: the next time the app comes to the front it goes in.
    health.refuses = false
    store.appBecameActive()
    await store.healthQueueIdle()
    #expect(health.writes.count == 2)
    #expect(store.state.summary?.savedEffort == SavedEffort(effort: .solid, sampleId: "sample-2"))
}

@MainActor
@Test func withNoHealthWorkoutThereIsNothingToRate() async throws {
    let (store, health) = try finished()
    store.summaryHealthForTests(.notSaved)
    store.rateEffort(.max)
    await store.healthQueueIdle()
    #expect(store.state.summary?.effort == nil)
    #expect(health.writes.isEmpty)
}
