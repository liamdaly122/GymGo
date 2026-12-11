import Foundation
import Testing
@testable import GymGoKit
@testable import GymGoWatchUI

// "Reps left" on the wrist: after a lift's last set, the rest asks how many
// reps were left, 0 to 4 (rule 6, `asksForRir`, held to the phone's rule by
// FixtureTests). The answer can change until the lifter moves on, and then
// becomes one rateSet event, never ahead of its set's completeSet, and never
// at all for a set taken back with Undo.

private func running(_ name: String = "two straight lifts") throws -> WatchAppState {
    var state = WatchAppState()
    state.apply(try context(sentAt: minute(5), live: snapshotObject(name)))
    return state
}

private func at(_ m: Double, plus seconds: TimeInterval) -> Date { minute(m).addingTimeInterval(seconds) }

/// Every rating the phone has not confirmed, oldest first.
private func ratings(_ state: WatchAppState) -> [WatchEvent] { state.unconfirmed.filter { $0.kind == .rateSet } }

/// "Two straight lifts" with lift a's three sets logged, at 6, 9 and 12
/// minutes, the last of them "last"; answered at 12.5 when `picked` is given.
private func lastSetOfLiftA(picked: Int? = nil) throws -> WatchAppState {
    var state = try running()
    _ = state.logSet(weight: 100, reps: 5, at: minute(6))
    _ = state.logSet(weight: 100, reps: 5, at: minute(9))
    _ = state.logSet(weight: 100, reps: 5, at: minute(12), eventId: "last")
    if let picked { _ = state.pickRir(picked, setId: "a-s2", at: minute(12.5)) }
    return state
}

/// "A superset and a pyramid" up to the superset's last round: the pyramid
/// at 6 to 8 minutes, two rounds of B and C, then B's last set at 16 and C's
/// at 17, whose rest ends the round.
private func lastRoundOfTheSuperset() throws -> WatchAppState {
    var state = try running("a superset and a pyramid")
    for m in 6...8 { _ = state.logSet(weight: 100, reps: 5, at: minute(Double(m))) }
    _ = state.skipRest(at: minute(9))
    for round in 0..<2 {
        let start = 10 + Double(round) * 3
        _ = state.logSet(weight: 40, reps: 12, at: minute(start))
        _ = state.logSet(weight: 25, reps: 15, at: minute(start + 1))
        _ = state.skipRest(at: minute(start + 2))
    }
    #expect(state.rirAsks.isEmpty)
    _ = state.logSet(weight: 40, reps: 12, at: minute(16))
    _ = state.logSet(weight: 25, reps: 15, at: minute(17), eventId: "c-last")
    return state
}

// MARK: - When it asks

@Test func theLastWorkingSetOfALiftAsksAndNoSetBeforeIt() throws {
    var state = try running()
    _ = state.logSet(weight: 100, reps: 5, at: minute(6))
    _ = state.logSet(weight: 100, reps: 5, at: minute(9))
    #expect(state.rirAsks.isEmpty)
    #expect(state.shownRirAsk == nil)

    let logged = state.logSet(weight: 100, reps: 5, at: minute(12))
    let last = try #require(logged)
    // The last-set cue is the same moment, by the lift, and is unchanged.
    #expect(last.lastOfExercise)
    #expect(last.cue == cueForLoggedSet(record: false, lastOfExercise: true, rests: true))
    #expect(state.rirAsks == [RirAsk(
        setId: "a-s2", exerciseId: "ex-a", name: "Lift a", station: ["a"], picked: nil, pickedAt: nil, askedAt: minute(12)
    )])
    #expect(state.shownRirAsk?.setId == "a-s2")
    // Asked on the rest after it; nothing goes to the phone for asking.
    #expect(state.rest != nil)
    #expect(ratings(state).isEmpty)
}

@Test func anAmrapOrBackOffLastSetOrALoneWorkingSetIsNeverAsked() throws {
    // The AMRAP set is lift a's last: an open-ended set says nothing of how
    // the work felt. Lift b's last asks; so does the pull-up's one set on
    // the wrist, because the one the phone logged earlier makes two.
    var amrap = try running("a plan, last time, a step down and an AMRAP set")
    _ = amrap.logSet(weight: 90, reps: 8, at: minute(6))
    _ = amrap.logSet(weight: 90, reps: 11, at: minute(9))
    #expect(amrap.session?.logged["a-s2"]?.isAmrap == true)
    #expect(amrap.rirAsks.isEmpty)
    for m in [12.0, 15, 18] { _ = amrap.logSet(weight: 22.5, reps: 8, at: minute(m)) }
    #expect(amrap.rirAsks.map(\.setId) == ["b-s2"])
    _ = amrap.logSet(weight: 0, reps: 6, at: minute(21))
    #expect(amrap.rirAsks.map(\.setId) == ["c-s1"])
    #expect(amrap.rirAsks.first?.name == "Pull-up")

    // A pyramid's last set is a back-off set, which the engine never reads.
    var pyramid = try running("a superset and a pyramid")
    for m in 6...8 { _ = pyramid.logSet(weight: 100, reps: 5, at: minute(Double(m))) }
    #expect(pyramid.session?.loggedHere.count == 3)
    #expect(pyramid.rirAsks.isEmpty)

    // One working set today, the others skipped: one reading on its own is
    // never read, so it is not asked for.
    var lone = try running()
    _ = lone.skipSetInHand(at: minute(6))
    _ = lone.skipSetInHand(at: minute(6))
    _ = lone.logSet(weight: 100, reps: 5, at: minute(7))
    #expect(lone.session?.logged["a-s2"] != nil)
    #expect(lone.rirAsks.isEmpty)
}

@Test func aSupersetAsksAboutEachHalfInTurnOnTheRestThatEndsTheRound() throws {
    var state = try running("a superset and a pyramid")
    for m in 6...8 { _ = state.logSet(weight: 100, reps: 5, at: minute(Double(m))) }
    _ = state.skipRest(at: minute(9))
    for round in 0..<2 {
        let start = 10 + Double(round) * 3
        _ = state.logSet(weight: 40, reps: 12, at: minute(start))
        _ = state.logSet(weight: 25, reps: 15, at: minute(start + 1))
        _ = state.skipRest(at: minute(start + 2))
    }
    // B's last set asks, and no rest follows it: the question waits.
    _ = state.logSet(weight: 40, reps: 12, at: minute(16))
    #expect(state.rest == nil)
    #expect(state.rirAsks.map(\.setId) == ["b-s2"])
    // C's, at the same station, keeps B's open: the round's rest asks both.
    _ = state.logSet(weight: 25, reps: 15, at: minute(17))
    #expect(state.rest != nil)
    #expect(state.rirAsks.map(\.setId) == ["b-s2", "c-s2"])
    #expect(state.rirAsks.map(\.name) == ["Lift b", "Lift c"])
    #expect(state.rirAsks.allSatisfy { $0.station == ["b", "c"] })

    // In turn: B, then C; once both are answered, the last stays, changeable.
    #expect(state.shownRirAsk?.setId == "b-s2")
    let picked1 = state.pickRir(2, setId: "b-s2", at: minute(17.1))
    #expect(picked1)
    #expect(state.shownRirAsk?.setId == "c-s2")
    let picked2 = state.pickRir(3, setId: "c-s2", at: minute(17.2))
    #expect(picked2)
    #expect(state.shownRirAsk?.setId == "c-s2" && state.shownRirAsk?.picked == 3)

    _ = state.skipRest(at: minute(18))
    #expect(state.rirAsks.isEmpty)
    let sent = ratings(state)
    #expect(sent.map(\.setId) == ["b-s2", "c-s2"])
    #expect(sent.map(\.rir) == [2, 3])
    #expect(sent.map(\.at) == [iso(minute(17.1)), iso(minute(17.2))])
    #expect(sent.allSatisfy { $0.workoutId == "w-1" })
}

@Test func aSkippedSetBroughtBackAndLoggedAsksAgainAndTheEarlierAnswerGoes() throws {
    var state = try running()
    _ = state.logSet(weight: 100, reps: 5, at: minute(6))
    _ = state.skipSetInHand(at: minute(7))
    // Nothing of the lift left: its last set, with two done, asks.
    _ = state.logSet(weight: 100, reps: 5, at: minute(9))
    #expect(state.rirAsks.map(\.setId) == ["a-s2"])
    _ = state.pickRir(3, setId: "a-s2", at: minute(9.5))

    // The skipped set back and done: it is the last now. One question a
    // lift, and the answer about the set before goes as it stands.
    let wentBack = state.go(toStation: 0, at: minute(10))
    #expect(wentBack)
    _ = state.logSet(weight: 100, reps: 5, at: minute(11))
    #expect(state.rirAsks.map(\.setId) == ["a-s1"])
    #expect(ratings(state).map(\.setId) == ["a-s2"])
    #expect(ratings(state).first?.rir == 3)
}

// MARK: - Answering

@Test func anAnswerCanBeChangedOrTakenBackUntilTheLifterMovesOn() throws {
    var state = try lastSetOfLiftA()
    let picked1 = state.pickRir(3, setId: "a-s2", at: minute(12.1))
    #expect(picked1)
    #expect(state.rirAsks.first?.picked == 3 && state.rirAsks.first?.pickedAt == minute(12.1))
    let picked2 = state.pickRir(1, setId: "a-s2", at: minute(12.2))
    #expect(picked2)
    #expect(state.rirAsks.first?.picked == 1 && state.rirAsks.first?.pickedAt == minute(12.2))
    let picked3 = state.pickRir(nil, setId: "a-s2", at: minute(12.3))
    #expect(picked3)
    #expect(state.rirAsks.first?.picked == nil && state.rirAsks.first?.pickedAt == nil)

    // Only an answer offered, and only to a question open.
    let picked4 = state.pickRir(5, setId: "a-s2", at: minute(12.4))
    #expect(!picked4)
    let picked5 = state.pickRir(-1, setId: "a-s2", at: minute(12.4))
    #expect(!picked5)
    let picked6 = state.pickRir(2, setId: "a-s1", at: minute(12.4))
    #expect(!picked6)
    #expect(state.rirAsks.first?.picked == nil)

    // Answering sends nothing: the rest may still be under way.
    let picked7 = state.pickRir(4, setId: "a-s2", at: minute(12.5))
    #expect(picked7)
    #expect(ratings(state).isEmpty)
    #expect(state.rirAsks.count == 1)
}

// MARK: - Moving on

enum MovingOn: CaseIterable, Sendable {
    case skipRest, restRanOut, restExpired, setAtAnotherStation, finishHere, finishedOnPhone, claimedByPhone
}

/// Every way the lifter moves on from lift a's question: with an answer, one
/// rateSet for its set, as answered; without one, nothing.
@Test(arguments: MovingOn.allCases, [2, nil] as [Int?])
func movingOnSendsTheAnswerOnceOrNothing(_ how: MovingOn, picked: Int?) throws {
    var state = try lastSetOfLiftA(picked: picked)
    let rest = try #require(state.rest)
    switch how {
    case .skipRest:
        _ = state.skipRest(at: minute(13))
    case .restRanOut:
        let ranOut = state.restRanOut(id: rest.id)
        #expect(ranOut)
    case .restExpired:
        let expired = state.expireRest(now: minute(30))
        #expect(expired)
    case .setAtAnotherStation:
        _ = state.logSet(weight: 22.5, reps: 10, at: minute(13))
        #expect(state.session?.logged["b-s0"] != nil)
    case .finishHere:
        _ = state.closeUndo()
        _ = state.finish(at: minute(13))
        #expect(state.session == nil)
    case .finishedOnPhone:
        let change = state.apply(try context(sentAt: minute(13), closed: [["workoutId": "w-1", "how": "finished", "at": iso(minute(13))]]))
        #expect(change.ended != nil)
    case .claimedByPhone:
        let change = state.apply(try context(
            sentAt: minute(13), live: snapshotObject("two straight lifts"), claim: ["workoutId": "w-1", "at": iso(minute(13))]
        ))
        #expect(change.claimed)
        #expect(state.shownRirAsk == nil)
    }
    #expect(state.rirAsks.isEmpty, "\(how)")
    let sent = ratings(state)
    if let picked {
        #expect(sent.count == 1, "\(how)")
        #expect(sent.first?.workoutId == "w-1" && sent.first?.setId == "a-s2", "\(how)")
        #expect(sent.first?.rir == picked && sent.first?.at == iso(minute(12.5)), "\(how)")
    } else {
        #expect(sent.isEmpty, "\(how)")
    }
}

@Test func aSetAtTheSameStationKeepsTheQuestionOpen() throws {
    var state = try running("a superset and a pyramid")
    for m in 6...8 { _ = state.logSet(weight: 100, reps: 5, at: minute(Double(m))) }
    _ = state.skipRest(at: minute(9))
    for round in 0..<2 {
        let start = 10 + Double(round) * 3
        _ = state.logSet(weight: 40, reps: 12, at: minute(start))
        _ = state.logSet(weight: 25, reps: 15, at: minute(start + 1))
        _ = state.skipRest(at: minute(start + 2))
    }
    _ = state.logSet(weight: 40, reps: 12, at: minute(16))
    _ = state.pickRir(1, setId: "b-s2", at: minute(16.5))
    _ = state.logSet(weight: 25, reps: 15, at: minute(17))
    #expect(state.rirAsks.first?.setId == "b-s2" && state.rirAsks.first?.picked == 1)
    #expect(ratings(state).isEmpty)
}

@Test func aDiscardOnThePhoneDropsTheQuestionAndItsAnswer() throws {
    var state = try lastSetOfLiftA(picked: 2)
    let change = state.apply(try context(sentAt: minute(13), closed: [["workoutId": "w-1", "how": "discarded", "at": iso(minute(13))]]))
    #expect(change.ended?.how == .discarded)
    #expect(state.rirAsks.isEmpty)
    #expect(ratings(state).isEmpty)
}

@Test func aNewerListKeepsTheQuestionsAndANewSessionStartsWithNone() throws {
    var state = try lastSetOfLiftA(picked: 2)
    let newer = state.apply(try context(
        sentAt: minute(13), live: snapshotObject("two straight lifts", workoutId: "w-1", sentAt: iso(minute(13)))
    ))
    #expect(newer.updated)
    #expect(state.rirAsks.map(\.picked) == [2])

    // The phone has everything, and has moved on to another workout.
    state.acknowledge(Set(state.unconfirmed.map(\.id)))
    let replaced = state.apply(try context(
        sentAt: minute(14), live: snapshotObject("two straight lifts", workoutId: "w-2", sentAt: iso(minute(14)))
    ))
    #expect(replaced.adopted == "w-2")
    #expect(state.rirAsks.isEmpty && state.shownRirAsk == nil)
}

@Test func aFinishCarriesEveryAnswerAfterItsSet() throws {
    var state = try running()
    // Lift a answered on its rest, sent when lift b began; lift b's last
    // answered, and still open at Finish.
    _ = state.logSet(weight: 100, reps: 5, at: minute(6))
    _ = state.logSet(weight: 100, reps: 5, at: minute(9))
    _ = state.logSet(weight: 100, reps: 5, at: minute(12))
    _ = state.pickRir(3, setId: "a-s2", at: minute(12.5))
    for m in [14.0, 17, 20] { _ = state.logSet(weight: 22.5, reps: 10, at: minute(m)) }
    _ = state.pickRir(0, setId: "b-s2", at: minute(20.5))
    #expect(state.rirAsks.map(\.setId) == ["b-s2"])

    _ = state.closeUndo()
    let finished = state.finish(at: minute(21), eventId: "fin")
    let finish = try #require(finished)
    let carried = try #require(finish.sets)
    #expect(carried.filter { $0.kind == .completeSet }.count == 6)
    let rated = carried.filter { $0.kind == .rateSet }
    #expect(rated.map(\.setId) == ["a-s2", "b-s2"])
    #expect(rated.map(\.rir) == [3, 0])
    #expect(rated.last?.at == iso(minute(20.5)))
    // A rating always after its set.
    for rating in rated {
        let set = try #require(carried.firstIndex { $0.kind == .completeSet && $0.setId == rating.setId })
        let after = try #require(carried.firstIndex(of: rating))
        #expect(set < after)
    }
}

@Test func anUnansweredQuestionAtFinishAddsNothingToIt() throws {
    var state = try lastSetOfLiftA()
    _ = state.closeUndo()
    let finished = state.finish(at: minute(13))
    #expect(try #require(finished).sets?.map(\.kind) == [.completeSet, .completeSet, .completeSet])
    #expect(state.rirAsks.isEmpty)
}

// MARK: - Undo

@Test func aRatingWaitsForItsSetsUndoWindowAndNeverOvertakesIt() throws {
    var state = try lastSetOfLiftA()
    _ = state.pickRir(2, setId: "a-s2", at: at(12, plus: 1))
    // Skipped inside the window: answered and closed, but held with the set.
    _ = state.skipRest(at: at(12, plus: 2), eventId: "skip")
    let rating = try #require(ratings(state).first)
    let inside = state.sendable(now: at(12, plus: 3)).map(\.id)
    #expect(!inside.contains("last") && !inside.contains(rating.id))
    #expect(inside.contains("skip"))
    // Past its time but not closed yet: the set may go, the rating still waits.
    let late = state.sendable(now: at(12, plus: 6)).map(\.id)
    #expect(late.contains("last") && !late.contains(rating.id))

    // Closed: the set is handed over to send, and the rating goes after it.
    #expect(state.closeUndo()?.id == "last")
    let after = state.sendable(now: at(12, plus: 6)).map(\.id)
    let set = try #require(after.firstIndex(of: "last"))
    let rated = try #require(after.firstIndex(of: rating.id))
    #expect(set < rated)
}

@Test func undoTakesTheQuestionAndAnyAnswerBackWithTheSet() throws {
    // Asked, answered, the rest skipped inside the window, then Undo.
    var state = try lastSetOfLiftA()
    _ = state.pickRir(2, setId: "a-s2", at: at(12, plus: 1))
    _ = state.skipRest(at: at(12, plus: 2))
    #expect(ratings(state).count == 1)
    let undone = state.undoLastSet(at: at(12, plus: 3))
    #expect(undone?.setId == "a-s2")
    #expect(state.rirAsks.isEmpty && state.shownRirAsk == nil)
    #expect(ratings(state).isEmpty)
    #expect(!state.unconfirmed.contains { $0.setId == "a-s2" })

    // Logged again: asked afresh, with nothing answered.
    _ = state.logSet(weight: 100, reps: 6, at: minute(13))
    #expect(state.rirAsks.map(\.setId) == ["a-s2"])
    #expect(state.rirAsks.first?.picked == nil)

    // Undo of a superset's second half leaves the first half's question.
    var superset = try lastRoundOfTheSuperset()
    _ = superset.pickRir(2, setId: "b-s2", at: at(17, plus: 1))
    _ = superset.undoLastSet(at: at(17, plus: 2))
    #expect(superset.rirAsks.map(\.setId) == ["b-s2"])
    #expect(superset.rirAsks.first?.picked == 2)
}

@Test func undoingASetAtAnotherStationAsksItsQuestionAgain() throws {
    // Lift a's question, unanswered, then lift b's first set logged mid-rest
    // by mistake: the question closes, and Undo brings it back with the rest.
    var state = try lastSetOfLiftA()
    _ = state.logSet(weight: 22.5, reps: 10, at: at(12, plus: 30))
    #expect(state.rirAsks.isEmpty)
    _ = state.undoLastSet(at: at(12, plus: 32))
    #expect(state.rirAsks.map(\.setId) == ["a-s2"])
    #expect(state.shownRirAsk?.picked == nil)
    #expect(state.rest != nil)

    // Answered first, its answer went when the set was logged and stays sent.
    var answered = try lastSetOfLiftA(picked: 3)
    _ = answered.logSet(weight: 22.5, reps: 10, at: at(12, plus: 30))
    _ = answered.undoLastSet(at: at(12, plus: 32))
    #expect(answered.rirAsks.isEmpty)
    #expect(ratings(answered).map(\.rir) == [3])
}

// MARK: - Saved

@Test func openQuestionsAreSavedAndAStateSavedBeforeThemStillReads() throws {
    let state = try lastSetOfLiftA(picked: 2)
    let again = try JSONDecoder().decode(WatchAppState.self, from: JSONEncoder().encode(state))
    #expect(again == state)
    #expect(again.rirAsks.first?.picked == 2 && again.rirAsks.first?.pickedAt == minute(12.5))

    // An unanswered question is saved without its answer, and reads back so.
    let unanswered = try lastSetOfLiftA()
    let saved = try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(unanswered.rirAsks)) as? [[String: Any]])
    #expect(saved.first?["picked"] == nil)
    #expect(try JSONDecoder().decode(WatchAppState.self, from: JSONEncoder().encode(unanswered)) == unanswered)

    // Build 11 saved no questions.
    var older = try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(state)) as? [String: Any])
    older.removeValue(forKey: "rirAsks")
    let build11 = try JSONDecoder().decode(WatchAppState.self, from: JSONSerialization.data(withJSONObject: older))
    #expect(build11.rirAsks.isEmpty)
    #expect(build11.session == state.session)
}

@Test func nothingIsAskedOnTheWristWhileThePhoneLogs() throws {
    // A state saved with a question open and the phone logging (which a
    // claim never leaves, as it closes them): none is shown.
    var object = try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(lastSetOfLiftA())) as? [String: Any])
    object["owner"] = "phone"
    let state = try JSONDecoder().decode(WatchAppState.self, from: JSONSerialization.data(withJSONObject: object))
    #expect(state.rirAsks.count == 1)
    #expect(state.shownRirAsk == nil)
}

@Test func theQuestionIsWordedForTheScreenAndForVoiceOver() {
    let ask = RirAsk(setId: "s", exerciseId: "e", name: "Bench Press", station: ["we"], picked: nil, pickedAt: nil, askedAt: minute(0))
    #expect(ask.heading == "Reps left · Bench Press")
    #expect(ask.spokenQuestion == "Reps in reserve, Bench Press")
    #expect(rirValues.map(ask.spokenChoice) == (0...4).map { "Bench Press, reps in reserve \($0)" })
}

// MARK: - The store

@MainActor
private func store(_ name: String = "two straight lifts") throws -> (WatchSessionStore, () -> [WatchEvent]) {
    let store = WatchSessionStore(workout: WorkoutController(), fileURL: nil, restAlerts: RestAlerts())
    var sent: [WatchEvent] = []
    store.sendEvent = { sent.append($0) }
    store.receive(try context(sentAt: Date(), live: snapshotObject(name, workoutId: "w-1", sentAt: iso(Date()))))
    return (store, { sent })
}

/// The superset's last round on the wrist: B's last set, then C's, whose
/// rest asks both; answered 2 and 3.
@MainActor
private func answeredLastRound() throws -> (WatchSessionStore, () -> [WatchEvent]) {
    let (store, sent) = try store("a superset and a pyramid")
    for _ in 0..<3 { store.done(weight: 100, reps: 5) }
    store.skipRest()
    for _ in 0..<2 {
        store.done(weight: 40, reps: 12)
        store.done(weight: 25, reps: 15)
        store.skipRest()
    }
    store.done(weight: 40, reps: 12)
    store.done(weight: 25, reps: 15)
    #expect(store.state.rirAsks.map(\.setId) == ["b-s2", "c-s2"])
    store.pickRir(2, setId: "b-s2")
    store.pickRir(3, setId: "c-s2")
    #expect(store.state.rirAsks.map(\.picked) == [2, 3])
    return (store, sent)
}

/// B's set went when C's was logged, so its answer goes the moment the rest
/// ends, once; C's set is still in its Undo window, so C's answer waits for
/// it, and goes right after it when Finish sends it.
@MainActor
@Test(arguments: [false, true])
func theStoreSendsAnAnswerOnceWhenTheRestEndsAndNeverWhileItsSetIsHeld(ranOut: Bool) throws {
    let (store, sent) = try answeredLastRound()
    #expect(!sent().contains { $0.kind == .rateSet })
    if ranOut {
        store.restRanOut(id: try #require(store.rest).id)
    } else {
        store.skipRest()
    }
    let first = sent().filter { $0.kind == .rateSet }
    #expect(first.map(\.setId) == ["b-s2"])
    #expect(first.first?.rir == 2 && first.first?.workoutId == "w-1")
    // Not on a reconnection either.
    #expect(!store.unconfirmedEvents().contains { $0.setId == "c-s2" })
    #expect(!sent().contains { $0.setId == "c-s2" })

    store.finish()
    let tail = Array(sent().suffix(3))
    #expect(tail.map(\.kind) == [.completeSet, .rateSet, .finish])
    #expect(tail.map(\.setId) == ["c-s2", "c-s2", nil])
    #expect(tail[1].rir == 3)
    // The finish carries both answers; each went to the link once.
    #expect(tail[2].sets?.filter { $0.kind == .rateSet }.map(\.setId) == ["b-s2", "c-s2"])
    #expect(sent().filter { $0.kind == .rateSet }.map(\.setId) == ["b-s2", "c-s2"])
}

@MainActor
@Test func aSetAtAnotherStationSendsTheAnswerRightAfterTheSetBefore() throws {
    let (store, sent) = try store()
    for _ in 0..<3 { store.done(weight: 100, reps: 5) }
    store.pickRir(4, setId: "a-s2")
    #expect(!sent().contains { $0.setId == "a-s2" })
    // Lift b's first set, mid-rest: a-s2 leaves its window, then its answer.
    store.done(weight: 22.5, reps: 10)
    let tail = Array(sent().suffix(2))
    #expect(tail.map(\.kind) == [.completeSet, .rateSet])
    #expect(tail.map(\.setId) == ["a-s2", "a-s2"])
    #expect(tail.last?.rir == 4)
    #expect(store.state.rirAsks.isEmpty)
}

@MainActor
@Test func afterUndoNothingAboutTheSetReachesThePhone() throws {
    let (store, sent) = try store()
    for _ in 0..<3 { store.done(weight: 100, reps: 5) }
    store.pickRir(2, setId: "a-s2")
    // Skipped inside a-s2's window: held with the set, then taken back with it.
    store.skipRest()
    #expect(!sent().contains { $0.kind == .rateSet })
    store.undoLastSet()
    #expect(store.state.rirAsks.isEmpty)
    #expect(!store.state.unconfirmed.contains { $0.kind == .rateSet })

    // Logged again and left unanswered: nothing to rate.
    store.done(weight: 100, reps: 5)
    store.skipRest()
    store.done(weight: 22.5, reps: 10)
    #expect(!sent().contains { $0.kind == .rateSet })
    #expect(!store.state.unconfirmed.contains { $0.kind == .rateSet })
}

@MainActor
@Test func aChipTappedAgainTakesTheAnswerBackAndAnsweringSendsNothing() throws {
    let (store, sent) = try store()
    for _ in 0..<3 { store.done(weight: 100, reps: 5) }
    let before = sent().count
    store.pickRir(2, setId: "a-s2")
    #expect(store.rirAsk?.picked == 2)
    store.pickRir(2, setId: "a-s2")
    #expect(store.rirAsk?.picked == nil)
    store.pickRir(0, setId: "a-s2")
    #expect(store.rirAsk?.picked == 0)
    #expect(sent().count == before)

    // A tap for a question no longer open does nothing.
    store.done(weight: 22.5, reps: 10)
    #expect(store.state.rirAsks.isEmpty)
    store.pickRir(3, setId: "a-s2")
    #expect(store.state.rirAsks.isEmpty && store.rirAsk == nil)
}

/// The superset's last round asks about both halves. A tap answers the
/// question it was drawn for, which stays on screen for a moment in blue: a
/// second tap of the same chip takes it back, and never answers the partner.
@MainActor
@Test func inASupersetASecondTapClearsTheFirstHalfsAnswerAndNeverAnswersThePartner() async throws {
    let (store, _) = try store("a superset and a pyramid")
    store.rirAnswerHeld = .milliseconds(50)
    for _ in 0..<3 { store.done(weight: 100, reps: 5) }
    store.skipRest()
    for _ in 0..<2 {
        store.done(weight: 40, reps: 12)
        store.done(weight: 25, reps: 15)
        store.skipRest()
    }
    store.done(weight: 40, reps: 12)
    store.done(weight: 25, reps: 15)
    #expect(store.rirAsk?.setId == "b-s2")

    store.pickRir(4, setId: "b-s2")
    // Held on B, with its answer, for the second tap to land on.
    #expect(store.rirAsk?.setId == "b-s2" && store.rirAsk?.picked == 4)
    store.pickRir(4, setId: "b-s2")
    #expect(store.state.rirAsks.map(\.picked) == [nil, nil])
    #expect(store.rirAsk?.setId == "b-s2")

    // Answered again: once the moment passes, C's question comes up.
    store.pickRir(1, setId: "b-s2")
    try await Task.sleep(for: .milliseconds(300))
    #expect(store.rirAsk?.setId == "c-s2" && store.rirAsk?.picked == nil)
    // A late tap drawn for B still goes to B.
    store.pickRir(2, setId: "b-s2")
    #expect(store.state.rirAsks.map(\.picked) == [2, nil])
}

@MainActor
@Test(arguments: [false, true])
func thePhoneTakingOverOrFinishingSendsTheAnswerAfterItsSet(claim: Bool) throws {
    let (store, sent) = try store()
    for _ in 0..<3 { store.done(weight: 100, reps: 5) }
    store.pickRir(1, setId: "a-s2")
    let now = Date().addingTimeInterval(1)
    if claim {
        store.receive(try context(
            sentAt: now, live: snapshotObject("two straight lifts", workoutId: "w-1", sentAt: iso(now)),
            claim: ["workoutId": "w-1", "at": iso(now)]
        ))
        #expect(store.state.owner == .phone)
    } else {
        store.receive(try context(sentAt: now, closed: [["workoutId": "w-1", "how": "finished", "at": iso(now)]]))
        #expect(store.state.summary?.how == .finishedOnPhone)
    }
    let tail = Array(sent().suffix(2))
    #expect(tail.map(\.kind) == [.completeSet, .rateSet])
    #expect(tail.map(\.setId) == ["a-s2", "a-s2"])
    #expect(tail.last?.rir == 1)
    #expect(store.state.rirAsks.isEmpty)
}
