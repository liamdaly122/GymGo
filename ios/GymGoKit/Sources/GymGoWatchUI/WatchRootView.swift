#if os(watchOS)
import GymGoKit
import SwiftUI

/// The watch app's one screen: the summary of a session just ended; else
/// the workout, as horizontal pages like Apple's Workout app; else, with
/// nothing running, today's session and the week as vertical pages.
public struct WatchRootView: View {
    let store: WatchSessionStore
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.isLuminanceReduced) private var dimmed

    public init(store: WatchSessionStore) {
        self.store = store
    }

    public var body: some View {
        Group {
            if let summary = store.state.summary {
                SummaryView(store: store, summary: summary)
            } else if store.session != nil {
                WorkoutPages(store: store)
            } else {
                IdlePages(store: store)
            }
        }
        // The system's own controls (a sheet's close button) stay raised:
        // blue on a button would blur the one signal blue carries.
        .tint(Theme.raised)
        .background(Theme.ground)
        .onChange(of: scenePhase, initial: true) { screenChanged() }
        .onChange(of: dimmed) { screenChanged() }
    }

    private func screenChanged() {
        store.screenChanged(awake: scenePhase == .active && !dimmed)
    }
}

/// "Logged · Undo" for the 5 s after a set is logged on the wrist, in the
/// place of `content`, which comes back when the window closes. Raised, not
/// chalk: it is there, but it is not the next thing to press.
struct UndoOr<Content: View>: View {
    let store: WatchSessionStore
    let height: CGFloat
    @ViewBuilder let content: () -> Content

    var body: some View {
        if let window = store.state.undo, window.until > Date() {
            // The store closes the window on time; this hides it on time
            // even if the app was held up.
            TimelineView(.explicit([Date(), window.until])) { context in
                if context.date < window.until {
                    Button {
                        store.undoLastSet()
                    } label: {
                        Text("Logged · Undo")
                            .font(Theme.display(18))
                            .textCase(.uppercase)
                            .lineLimit(1)
                            .minimumScaleFactor(0.6)
                            .frame(maxWidth: .infinity, minHeight: height)
                    }
                    .raisedButton()
                    .accessibilityLabel("Logged. Undo")
                    .accessibilityHint("Takes the set back")
                } else {
                    content()
                }
            }
        } else {
            content()
        }
    }
}

/// A countdown to `end` that never builds a backwards range once `end` has passed.
func countdown(to end: Date) -> Text {
    let now = Date()
    return Text(timerInterval: now...max(now, end), countsDown: true)
}

/// A solid button at exactly the size its label asks for: the system's
/// bordered styles pad it, and on a watch every point counts.
struct SolidButtonStyle: ButtonStyle {
    let fill: Color
    let text: Color

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(text)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(fill))
            .contentShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .opacity(configuration.isPressed ? 0.7 : 1)
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
    }
}

/// One of a few answers, the picked one marked as the set screen marks the
/// tile the Crown moves: a blue edge and blue type. Blue is "where you are",
/// a state, never the next thing to press.
struct ChoiceButtonStyle: ButtonStyle {
    let picked: Bool

    func makeBody(configuration: Configuration) -> some View {
        let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)
        return configuration.label
            .foregroundStyle(picked ? Theme.hot : Theme.chalk)
            .background(shape.fill(Theme.raised))
            .overlay(shape.strokeBorder(picked ? Theme.hot : .clear, lineWidth: 2))
            .contentShape(shape)
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}

/// A row of answers to one question, picked by tapping: Rough / OK / Good
/// before Start, Easy / Solid / Max after it, 0 to 4 reps left on the rest.
/// `spoken` names each answer for VoiceOver where its label alone says too
/// little ("2"); `clears` tells VoiceOver that the answer picked, tapped
/// again, is taken back.
struct ChoiceRow<Choice: Hashable>: View {
    let choices: [Choice]
    let picked: Choice?
    let label: (Choice) -> String
    var spoken: ((Choice) -> String)? = nil
    var clears = false
    let height: CGFloat
    let pick: (Choice) -> Void

    var body: some View {
        HStack(spacing: 4) {
            ForEach(choices, id: \.self) { choice in
                Button {
                    pick(choice)
                } label: {
                    Text(label(choice))
                        .font(Theme.display(16))
                        .textCase(.uppercase)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                        .frame(maxWidth: .infinity, minHeight: height)
                }
                .buttonStyle(ChoiceButtonStyle(picked: picked == choice))
                .accessibilityLabel(spoken?(choice) ?? label(choice))
                .accessibilityAddTraits(picked == choice ? .isSelected : [])
                .accessibilityHint(clears && picked == choice ? "Tap again to clear" : "")
            }
        }
    }
}

extension View {
    /// Chalk: the one thing to press next.
    func chalkButton() -> some View { buttonStyle(SolidButtonStyle(fill: Theme.chalk, text: Theme.ground)) }
    /// Raised: there, but not the next thing.
    func raisedButton() -> some View { buttonStyle(SolidButtonStyle(fill: Theme.raised, text: Theme.chalk)) }
}
#endif
