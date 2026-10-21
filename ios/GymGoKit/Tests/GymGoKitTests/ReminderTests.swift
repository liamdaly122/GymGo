import Foundation
import Testing
@testable import GymGoKit

/// The training-day reminders' one native rule, run over the cases the
/// TypeScript answered (fixtures/watch/reminders.json), and the way it is
/// applied: the plan read from UserDefaults where the web app leaves it, the
/// reminders replaced, and the note of a swap kept.

private struct ReminderCase: Decodable {
    struct Expected: Decodable {
        var ids: [Int]
        var swap: ReminderSwap?
    }
    var name: String
    var plan: ReminderPlan
    var event: WatchEvent
    var swap: ReminderSwap?
    var now: String
    var expected: Expected?
}

private func reminderCases() throws -> [ReminderCase] {
    try JSONDecoder().decode(
        [ReminderCase].self,
        from: Data(contentsOf: fixturesFolder.appendingPathComponent("reminders.json"))
    )
}

@Test func reminderRulesMatchTypeScript() throws {
    let cases = try reminderCases()
    #expect(cases.count > 5)
    for c in cases {
        let outcome = ReminderRules.afterWatchEvent(
            c.event, plan: c.plan, swap: c.swap, now: WatchSession.date(c.now), timeZone: london
        )
        #expect((outcome == nil) == (c.expected == nil), "\(c.name)")
        #expect(outcome?.reminders.map(\.id) == c.expected?.ids, "\(c.name)")
        #expect(outcome?.swap == c.expected?.swap, "\(c.name)")
    }
}

/// Records what would have been booked.
private final class Booked: ReminderBooking, @unchecked Sendable {
    var calls: [(cancelled: [String], reminders: [Int])] = []
    func replace(_ cancelled: [String], with reminders: [Reminder]) {
        calls.append((cancelled, reminders.map(\.id)))
    }
}

private func json<Value: Encodable>(_ value: Value) throws -> String {
    String(decoding: try JSONEncoder().encode(value), as: UTF8.self)
}

/// A store and its UserDefaults, with the fixtures' plan left where the web app leaves it.
private func reminders(plan: ReminderPlan?) throws -> (TrainingReminders, Booked, UserDefaults) {
    let defaults = UserDefaults(suiteName: "gymgo.tests.reminders.\(UUID().uuidString)")!
    if let plan { defaults.set(try json(plan), forKey: TrainingReminders.planKey) }
    let booked = Booked()
    return (TrainingReminders(defaults: defaults, booking: booked), booked, defaults)
}

private func fixtureEvent(_ name: String) throws -> (ReminderCase, String) {
    let found = try #require(try reminderCases().first { $0.name.hasPrefix(name) })
    return (found, try json(found.event))
}

@Test func aStartOnTheWatchBooksWhatComesAfterItAndADiscardBooksThePlanAgain() throws {
    let (start, startJSON) = try fixtureEvent("the watch starts the session up next on its day")
    let (store, booked, defaults) = try reminders(plan: start.plan)

    store.apply(startJSON, now: WatchSession.date(start.now), timeZone: london)
    #expect(booked.calls.count == 1)
    #expect(booked.calls[0].reminders == [202610071, 202610081, 202610112])
    // The plan's own come off; the one in both lists is booked again in place.
    #expect(booked.calls[0].cancelled == ["202610051", "202610061"])
    let note = try #require(defaults.string(forKey: TrainingReminders.swapKey))
    #expect(try JSONDecoder().decode(ReminderSwap.self, from: Data(note.utf8)).workoutId == start.event.workoutId)

    let (discard, discardJSON) = try fixtureEvent("that workout thrown away before")
    store.apply(discardJSON, now: WatchSession.date(discard.now), timeZone: london)
    #expect(booked.calls.count == 2)
    #expect(booked.calls[1].reminders == [202610051, 202610061, 202610071])
    #expect(booked.calls[1].cancelled == ["202610081", "202610112"])
    #expect(defaults.string(forKey: TrainingReminders.swapKey) == nil)
}

@Test func withNoPlanOrAnUnreadableEventNothingIsBooked() throws {
    let (start, startJSON) = try fixtureEvent("the watch starts the session up next on its day")

    // Reminders off: the web app removed the plan.
    let (off, offBooked, _) = try reminders(plan: nil)
    off.apply(startJSON, now: WatchSession.date(start.now), timeZone: london)
    #expect(offBooked.calls.isEmpty)

    let (store, booked, _) = try reminders(plan: start.plan)
    store.apply("not an event", now: WatchSession.date(start.now), timeZone: london)
    // A plan of another shape is left alone.
    var later = start.plan
    later.v = ReminderPlan.version + 1
    let (newer, newerBooked, _) = try reminders(plan: later)
    newer.apply(startJSON, now: WatchSession.date(start.now), timeZone: london)
    #expect(booked.calls.isEmpty)
    #expect(newerBooked.calls.isEmpty)
}

@Test func eventsThatChangeNothingBookNothing() throws {
    let (finish, finishJSON) = try fixtureEvent("a finish changes nothing")
    let (store, booked, defaults) = try reminders(plan: finish.plan)
    defaults.set(try json(finish.swap), forKey: TrainingReminders.swapKey)

    store.apply(finishJSON, now: WatchSession.date(finish.now), timeZone: london)
    #expect(booked.calls.isEmpty)
    // The note stays, for a discard still to come.
    #expect(defaults.string(forKey: TrainingReminders.swapKey) != nil)
}
