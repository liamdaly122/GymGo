import Foundation
#if canImport(UserNotifications)
import UserNotifications
#endif

// Training-day reminders on the iPhone. The web app works them out
// (src/domain/reminders.ts) and books them (src/platform/notifications.ts),
// and leaves its plan in UserDefaults. While the phone is locked its
// JavaScript is frozen, so a session started on the watch then would leave
// the wrong reminders waiting. Native code keeps one rule for that, ported
// here and held to the TypeScript by fixtures/watch/reminders.json: what an
// event from the watch does to the reminders waiting.

/// One reminder, as `Reminder` in src/domain/reminders.ts.
public struct Reminder: Codable, Equatable, Sendable {
    /// The day as a number times ten, plus 1 for a session or 2 for the
    /// streak nudge. As a string, the notification request's identifier,
    /// which is how the Capacitor plugin books it too.
    public var id: Int
    /// "session" or "streak".
    public var kind: String
    /// The local day it comes on, YYYY-MM-DD.
    public var day: String
    /// When it comes, ISO.
    public var at: String
    public var title: String
    public var body: String
}

/// The plan the web app leaves for native code, as `StoredReminderPlan`.
public struct ReminderPlan: Codable, Equatable, Sendable {
    /// `REMINDER_PLAN_VERSION`. A plan of any other shape is left alone.
    public static let version = 1

    public var v: Int
    /// When the web app made it, ISO: which plan a swap was made against.
    public var madeAt: String
    /// The routine of the session up next, which the watch is offered to start.
    public var routineId: String?
    /// The block's workout under way as the plan was made.
    public var underWay: String?
    /// What the web app booked.
    public var pending: [Reminder]
    /// What to have waiting once the session up next is under way.
    public var afterStart: [Reminder]
}

/// Native code's note of a swap, as `ReminderSwap`: the plan, and the
/// workout whose start on the watch made it.
public struct ReminderSwap: Codable, Equatable, Sendable {
    public var madeAt: String
    public var workoutId: String
}

public enum ReminderRules {
    /// A reminder closer than this is not booked (`REMINDER_LEAD_MS`).
    public static let lead: TimeInterval = 60

    /// `remindersAfterWatchEvent`: the reminders to have waiting after
    /// `event`, and the note of the swap to keep. Nil leaves both as they are.
    ///
    /// - The watch starts the session up next: the plan's `afterStart` from
    ///   the day after the start, none whose time has gone.
    /// - The watch throws that workout away, the plan unchanged since: the
    ///   plan's own again, those still to come.
    /// - The watch throws away the plan's workout under way: nothing waits
    ///   until the web app runs and books afresh.
    public static func afterWatchEvent(
        _ event: WatchEvent, plan: ReminderPlan, swap: ReminderSwap?, now: Date, timeZone: TimeZone = .current
    ) -> (reminders: [Reminder], swap: ReminderSwap?)? {
        let toCome = { (reminder: Reminder) in WatchSession.date(reminder.at).timeIntervalSince(now) >= lead }
        switch event.kind {
        case .startWorkout:
            guard let routineId = plan.routineId, event.routineId == routineId else { return nil }
            let day = localDay(WatchSession.date(event.at), timeZone: timeZone)
            return (
                plan.afterStart.filter { $0.day > day && toCome($0) },
                ReminderSwap(madeAt: plan.madeAt, workoutId: event.workoutId)
            )
        case .discard:
            if let swap, swap.madeAt == plan.madeAt, swap.workoutId == event.workoutId {
                return (plan.pending.filter(toCome), nil)
            }
            if plan.underWay == event.workoutId { return ([], nil) }
            return nil
        case .completeSet, .rateSet, .skipRest, .finish:
            return nil
        }
    }
}

/// Where reminders are booked: iOS's notification center, or a stand-in in
/// the tests.
public protocol ReminderBooking: Sendable {
    /// Takes the reminders `cancelled` names off, and books `reminders`.
    func replace(_ cancelled: [String], with reminders: [Reminder])
}

/// Applies `ReminderRules` to the reminders waiting on the phone. WatchLink
/// hands it each event the watch sends as it lands, even while the web view
/// is frozen or was never loaded.
public final class TrainingReminders: @unchecked Sendable {
    public static let shared = TrainingReminders()

    /// The plan, where the web app's Preferences keeps it:
    /// "CapacitorStorage." + `REMINDER_PLAN_KEY` (src/platform/notifications.ts).
    public static let planKey = "CapacitorStorage.gymgo.reminderPlan"
    /// The note of a swap. Native code's alone: the web app books afresh,
    /// with a new plan, whenever it runs.
    public static let swapKey = "gymgo.reminders.swap"

    private let defaults: UserDefaults
    private let booking: ReminderBooking
    /// Events are dealt with one at a time, in the order they landed.
    private let queue = DispatchQueue(label: "com.liamdaly.gymgo.reminders")

    public init(defaults: UserDefaults = .standard, booking: ReminderBooking = NotificationCenterBooking()) {
        self.defaults = defaults
        self.booking = booking
    }

    /// One event from the watch, as the JSON it sent. Returns at once.
    public func watchEvent(_ json: String) {
        let now = Date()
        queue.async { self.apply(json, now: now) }
    }

    /// The work of `watchEvent`, done before it returns.
    func apply(_ json: String, now: Date, timeZone: TimeZone = .current) {
        // No plan: reminders are off, or the web app has never booked any.
        guard let event = decode(WatchEvent.self, from: json),
              let plan = decode(ReminderPlan.self, from: defaults.string(forKey: Self.planKey)),
              plan.v == ReminderPlan.version else { return }
        let swap = decode(ReminderSwap.self, from: defaults.string(forKey: Self.swapKey))
        guard let outcome = ReminderRules.afterWatchEvent(event, plan: plan, swap: swap, now: now, timeZone: timeZone) else {
            return
        }
        // Every reminder the plan could have waiting, of either list. One
        // booked again with the same identifier replaces itself.
        let booked = Set(outcome.reminders.map { String($0.id) })
        let cancelled = Set((plan.pending + plan.afterStart).map { String($0.id) }).subtracting(booked)
        booking.replace(cancelled.sorted(), with: outcome.reminders)
        if let note = outcome.swap, let data = try? JSONEncoder().encode(note) {
            defaults.set(String(decoding: data, as: UTF8.self), forKey: Self.swapKey)
        } else {
            defaults.removeObject(forKey: Self.swapKey)
        }
    }

    private func decode<Value: Decodable>(_ type: Value.Type, from json: String?) -> Value? {
        guard let json, let data = json.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }
}

#if canImport(UserNotifications)
/// iOS's notification center, booked as the Capacitor plugin books them: the
/// ID as the request's identifier, the system's sound, at the reminder's time.
public struct NotificationCenterBooking: ReminderBooking {
    public init() {}

    public func replace(_ cancelled: [String], with reminders: [Reminder]) {
        let center = UNUserNotificationCenter.current()
        if !cancelled.isEmpty { center.removePendingNotificationRequests(withIdentifiers: cancelled) }
        for reminder in reminders {
            let content = UNMutableNotificationContent()
            content.title = reminder.title
            content.body = reminder.body
            content.sound = .default
            let when = Calendar.current.dateComponents(
                [.year, .month, .day, .hour, .minute, .second], from: WatchSession.date(reminder.at)
            )
            let request = UNNotificationRequest(
                identifier: String(reminder.id),
                content: content,
                trigger: UNCalendarNotificationTrigger(dateMatching: when, repeats: false)
            )
            center.add(request) { error in
                if let error { print("GymGo: could not book a reminder: \(error)") }
            }
        }
    }
}
#endif
