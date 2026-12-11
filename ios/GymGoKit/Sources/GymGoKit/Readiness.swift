import Foundation

// Readiness on the Today page: Rough, OK or Good, picked before Start, with
// last night's sleep, heart rate variability and resting heart rate beside
// it. The figures are evidence, never a choice: the watch never picks for
// the lifter, because every session called rough is left out of the failure
// count, so a pick made for them could hold a deload off.

extension Readiness {
    /// The phone's own word for it (`READINESS_CHOICES`).
    public var label: String {
        switch self {
        case .low: "Rough"
        case .normal: "OK"
        case .high: "Good"
        }
    }

    /// What the Today page says once it is picked: only Rough moves a number.
    public var answer: String {
        self == .low ? "10% lighter today" : "As planned"
    }
}

/// Rough, OK or Good, picked on the Today page for the session it offers.
/// A pick is for that offer on that day: a session not trained rolls forward
/// under the same key, and yesterday's Rough says nothing about today.
public struct ReadinessPick: Codable, Sendable, Equatable {
    /// The offer it was picked for (`WatchReady.key`).
    public var key: String
    public var readiness: Readiness
    /// The lifter's day it was picked on, "2026-10-14".
    public var day: String

    public init(key: String, readiness: Readiness, day: String) {
        self.key = key
        self.readiness = readiness
        self.day = day
    }
}

// MARK: - Last night, from Health

/// A reading from Health: a value over its span (heart rate variability in
/// milliseconds, resting heart rate in beats per minute).
public struct HealthReading: Sendable, Equatable {
    public var start: Date
    public var end: Date
    public var value: Double

    public init(start: Date, end: Date, value: Double) {
        self.start = start
        self.end = end
        self.value = value
    }
}

/// Last night's sleep, heart rate variability and resting heart rate, each
/// beside its usual, as Health gave them when last read.
public struct ReadinessEvidence: Codable, Sendable, Equatable {
    public struct Figure: Codable, Sendable, Equatable {
        /// Last night's, or the latest.
        public var last: Double?
        /// The 30 days before it, on average. Nil with fewer than
        /// `ReadinessEvidence.fewestDays` days of it to go on.
        public var usual: Double?

        public init(last: Double?, usual: Double?) {
            self.last = last
            self.usual = usual
        }
    }

    /// How far back "usual" looks.
    public static let usualDays = 30
    /// The fewest days a usual is worked out from: fewer says little.
    public static let fewestDays = 3
    /// Asleep spans this close together are one night: waking in the night
    /// does not end it.
    public static let nightGap: TimeInterval = 2 * 3600
    /// Less sleep than this is a nap, not a night.
    public static let nightAtLeast: TimeInterval = 3 * 3600

    /// When Health was read.
    public var readAt: Date
    /// Seconds asleep last night: the latest night that ended in the 24
    /// hours before.
    public var sleep: Figure
    /// Heart rate variability (SDNN, ms), the average of the readings taken
    /// while asleep that night.
    public var hrv: Figure
    /// Resting heart rate (bpm), the latest of the last 36 hours: Health
    /// works it out once a day.
    public var restingHeartRate: Figure

    public init(readAt: Date, sleep: Figure, hrv: Figure, restingHeartRate: Figure) {
        self.readAt = readAt
        self.sleep = sleep
        self.hrv = hrv
        self.restingHeartRate = restingHeartRate
    }

    /// Nothing to show: no figure for last night. Health says nothing at all
    /// when it may not be read, so this is also what a refusal looks like.
    public var isEmpty: Bool { sleep.last == nil && hrv.last == nil && restingHeartRate.last == nil }

    /// Read on this day of the lifter's: last night's figures stay last
    /// night's all day, and are never shown the next.
    public func isCurrent(now: Date, timeZone: TimeZone = .current) -> Bool {
        localDay(readAt, timeZone: timeZone) == localDay(now, timeZone: timeZone)
    }
}

/// One night: from the first span asleep to the last, and the time asleep in it.
struct Night: Equatable {
    var start: Date
    var end: Date
    var asleep: TimeInterval
}

/// The spans asleep, from every source, as nights: overlapping spans merged
/// (a phone and a watch can both record a night), and spans within
/// `nightGap` of each other one night. Nothing after `now` counts.
func nights(_ asleep: [DateInterval], now: Date) -> [Night] {
    let spans = asleep
        .compactMap { span -> DateInterval? in
            let end = min(span.end, now)
            return end > span.start ? DateInterval(start: span.start, end: end) : nil
        }
        .sorted { $0.start < $1.start }
    var merged: [DateInterval] = []
    for span in spans {
        if let last = merged.last, span.start <= last.end {
            merged[merged.count - 1] = DateInterval(start: last.start, end: max(last.end, span.end))
        } else {
            merged.append(span)
        }
    }
    var found: [Night] = []
    for span in merged {
        if let last = found.last, span.start.timeIntervalSince(last.end) <= ReadinessEvidence.nightGap {
            found[found.count - 1].end = span.end
            found[found.count - 1].asleep += span.duration
        } else {
            found.append(Night(start: span.start, end: span.end, asleep: span.duration))
        }
    }
    return found
}

/// The average of what there is, or nil with fewer than `fewestDays` of it.
private func usual(_ values: [Double]) -> Double? {
    values.count >= ReadinessEvidence.fewestDays ? values.reduce(0, +) / Double(values.count) : nil
}

private func average(_ values: [Double]) -> Double? {
    values.isEmpty ? nil : values.reduce(0, +) / Double(values.count)
}

extension ReadinessEvidence {
    /// Last night and the usual, from what Health holds for the last 31 days.
    ///
    /// - Sleep: the latest night with three hours' sleep or more among those
    ///   that ended in the 24 hours before `now`, so neither an afternoon nap
    ///   nor yesterday's lie-in stands in for it (with none that long, the
    ///   longest there is); and the usual night's: each of the 30 days before
    ///   it, the longest night that ended that day, averaged.
    /// - Heart rate variability: the average of the readings taken during
    ///   last night, and of each earlier usual night's the same way. No night,
    ///   no figure: daytime readings are not comparable.
    /// - Resting heart rate: Health's latest, from the 36 hours before `now`,
    ///   and the average of each other day's in the 30 before it.
    public static func from(
        asleep: [DateInterval], hrv: [HealthReading], restingHeartRate: [HealthReading],
        now: Date, timeZone: TimeZone = .current
    ) -> ReadinessEvidence {
        let all = nights(asleep, now: now)
        let recent = all.filter { now.timeIntervalSince($0.end) <= 24 * 3600 }
        let lastNight = recent.last { $0.asleep >= nightAtLeast } ?? recent.max { $0.asleep < $1.asleep }
        let cutoff = lastNight?.start ?? now.addingTimeInterval(-24 * 3600)
        let since = cutoff.addingTimeInterval(-Double(usualDays) * 24 * 3600)

        // The usual nights: the longest to end on each day before last night.
        var longest: [String: Night] = [:]
        for night in all where night.end <= cutoff && night.end > since {
            let day = localDay(night.end, timeZone: timeZone)
            if longest[day].map({ $0.asleep < night.asleep }) ?? true { longest[day] = night }
        }
        let usualNights = longest.values.sorted { $0.start < $1.start }

        func hrvDuring(_ night: Night) -> Double? {
            average(hrv.filter { $0.start >= night.start && $0.start <= night.end }.map(\.value))
        }

        // Health's resting heart rate is a day's: it can span the day so far.
        // A day is the one it starts on.
        let latestResting = restingHeartRate
            .filter { $0.start <= now && now.timeIntervalSince($0.end) <= 36 * 3600 }
            .max { $0.end < $1.end }
        let latestDay = latestResting.map { localDay($0.start, timeZone: timeZone) }
        let restingSince = now.addingTimeInterval(-Double(usualDays + 1) * 24 * 3600)
        var restingByDay: [String: [Double]] = [:]
        for reading in restingHeartRate where reading.start > restingSince && reading.start <= now {
            let day = localDay(reading.start, timeZone: timeZone)
            if day != latestDay { restingByDay[day, default: []].append(reading.value) }
        }

        return ReadinessEvidence(
            readAt: now,
            sleep: Figure(last: lastNight?.asleep, usual: usual(usualNights.map(\.asleep))),
            hrv: Figure(last: lastNight.flatMap(hrvDuring), usual: usual(usualNights.compactMap(hrvDuring))),
            restingHeartRate: Figure(
                last: latestResting?.value,
                usual: usual(restingByDay.values.compactMap(average))
            )
        )
    }

    // MARK: - As the Today page says it

    /// "6:10": hours and minutes asleep.
    public static func sleepText(_ seconds: Double?) -> String {
        guard let seconds else { return "--" }
        let minutes = Int((seconds / 60).rounded())
        return "\(minutes / 60):\(String(format: "%02d", minutes % 60))"
    }

    /// "38": a whole number, or "--".
    public static func wholeText(_ value: Double?) -> String {
        value.map { String(Int($0.rounded())) } ?? "--"
    }

    /// The three figures, as the Today page shows them: sleep, HRV, resting.
    public var lastTexts: [String] {
        [Self.sleepText(sleep.last), Self.wholeText(hrv.last), Self.wholeText(restingHeartRate.last)]
    }

    /// "usual 7:20 · 52 · 54", or nil with no usual for any of them.
    public var usualLine: String? {
        guard sleep.usual != nil || hrv.usual != nil || restingHeartRate.usual != nil else { return nil }
        return "usual " + [Self.sleepText(sleep.usual), Self.wholeText(hrv.usual), Self.wholeText(restingHeartRate.usual)]
            .joined(separator: " · ")
    }

    /// What VoiceOver reads: each figure in words, beside its usual.
    public var spoken: String {
        func hours(_ seconds: Double?) -> String? {
            guard let seconds else { return nil }
            let minutes = Int((seconds / 60).rounded())
            return "\(minutes / 60) hours \(minutes % 60) minutes"
        }
        func part(_ name: String, _ last: String?, _ usual: String?) -> String? {
            guard let last else { return nil }
            return "\(name) \(last)" + (usual.map { ", usual \($0)" } ?? "")
        }
        let whole = { (value: Double?, unit: String) in value.map { "\(Int($0.rounded())) \(unit)" } }
        let parts = [
            part("Slept", hours(sleep.last), hours(sleep.usual)),
            part("Heart rate variability", whole(hrv.last, "milliseconds"), whole(hrv.usual, "milliseconds")),
            part("Resting heart rate", whole(restingHeartRate.last, "beats a minute"), whole(restingHeartRate.usual, "beats a minute")),
        ].compactMap { $0 }
        return "Last night. " + parts.joined(separator: ". ")
    }
}
