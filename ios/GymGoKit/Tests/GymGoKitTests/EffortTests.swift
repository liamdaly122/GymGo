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
}

@Test func theNewestPickWinsAndWhatHealthHasIsKept() {
    var state = WatchAppState()
    state.rate(.solid, workoutId: "w-1", at: minute(0))
    #expect(state.rating(for: "w-1") == EffortRating(workoutId: "w-1", picked: .solid, saved: nil, pickedAt: minute(0)))
    state.ratingSaved(.solid, workoutId: "w-1")
    #expect(state.rating(for: "w-1")?.isSettled == true)
    state.rate(.max, workoutId: "w-1", at: minute(1))
    #expect(state.rating(for: "w-1")?.saved == .solid)
    #expect(state.rating(for: "w-1")?.isSettled == false)
    #expect(state.unsettledRatings(now: minute(2)).map(\.workoutId) == ["w-1"])
    // Tried again for a week, then let go.
    #expect(state.unsettledRatings(now: minute(1).addingTimeInterval(8 * 24 * 3600)).isEmpty)
    // A rating for a workout never rated changes nothing.
    state.ratingSaved(.easy, workoutId: "w-9")
    #expect(state.rating(for: "w-9") == nil)
}

@Test func theStateKeepsTheLatestTwentyRatings() {
    var state = WatchAppState()
    for index in 0..<25 { state.rate(.easy, workoutId: "w-\(index)", at: minute(Double(index))) }
    #expect(state.ratings.count == EffortRating.kept)
    #expect(state.rating(for: "w-0") == nil)
    #expect(state.rating(for: "w-24") != nil)
}

@Test func ratingsAreSavedAndAStateSavedBeforeThemStillReads() throws {
    var state = WatchAppState()
    state.rate(.max, workoutId: "w-1", at: minute(0))
    let again = try JSONDecoder().decode(WatchAppState.self, from: JSONEncoder().encode(state))
    #expect(again.ratings == state.ratings)

    var older = try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(state)) as? [String: Any])
    older.removeValue(forKey: "ratings")
    let restored = try JSONDecoder().decode(WatchAppState.self, from: JSONSerialization.data(withJSONObject: older))
    #expect(restored.ratings.isEmpty)
}

/// Health, as far as the effort score goes: every score written, and what
/// it answers. `during` runs while a write is on its way, for taps made
/// meanwhile.
@MainActor
private final class FakeHealth {
    var writes: [(score: Int, workoutId: String)] = []
    var answer: WorkoutController.EffortWrite = .saved
    var during: (() -> Void)?

    func write(_ score: Int, _ workoutId: String) -> WorkoutController.EffortWrite {
        writes.append((score, workoutId))
        if let during {
            self.during = nil
            during()
        }
        return answer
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
    store.writeEffort = { score, workoutId in health.write(score, workoutId) }
    return (store, health)
}

@MainActor
@Test func aRatingIsSavedToHealthOnceAndAChangeOfMindIsWrittenOverIt() async throws {
    let (store, health) = try finished()
    var events: [WatchEvent] = []
    store.sendEvent = { events.append($0) }

    store.rateEffort(.solid)
    await store.healthQueueIdle()
    #expect(health.writes.map(\.score) == [6])
    #expect(health.writes.first?.workoutId == "w-1")
    #expect(store.state.rating(for: "w-1")?.saved == .solid)

    // Two taps in quick succession: written once, as the last.
    store.rateEffort(.max)
    store.rateEffort(.easy)
    await store.healthQueueIdle()
    #expect(health.writes.map(\.score) == [6, 3])
    #expect(store.state.rating(for: "w-1")?.saved == .easy)

    // The same again writes nothing, and none of it ever goes to the phone.
    store.rateEffort(.easy)
    await store.healthQueueIdle()
    #expect(health.writes.count == 2)
    #expect(events.isEmpty)
}

/// Easy on its way to Health, then Max and Done before it lands: Health
/// ends with Max, written over Easy.
@MainActor
@Test func aPickChangedWhileAWriteIsOnItsWayIsWrittenNextEvenAfterDone() async throws {
    let (store, health) = try finished()
    health.during = {
        store.rateEffort(.max)
        store.closeSummary()
    }
    store.rateEffort(.easy)
    await store.healthQueueIdle()
    #expect(store.state.summary == nil)
    #expect(health.writes.map(\.score) == [3, 9])
    #expect(store.state.rating(for: "w-1")?.saved == .max)
}

/// Easy in Health; Max on its way, then Easy again and Done: Health ends
/// with Easy, not Max.
@MainActor
@Test func goingBackToWhatHealthHadWhileAWriteIsOnItsWayEndsWhereItBegan() async throws {
    let (store, health) = try finished()
    store.rateEffort(.easy)
    await store.healthQueueIdle()
    health.during = {
        store.rateEffort(.easy)
        store.closeSummary()
    }
    store.rateEffort(.max)
    await store.healthQueueIdle()
    #expect(health.writes.map(\.score) == [3, 9, 3])
    #expect(store.state.rating(for: "w-1")?.saved == .easy)
}

@MainActor
@Test func aRatingStillReachesHealthAfterDoneOrANewSession() async throws {
    let (store, health) = try finished()
    store.rateEffort(.max)
    store.closeSummary()
    await store.healthQueueIdle()
    #expect(health.writes.map(\.score) == [9])

    // Rated, and before the write runs, the phone hands over a new workout.
    let (next, nextHealth) = try finished()
    next.rateEffort(.solid)
    next.receive(try context(sentAt: Date().addingTimeInterval(60), live: snapshotObject("two straight lifts", workoutId: "w-2", sentAt: iso(Date()))))
    #expect(next.state.summary == nil)
    await next.healthQueueIdle()
    #expect(nextHealth.writes.map(\.score) == [6])
    #expect(nextHealth.writes.first?.workoutId == "w-1")
}

@MainActor
@Test func aRatingHealthWouldNotTakeSaysWhyAndIsTriedAgain() async throws {
    let (store, health) = try finished()
    health.answer = .notAllowed
    store.rateEffort(.solid)
    await store.healthQueueIdle()
    #expect(health.writes.count == 1)
    #expect(store.effortProblem?.workoutId == "w-1")
    #expect(store.effortProblem?.write == .notAllowed)
    #expect(store.state.rating(for: "w-1")?.isSettled == false)

    // Allowed since, and the page closed: the next time the app comes to the
    // front it goes in.
    health.answer = .saved
    store.closeSummary()
    store.appBecameActive()
    await store.healthQueueIdle()
    #expect(health.writes.count == 2)
    #expect(store.state.rating(for: "w-1")?.saved == .solid)
    #expect(store.effortProblem == nil)
}

@MainActor
@Test func withNoHealthWorkoutThereIsNothingToRate() async throws {
    let (store, health) = try finished()
    store.summaryHealthForTests(.notSaved)
    store.rateEffort(.max)
    await store.healthQueueIdle()
    #expect(store.state.rating(for: "w-1") == nil)
    #expect(health.writes.isEmpty)
}
