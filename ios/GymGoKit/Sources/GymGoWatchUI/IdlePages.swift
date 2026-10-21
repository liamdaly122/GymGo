#if os(watchOS)
import GymGoKit
import SwiftUI

/// No workout running: vertical pages, turned by the Crown. Today first,
/// with START; then the session's exercises; then the week. The phone
/// decides what is next and sends it; the watch only shows it.
struct IdlePages: View {
    let store: WatchSessionStore

    var body: some View {
        NavigationStack {
            TabView {
                TodayPage(store: store)
                    .containerBackground(Theme.ground, for: .tabView)
                ExercisesPage(ready: store.state.home?.ready)
                    .containerBackground(Theme.ground, for: .tabView)
                WeekPage(week: store.state.home?.week ?? [])
                    .containerBackground(Theme.ground, for: .tabView)
            }
            .tabViewStyle(.verticalPage)
        }
    }
}

// MARK: - Today

struct TodayPage: View {
    let store: WatchSessionStore
    @State private var confirmingEarly = false

    /// 44 mm and smaller: under 190 points wide.
    private var compact: Bool { Theme.screenWidth < 190 }
    /// Last night's figures need the height of a 41 mm screen, and their
    /// usuals that of a 45 mm one: on anything shorter they give way, so
    /// Start always stays whole on screen.
    private var showsFigures: Bool { Theme.screenHeight >= 215 }
    private var showsUsual: Bool { Theme.screenHeight >= 240 }

    var body: some View {
        // Re-read every minute, so the page turns over at midnight.
        TimelineView(.everyMinute) { context in
            let card = store.state.todayCard(now: context.date)
            content(card, now: context.date)
        }
        // Last night's figures, read again when a session to start arrives.
        .task(id: store.state.home?.ready?.key) { store.refreshEvidence() }
    }

    @ViewBuilder
    private func content(_ card: TodayCard, now: Date) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            if !card.doneToday.isEmpty, card.kind == .ready {
                Text("Done today · \(card.doneToday.joined(separator: ", "))")
                    .font(Theme.text(12))
                    .foregroundStyle(Theme.muted)
                    .lineLimit(1)
            }
            Text(card.heading)
                .font(Theme.text(13, semiBold: true))
                .foregroundStyle(card.kind == .ready && card.startLabel == "Start" ? Theme.hot : Theme.muted)
                .lineLimit(1)
            if let movedFrom = card.movedFrom {
                Text(movedFrom)
                    .font(Theme.text(12))
                    .foregroundStyle(Theme.hot)
                    .lineLimit(1)
            }
            if let title = card.title {
                Text(title)
                    .font(Theme.display(30, extraBold: true))
                    .textCase(.uppercase)
                    .foregroundStyle(card.kind == .ready ? Theme.chalk : Theme.muted)
                    .lineLimit(2)
                    .minimumScaleFactor(0.6)
                    .accessibilityAddTraits(.isHeader)
            }
            if let detail = card.detail {
                Text(detail)
                    .font(Theme.text(13))
                    .foregroundStyle(Theme.muted)
                    .lineLimit(1)
            }
            if let message = card.message {
                Text(message)
                    .font(Theme.text(14))
                    .foregroundStyle(Theme.chalk)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if !card.doneToday.isEmpty, card.kind != .ready {
                Text(card.doneToday.joined(separator: ", "))
                    .font(Theme.text(12))
                    .foregroundStyle(Theme.muted)
                    .lineLimit(2)
            }

            Spacer(minLength: 4)

            // A Health workout already recording is taken over by Start;
            // with nothing to start, it can be ended here.
            if store.workout.isRunning, !card.canStart {
                strayRecording
            } else if card.canStart, let label = card.startLabel, let title = card.title {
                readiness(now: now)
                Button {
                    if label == "Start" { store.startToday() } else { confirmingEarly = true }
                } label: {
                    // 44, not 48: the readiness question above it takes the room.
                    Text(label)
                        .font(Theme.display(22, extraBold: true))
                        .textCase(.uppercase)
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
                .chalkButton()
                .handGestureShortcut(.primaryAction)
                .accessibilityLabel("\(label) \(title)")
                .confirmationDialog("Start \(title) early?", isPresented: $confirmingEarly) {
                    Button("Start early") { store.startToday() }
                    Button("Not yet", role: .cancel) {}
                } message: {
                    Text("It is planned for \(card.heading.replacingOccurrences(of: "Next · ", with: "")).")
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(.horizontal, 4)
    }

    /// How today is going: Rough, OK or Good, picked or not before Start, and
    /// last night's figures beside it. Only Rough moves a number (the phone
    /// sent the offer's rough day with it), and the page says so; nothing is
    /// ever picked for the lifter.
    private func readiness(now: Date) -> some View {
        let picked = store.state.readiness(for: store.state.home?.ready, now: now)
        return VStack(alignment: .leading, spacing: 2) {
            Text(picked?.answer ?? "How's today?")
                .font(Theme.text(11, semiBold: true))
                .textCase(.uppercase)
                .foregroundStyle(picked == .low ? Theme.hot : Theme.muted)
                .lineLimit(1)
                .accessibilityHidden(true)
            ChoiceRow(choices: Readiness.allCases, picked: picked, label: \.label, height: compact ? 26 : 28) {
                store.pickReadiness($0)
            }
            .accessibilityElement(children: .contain)
            .accessibilityLabel(picked.map { "How's today? \($0.answer)" } ?? "How's today?")
            if showsFigures, let evidence = store.state.evidence(now: now) {
                LastNight(evidence: evidence, showsUsual: showsUsual)
            }
        }
    }

    /// The phone opened the app for a workout and none followed: Health is
    /// recording with nothing behind it. Say so, and offer to end it: not
    /// saved, since nothing logged stands behind it, and the button says
    /// that itself (`StrayRecording`). One whose workout the phone ended
    /// ends by itself once it has waited (`strayRecordingWait`).
    private var strayRecording: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(StrayRecording.caption)
                .font(Theme.text(12))
                .foregroundStyle(Theme.muted)
            Button {
                store.endStrayRecording()
            } label: {
                Text(StrayRecording.endLabel)
                    .font(Theme.display(20))
                    .textCase(.uppercase)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                    .frame(maxWidth: .infinity, minHeight: 40)
            }
            .raisedButton()
            .accessibilityLabel(StrayRecording.endSpoken)
        }
    }
}

/// Last night, as Health saw it: sleep, heart rate variability and resting
/// heart rate, each beside the lifter's usual. Evidence for the readiness
/// question, never an answer to it.
struct LastNight: View {
    let evidence: ReadinessEvidence
    let showsUsual: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 4) {
                ForEach(Array(zip(["Sleep", "HRV", "RHR"], evidence.lastTexts)), id: \.0) { label, value in
                    HStack(alignment: .firstTextBaseline, spacing: 3) {
                        Text(value)
                            .font(Theme.number(17))
                            .foregroundStyle(Theme.chalk)
                            .monospacedDigit()
                        Text(label.uppercased())
                            .font(Theme.text(9, semiBold: true))
                            .foregroundStyle(Theme.muted)
                    }
                    .lineLimit(1)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            if showsUsual, let usual = evidence.usualLine {
                Text(usual)
                    .font(Theme.text(11))
                    .foregroundStyle(Theme.muted)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(evidence.spoken)
    }
}

// MARK: - The session's exercises

struct ExercisesPage: View {
    let ready: WatchReady?

    var body: some View {
        if let ready {
            List {
                Section {
                    ForEach(Array(ready.exercises.enumerated()), id: \.offset) { index, line in
                        let inSuperset = line.superset != nil
                        let continues = index > 0 && inSuperset && ready.exercises[index - 1].superset == line.superset
                        VStack(alignment: .leading, spacing: 0) {
                            Text(line.name)
                                .font(Theme.display(16))
                                .textCase(.uppercase)
                                .foregroundStyle(Theme.chalk)
                                .lineLimit(2)
                            Text([line.kit, line.work].compactMap { $0 }.joined(separator: " · "))
                                .font(Theme.text(12))
                                .foregroundStyle(Theme.muted)
                                .lineLimit(1)
                            if let badge = line.badge {
                                Text(badge)
                                    .font(Theme.text(11, semiBold: true))
                                    .textCase(.uppercase)
                                    .foregroundStyle(Theme.muted)
                            }
                        }
                        .padding(.leading, continues ? 10 : 0)
                        .overlay(alignment: .leading) {
                            if continues {
                                Rectangle().fill(Theme.muted).frame(width: 2).padding(.vertical, 2)
                            }
                        }
                        .listRowBackground(Color.clear)
                        .accessibilityElement(children: .combine)
                    }
                } header: {
                    Text(ready.name)
                        .font(Theme.text(12, semiBold: true))
                        .textCase(.uppercase)
                        .foregroundStyle(Theme.muted)
                }
            }
            .listStyle(.plain)
            .navigationTitle("Exercises")
        } else {
            VStack(alignment: .leading, spacing: 4) {
                Text("Exercises")
                    .font(Theme.display(22))
                    .textCase(.uppercase)
                    .foregroundStyle(Theme.chalk)
                Text("Nothing planned to start here.")
                    .font(Theme.text(14))
                    .foregroundStyle(Theme.muted)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
    }
}

// MARK: - The week

struct WeekPage: View {
    let week: [WatchWeekDay]

    var body: some View {
        TimelineView(.everyMinute) { context in
            let today = localDay(context.date)
            VStack(alignment: .leading, spacing: 6) {
                Text("This week")
                    .font(Theme.display(20))
                    .textCase(.uppercase)
                    .foregroundStyle(Theme.chalk)
                    .accessibilityAddTraits(.isHeader)
                if week.isEmpty {
                    Text("Your week loads from your iPhone.")
                        .font(Theme.text(14))
                        .foregroundStyle(Theme.muted)
                } else {
                    HStack(spacing: 3) {
                        ForEach(week, id: \.date) { day in
                            dayMark(day, isToday: day.date == today)
                        }
                    }
                    .padding(.trailing, 10) // clear of the page dots
                    VStack(alignment: .leading, spacing: 2) {
                        ForEach(week.filter { $0.name != nil }, id: \.date) { day in
                            HStack(spacing: 4) {
                                Text(day.weekday)
                                    .font(Theme.text(12, semiBold: true))
                                    .foregroundStyle(day.date == today ? Theme.hot : Theme.muted)
                                    .frame(width: 30, alignment: .leading)
                                Text(day.name ?? "")
                                    .font(Theme.text(13))
                                    .foregroundStyle(day.state == .done ? Theme.muted : Theme.chalk)
                                    .lineLimit(1)
                                if day.state == .done {
                                    Image(systemName: "checkmark")
                                        .font(.system(size: 10, weight: .bold))
                                        .foregroundStyle(Theme.muted)
                                }
                            }
                            .accessibilityElement(children: .combine)
                        }
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
    }

    /// Done is a chalk check; planned an outline; today a blue ring; a rest day a dot.
    private func dayMark(_ day: WatchWeekDay, isToday: Bool) -> some View {
        VStack(spacing: 2) {
            ZStack {
                switch day.state {
                case .done:
                    Circle().fill(Theme.chalk)
                    Image(systemName: "checkmark").font(.system(size: 10, weight: .heavy)).foregroundStyle(Theme.ground)
                case .planned, .today:
                    Circle().strokeBorder(Theme.chalk.opacity(0.7), lineWidth: 1.5)
                case .rest:
                    Circle().fill(Theme.muted).frame(width: 4, height: 4)
                }
                if isToday || day.state == .today {
                    Circle().strokeBorder(Theme.hot, lineWidth: 2)
                }
            }
            .frame(width: 20, height: 20)
            Text(String(day.weekday.prefix(1)))
                .font(Theme.text(10, semiBold: true))
                .foregroundStyle(isToday ? Theme.hot : Theme.muted)
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(dayDescription(day, isToday: isToday))
    }

    private func dayDescription(_ day: WatchWeekDay, isToday: Bool) -> String {
        var parts = [day.weekday + (isToday ? ", today" : ""), day.name ?? "rest day"]
        switch day.state {
        case .done: parts.append("done")
        case .planned, .today: parts.append("planned")
        case .rest: break
        }
        return parts.joined(separator: ", ")
    }
}
#endif
