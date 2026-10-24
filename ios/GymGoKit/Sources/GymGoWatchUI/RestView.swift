#if os(watchOS)
import GymGoKit
import SwiftUI

/// The rest: the clock counting down by itself, what is next, and a record
/// in blue when the set just done was one. The watch counts down on its own,
/// so this works with the phone locked in a bag. Turning the Crown or tapping
/// "Up next" folds it into a blue countdown on the set screen, so the next
/// set can be dialled in while resting. Wrist-down it keeps only the clock.
///
/// After a lift's last set it also asks how many reps were left (`RirAsk`),
/// 0 to 4 under the record line, and the clock shrinks a step to make room.
/// On a 45 mm screen or larger Up next keeps all three lines: the next
/// station's kit and work, and its setup note or last time, matter most on
/// this rest. Below 240 points tall (41 mm and smaller) it keeps only the
/// next lift's name, and on a 40 mm (162 × 197 points) the clock shrinks
/// further, so Skip stays whole with a record line too; checked in the 40,
/// 45 and 49 mm simulators.
struct RestView: View {
    let store: WatchSessionStore
    let rest: RestState
    let showSets: () -> Void

    @Environment(\.isLuminanceReduced) private var dimmed
    @State private var crown = 0.0
    @FocusState private var focused: Bool

    var body: some View {
        let record = store.state.lastRecord
        // Not wrist-down, when nothing here can be tapped.
        let ask = dimmed ? nil : store.rirAsk
        // Up next gives way to the question only where both will not fit.
        let trimmed = ask != nil && Theme.screenHeight < 240
        VStack(spacing: 2) {
            // The clock's row: what this is, and the heart rate.
            HStack(spacing: 6) {
                Text(record == nil ? "Rest" : "New record")
                    .font(Theme.text(13, semiBold: true))
                    .textCase(.uppercase)
                    .foregroundStyle(record == nil ? Theme.muted : Theme.hot)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                    .layoutPriority(1)
                    .accessibilityHidden(record != nil)
                HeartRateBadge(workout: store.workout)
                Spacer(minLength: 0)
            }
            .padding(.trailing, Theme.screenWidth < 190 ? 44 : 50)

            // The last ten seconds turn blue. The schedule starts now: with
            // only the future moment in it, the first frame is drawn as of then.
            TimelineView(.explicit([Date(), rest.endsAt.addingTimeInterval(-10)].sorted())) { context in
                let closing = context.date >= rest.endsAt.addingTimeInterval(-10)
                countdown(to: rest.endsAt)
                    .font(Theme.number(clockSize(record: record != nil, asking: ask != nil)))
                    .foregroundStyle(closing ? Theme.hot : Theme.chalk)
                    .monospacedDigit()
                    .multilineTextAlignment(.center)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                    .accessibilityLabel("Rest")
                    .accessibilityAddTraits(.updatesFrequently)
            }

            if let record {
                Text(recordLine(record))
                    .font(Theme.text(12, semiBold: true))
                    .foregroundStyle(Theme.hot)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                    .accessibilityLabel("New record. \(recordLine(record))")
            }

            if let ask {
                RirQuestion(store: store, ask: ask)
            }

            Button {
                store.touched()
                showSets()
            } label: {
                // While it asks on a small screen, only the next lift's name.
                VStack(spacing: 0) {
                    if !trimmed {
                        Text("Up next · \(upNextDetail)")
                            .font(Theme.text(11))
                            .foregroundStyle(Theme.muted)
                            .lineLimit(1)
                    }
                    Text(rest.upNext.name)
                        .font(Theme.display(16))
                        .textCase(.uppercase)
                        .foregroundStyle(Theme.chalk)
                        .lineLimit(1)
                        .accessibilityLabel(trimmed ? "Up next, \(rest.upNext.name), \(upNextDetail)" : rest.upNext.name)
                    if !trimmed, let note = store.setInHand?.restNote(after: rest) {
                        Text(note)
                            .font(Theme.text(11))
                            .foregroundStyle(Theme.muted)
                            .lineLimit(1)
                    }
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(.plain)
            .accessibilityHint("Shows the next set")

            Spacer(minLength: 2)

            if !dimmed {
                HStack(spacing: 6) {
                    // For 5 s after the set: "Logged · Undo" in the place of +30s.
                    UndoOr(store: store, height: 40) {
                        Button {
                            store.addRest()
                        } label: {
                            Text("+30s")
                                .font(Theme.display(18))
                                .frame(maxWidth: .infinity, minHeight: 40)
                        }
                        .raisedButton()
                        .accessibilityLabel("Add 30 seconds")
                    }

                    Button {
                        store.skipRest()
                    } label: {
                        Text("Skip")
                            .font(Theme.display(18, extraBold: true))
                            .textCase(.uppercase)
                            .frame(maxWidth: .infinity, minHeight: 40)
                    }
                    .chalkButton()
                    .handGestureShortcut(.primaryAction)
                    .accessibilityLabel("Skip rest")
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .focusable()
        .focusEffectDisabled()
        .focused($focused)
        .digitalCrownRotation($crown, from: -1000, through: 1000, by: 1, sensitivity: .low, isContinuous: true, isHapticFeedbackEnabled: false)
        .onChange(of: crown) {
            guard abs(crown) >= 1, !dimmed else { return }
            store.touched()
            showSets()
        }
        .onAppear {
            crown = 0
            focused = true
        }
    }

    /// `SetInHand.upNextDetail(after:)`: at the same station, what the set
    /// screen will start at now; from another, the station's outline.
    private var upNextDetail: String {
        store.setInHand?.upNextDetail(after: rest) ?? rest.upNext.detail
    }

    /// The countdown: smaller under a record line, and smaller again while
    /// "Reps left" asks, most on a screen under 41 mm's 215 points, so Skip
    /// stays whole on screen. It scales down further by itself, never wraps.
    private func clockSize(record: Bool, asking: Bool) -> CGFloat {
        guard asking else { return record ? 54 : 64 }
        if Theme.screenHeight < 215 { return 36 }
        return record ? 48 : 54
    }
}

/// "Reps left · Bench Press" and 0 to 4, after a lift's last set: a tap
/// picks (blue), the same again takes it back, and leaving it records
/// nothing. The answer goes to the phone once the lifter moves on, into that
/// set's reps in reserve, where the progression engine reads it. On the rest,
/// and where Finish is when no rest followed the set. Raised chips: Skip, or
/// Finish, stays the one chalk button.
struct RirQuestion: View {
    let store: WatchSessionStore
    let ask: RirAsk

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(ask.heading)
                .font(Theme.text(11, semiBold: true))
                .textCase(.uppercase)
                .foregroundStyle(Theme.muted)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .accessibilityHidden(true)
            ChoiceRow(
                choices: rirValues, picked: ask.picked, label: { String($0) }, spoken: ask.spokenChoice, clears: true,
                height: Theme.screenWidth < 190 ? 26 : 28
            ) {
                store.pickRir($0, setId: ask.setId)
            }
            .accessibilityElement(children: .contain)
            .accessibilityLabel(ask.spokenQuestion)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// What a record beat: "102.5kg, was 100". Said on the rest, and on the set
/// screen when no rest follows the set that set it.
func recordLine(_ record: SetRecord) -> String {
    switch record.kind {
    case .weight: "\(formatWeight(record.value))kg, was \(formatWeight(record.previous))"
    case .e1rm: "Est. max \(formatWeight((record.value * 10).rounded() / 10))kg"
    case .reps: "\(Int(record.value)) reps, was \(Int(record.previous))"
    }
}
#endif
