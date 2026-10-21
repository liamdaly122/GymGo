import Foundation

/// How hard a whole session felt, rated on the Done page: one rating for the
/// workout, not one a set, which is how Liam asked for it.
///
/// It is saved to Apple Health as the workout's effort score, and nowhere
/// else: it never crosses to the phone, so there is no column for it, no
/// backup of it, and the progression engine never reads it. `loggedRir`
/// judges RIR set by set, and a feeling about the whole session must not
/// pass for one.
public enum SessionEffort: String, Codable, Sendable, CaseIterable {
    case easy, solid, max

    public var label: String {
        switch self {
        case .easy: "Easy"
        case .solid: "Solid"
        case .max: "Max"
        }
    }

    /// Apple's 1–10 effort score, which Fitness labels 1–3 Easy, 4–6
    /// Moderate, 7–8 Hard and 9–10 All Out, and adds to Training Load.
    /// Liam's choice (21 October 2026): evenly spaced, so an ordinary session
    /// does not inflate Training Load.
    public var score: Int {
        switch self {
        case .easy: 3
        case .solid: 6
        case .max: 9
        }
    }
}

/// The effort score Health holds for a workout, written by this app: which
/// rating, and its sample, so a change of mind replaces it rather than adding
/// a second.
public struct SavedEffort: Codable, Sendable, Equatable {
    public var effort: SessionEffort
    /// The Health sample's UUID.
    public var sampleId: String

    public init(effort: SessionEffort, sampleId: String) {
        self.effort = effort
        self.sampleId = sampleId
    }
}

extension WatchSummary {
    /// Easy, Solid and Max show while there is a Health workout to rate:
    /// being saved, or saved. A rating picked while it saves is written once
    /// it has.
    public var canRateEffort: Bool { health == .saving || health == .saved }

    /// The rating Health has now, when it is the one picked.
    public var effortInHealth: SessionEffort? {
        guard let effort, savedEffort?.effort == effort else { return nil }
        return effort
    }
}
