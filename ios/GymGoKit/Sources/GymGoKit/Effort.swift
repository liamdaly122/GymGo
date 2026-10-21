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

/// One workout's rating: what was picked, and what Health has. Kept in the
/// watch's state apart from the Done page's summary, so neither Done nor a
/// new session starting can lose a rating Health does not have yet.
public struct EffortRating: Codable, Sendable, Equatable {
    public var workoutId: String
    /// The latest pick on the Done page.
    public var picked: SessionEffort
    /// What Health holds, as far as the watch knows; nil until written.
    public var saved: SessionEffort?
    /// When it was last picked: one Health would not take is tried again
    /// for `EffortRating.retryFor`.
    public var pickedAt: Date

    public init(workoutId: String, picked: SessionEffort, saved: SessionEffort? = nil, pickedAt: Date) {
        self.workoutId = workoutId
        self.picked = picked
        self.saved = saved
        self.pickedAt = pickedAt
    }

    /// Health has the latest pick.
    public var isSettled: Bool { saved == picked }

    /// How long a rating Health would not take is tried again.
    public static let retryFor: TimeInterval = 7 * 24 * 3600
    /// How many ratings the state keeps.
    public static let kept = 20
}

extension WatchSummary {
    /// Easy, Solid and Max show while there is a Health workout to rate:
    /// being saved, or saved. A rating picked while it saves is written once
    /// it has.
    public var canRateEffort: Bool { health == .saving || health == .saved }
}

extension WatchAppState {
    /// The rating picked for a workout, if any.
    public func rating(for workoutId: String) -> EffortRating? {
        ratings.last { $0.workoutId == workoutId }
    }

    /// Ratings Health does not have yet, picked in the last week: tried
    /// again whenever the app comes to the front.
    public func unsettledRatings(now: Date) -> [EffortRating] {
        ratings.filter { !$0.isSettled && now.timeIntervalSince($0.pickedAt) <= EffortRating.retryFor }
    }
}
