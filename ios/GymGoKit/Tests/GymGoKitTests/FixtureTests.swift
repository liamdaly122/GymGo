import Foundation
import Testing
@testable import GymGoKit

/// The Swift port of the watch's own rules, run over the cases the
/// TypeScript rules answered (fixtures/watch/, from scripts/watchFixtures.ts).
/// If the two sides ever disagree, these fail: the five rules (carry
/// forward with its step-down, the back-off target, the record check,
/// `nextStation` and `upNextFor`) each run over their file.

private let fixtures = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    .deletingLastPathComponent().deletingLastPathComponent()
    .appendingPathComponent("fixtures/watch")

private func load<T: Decodable>(_ name: String, as type: T.Type) throws -> T {
    try JSONDecoder().decode(T.self, from: Data(contentsOf: fixtures.appendingPathComponent(name)))
}

private struct Logged: Decodable {
    var weight: Double
    var reps: Int
    var type: String?
    var parent: Bool?
    var amrap: Bool?
    var at: String

    func asSet(_ id: String) -> LoggedSet {
        LoggedSet(setId: id, type: type ?? "working", isChild: parent ?? false, weight: weight, reps: reps, completedAt: WatchSession.date(at), isAmrap: amrap)
    }
}

private struct Numbers: Decodable, Equatable { var weight: Double; var reps: Int }

/// Rule 1. The first cases carry no range and no loading: the carry as it
/// was before build 7. The rest give `repLow`, `loading` and `ladder`, and a
/// case that steps down expects `stepped`.
private struct CarryCase: Decodable {
    struct Expected: Decodable {
        var weight: Double
        var reps: Int
        var stepped: Stepped?
        var numbers: Numbers { Numbers(weight: weight, reps: reps) }
    }
    struct Stepped: Decodable, Equatable { var from: Numbers; var repLow: Int }
    var name: String
    var logged: [Logged]
    var repLow: Int?
    var loading: LoadingProfile?
    var ladder: [Double]?
    /// `nextLoadableBelow` of the set carried, wherever the loading can step.
    var below: Double?
    var expected: Expected?
}

@Test func carryForwardMatchesTypeScript() throws {
    let cases = try load("carry.json", as: [CarryCase].self)
    #expect(cases.count > 5)
    for c in cases {
        let carried = carriedSet(
            c.logged.enumerated().map { $1.asSet("s\($0)") },
            repLow: c.repLow, loading: c.loading, ladder: c.ladder ?? []
        )
        #expect(carried.map { Numbers(weight: $0.weight, reps: $0.reps) } == c.expected?.numbers, "\(c.name)")
        let stepped = carried?.stepped.map { CarryCase.Stepped(from: Numbers(weight: $0.from.weight, reps: $0.from.reps), repLow: $0.repLow) }
        #expect(stepped == c.expected?.stepped, "\(c.name): stepped")
        // The port's own `nextLoadableBelow`, off the set carried.
        if let below = c.below, let loading = c.loading, let from = c.expected?.stepped?.from ?? c.expected?.numbers {
            #expect(nextLoadableBelow(from.weight, loading: loading, ladder: c.ladder ?? []) == below, "\(c.name): below")
        }
    }
    // Every case runs: the step-down cases are not skipped.
    #expect(cases.filter { $0.expected?.stepped != nil }.count >= 10)
}

/// `nextLoadableBelow` per loading profile, beyond the fixtures' cases.
@Test func oneStepDownPerLoadingProfile() {
    let plates: [Double] = [25, 20, 15, 10, 5, 2.5, 1.25]
    let barbell = LoadingProfile(mode: "barbell", barWeight: 20, plates: plates)
    var ladder: [Double] = [20]
    while ladder.last! < 140 { ladder.append(ladder.last! + 2.5) }
    #expect(nextLoadableBelow(100, loading: barbell, ladder: ladder) == 97.5)
    #expect(nextLoadableBelow(101, loading: barbell, ladder: ladder) == 100)
    #expect(nextLoadableBelow(20, loading: barbell, ladder: ladder) == 20)
    #expect(nextLoadableBelow(15, loading: barbell, ladder: ladder) == 20)
    // Fixed steps floor at one step, never the ladder's 0 rung.
    let stack = LoadingProfile(mode: "fixed_step", step: 5)
    #expect(nextLoadableBelow(40, loading: stack, ladder: [0, 5, 10]) == 35)
    #expect(nextLoadableBelow(5, loading: stack, ladder: [0, 5, 10]) == 5)
    #expect(nextLoadableBelow(7, loading: stack, ladder: [0, 5, 10]) == 5)
    #expect(nextLoadableBelow(26, loading: LoadingProfile(mode: "fixed_step", step: 2.5), ladder: []) == 25)
    #expect(nextLoadableBelow(20, loading: LoadingProfile(mode: "free"), ladder: []) == 18.75)
    #expect(nextLoadableBelow(1, loading: LoadingProfile(mode: "free"), ladder: []) == 0)
}

@Test func theStepDownCasesDecode() throws {
    let cases = try load("carry.json", as: [CarryCase].self)
    let stepped = cases.filter { $0.expected?.stepped != nil }
    #expect(stepped.count >= 10)
    for c in stepped {
        let expected = try #require(c.expected)
        let from = try #require(expected.stepped?.from)
        #expect(c.repLow != nil && c.loading != nil && c.ladder?.isEmpty == false, "\(c.name)")
        #expect(expected.weight < from.weight && expected.reps == c.repLow, "\(c.name)")
        #expect(c.below != nil, "\(c.name)")
    }
    // Every loading profile, and the cases that must carry unchanged.
    let modes = Set(cases.compactMap { $0.loading?.mode })
    #expect(modes == ["barbell", "fixed_step", "free"])
    #expect(cases.contains { $0.logged.contains { $0.amrap == true } && $0.expected?.stepped == nil })
}

/// Rule 4.
@Test func nextStationMatchesTypeScript() throws {
    struct Case: Decodable { var name: String; var open: [Bool]; var from: Int; var expected: Int? }
    let cases = try load("stations.json", as: [Case].self)
    #expect(cases.count > 5)
    for c in cases {
        #expect(nextStation(c.open, from: c.from) == c.expected, "\(c.name)")
    }
    #expect(cases.contains { $0.expected == nil })
}

/// Rule 6. `earlier` is the lift's other sets done today; the set just logged
/// is among `today` too, as `WatchSession.history(of:)` gives it.
@Test func asksForRirMatchesTypeScript() throws {
    struct Case: Decodable { var name: String; var earlier: [Logged]; var set: Logged; var leftToDo: Int; var expected: Bool }
    let cases = try load("rir.json", as: [Case].self)
    #expect(cases.count > 8)
    for c in cases {
        let earlier = c.earlier.enumerated().map { $1.asSet("e\($0)") }
        let logged = c.set.asSet("now")
        #expect(asksForRir(logged, today: earlier + [logged], leftToDo: c.leftToDo) == c.expected, "\(c.name)")
    }
    #expect(cases.contains { $0.expected } && cases.contains { !$0.expected })
}

/// Rule 5.
@Test func upNextMatchesTypeScript() throws {
    struct Next: Decodable { var station: Int; var name: String; var label: String; var weight: Double?; var reps: Int? }
    struct Case: Decodable { var name: String; var from: Int; var next: Next?; var stations: [WatchStation]; var expected: UpNext }
    let cases = try load("upnext.json", as: [Case].self)
    #expect(cases.count > 5)
    for c in cases {
        let next = c.next.map { UpNextSet(station: $0.station, name: $0.name, label: $0.label, weight: $0.weight, reps: $0.reps) }
        #expect(upNextFor(fromStation: c.from, next: next, stations: c.stations) == c.expected, "\(c.name)")
    }
    #expect(cases.contains { $0.next == nil && $0.expected == watchFinish })
}

/// The list's own Up next lines are `upNextFor` too: the port words every
/// set of every snapshot fixture as the phone did, from the list's numbers.
@Test func upNextWordsTheListAsThePhoneDid() throws {
    struct Case: Decodable { var name: String; var snapshot: WatchSnapshot }
    for c in try load("snapshots.json", as: [Case].self) {
        let sets = c.snapshot.sets
        for (index, set) in sets.enumerated() {
            let next = index + 1 < sets.count ? sets[index + 1] : nil
            let wording = upNextFor(
                fromStation: set.station,
                next: next.map { UpNextSet(station: $0.station, name: c.snapshot.lifts[$0.exerciseId]!.name, label: $0.label, weight: $0.weight, reps: $0.reps) },
                stations: c.snapshot.stations
            )
            #expect(wording == set.upNext, "\(c.name): \(set.id)")
        }
    }
}

@Test func backOffTargetMatchesTypeScript() throws {
    struct Case: Decodable {
        var name: String; var loading: LoadingProfile; var ladder: [Double]
        var top: Numbers; var steps: Int; var expected: Numbers; var roundedDown: Double
    }
    let cases = try load("scheme.json", as: [Case].self)
    #expect(cases.count > 5)
    for c in cases {
        let target = schemeTarget(top: (c.top.weight, c.top.reps), steps: c.steps, loading: c.loading, ladder: c.ladder)
        #expect(Numbers(weight: target.weight, reps: target.reps) == c.expected, "\(c.name)")
        #expect(loadableWeightDown(c.top.weight * 0.85, loading: c.loading, ladder: c.ladder) == c.roundedDown, "\(c.name): rounding")
    }
}

@Test func recordCheckMatchesTypeScript() throws {
    struct Case: Decodable { var name: String; var prior: RecordMarks?; var earlier: [Logged]; var set: Logged; var expected: SetRecord? }
    let cases = try load("records.json", as: [Case].self)
    #expect(cases.count > 5)
    for c in cases {
        let record = setBreaksRecord(c.set.asSet("now"), prior: c.prior, earlier: c.earlier.enumerated().map { $1.asSet("e\($0)") })
        #expect(record?.kind == c.expected?.kind, "\(c.name)")
        #expect(abs((record?.value ?? 0) - (c.expected?.value ?? 0)) < 1e-9, "\(c.name)")
        #expect(abs((record?.previous ?? 0) - (c.expected?.previous ?? 0)) < 1e-9, "\(c.name)")
    }
}

@Test func everySnapshotDecodes() throws {
    struct Case: Decodable { var name: String; var snapshot: WatchSnapshot }
    let cases = try load("snapshots.json", as: [Case].self)
    #expect(!cases.isEmpty)
    for c in cases {
        #expect(c.snapshot.version == WatchSnapshot.supportedVersion, "\(c.name)")
        #expect(!c.snapshot.sets.isEmpty, "\(c.name)")
        for set in c.snapshot.sets { #expect(c.snapshot.lifts[set.exerciseId] != nil, "\(c.name): \(set.id)") }
    }
    // Build 7's fields arrive: the plan, last time, the range, AMRAP, a step-down.
    let lifts = cases.flatMap { $0.snapshot.lifts.values }
    let sets = cases.flatMap(\.snapshot.sets)
    let bench = try #require(lifts.first { $0.lastTime != nil && $0.plan != nil })
    #expect(bench.plan == LiftPlan(kind: "add_weight", verb: "Go up", reason: "You hit 10 on every set at 97.5kg. Add 2.5kg."))
    #expect(bench.lastTime == LastTime(day: "2026-10-03", top: SetNumbers(weight: 97.5, reps: 8), sets: [97.5, 97.5, 97.5].enumerated().map { SetNumbers(weight: $1, reps: $0 == 2 ? 7 : 8) }))
    #expect(bench.repLow == 8)
    #expect(lifts.contains { $0.repLow == nil && $0.lastTime == nil })
    #expect(sets.contains { $0.amrap == true })
    #expect(sets.contains { $0.source == "stepped" })
    #expect(sets.filter { $0.amrap != nil }.allSatisfy { $0.amrap == true })
}

/// A snapshot from a build 6 phone, which has none of build 7's fields, still
/// decodes, and a session saved by build 6 restores with no focus and nothing skipped.
@Test func aBuild6SnapshotAndSessionStillDecode() throws {
    var object = try snapshotObject("two straight lifts")
    var lifts = try #require(object["lifts"] as? [String: [String: Any]])
    for key in lifts.keys {
        for field in ["plan", "lastTime", "repLow"] { lifts[key]?.removeValue(forKey: field) }
    }
    object["lifts"] = lifts
    let snapshot = try WatchSnapshot.decode(JSONSerialization.data(withJSONObject: object))
    #expect(snapshot.lifts.values.allSatisfy { $0.plan == nil && $0.lastTime == nil && $0.repLow == nil })

    let saved = try JSONSerialization.data(withJSONObject: ["snapshot": object, "logged": [
        "a-s0": ["setId": "a-s0", "type": "working", "isChild": false, "weight": 100, "reps": 5, "completedAt": 0],
    ]])
    let session = try JSONDecoder().decode(WatchSession.self, from: saved)
    #expect(session.focus == nil && session.skipped.isEmpty)
    #expect(session.remainingSets.count == snapshot.sets.count - 1)

    // And what this build saves reads back, the new fields with it.
    let again = try JSONDecoder().decode(WatchSession.self, from: JSONEncoder().encode(session))
    #expect(again == session)
}
