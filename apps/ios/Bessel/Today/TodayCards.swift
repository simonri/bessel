import SwiftUI

/// The one thing to do now, big enough to be the first thing read.
struct FocusCard: View {
    let focus: TodayPlan.Focus
    let onOpen: (() -> Void)?
    let onDone: () -> Void
    /// Absent when there's nothing else to do instead.
    let onSkip: (() -> Void)?

    @State private var isDone = false

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Button { onOpen?() } label: {
                VStack(alignment: .leading, spacing: 8) {
                    Text(focus.isStarted ? "Doing now" : "Start here")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Theme.primary)
                    Text(focus.title)
                        .font(.title2.weight(.bold))
                        .foregroundStyle(Theme.foreground)
                    if let why = focus.why, !why.isEmpty {
                        Text(why)
                            .font(.subheadline)
                            .foregroundStyle(Theme.mutedForeground)
                    }
                }
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(onOpen == nil)

            HStack(spacing: 6) {
                Button {
                    isDone = true
                    onDone()
                } label: {
                    Label("Done", systemImage: "checkmark")
                }
                .buttonStyle(PillButtonStyle(isProminent: true))
                .haptic(.success, trigger: isDone) { _, new in new }
                if let onSkip {
                    Button("Something else", action: onSkip)
                        .buttonStyle(QuietButtonStyle())
                }
            }
        }
        .card()
        // A change that didn't go through leaves the card here, to try again.
        .task(id: isDone) {
            guard isDone else { return }
            try? await Task.sleep(for: .seconds(1))
            isDone = false
        }
    }
}

/// Said once the day's one thing is done.
struct FinishedCard: View {
    let title: String
    let day: Date

    /// The same ones as on the web (today-page.tsx).
    private static let cheers = [
        "That was the one that mattered. The rest is a bonus.",
        "Off your mind. Go enjoy something.",
        "Nicely done. Tomorrow's you says thanks.",
        "That's the day's work, really.",
    ]

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            CheckCircle(isChecked: true, tint: Theme.positive)
            VStack(alignment: .leading, spacing: 3) {
                Text(title)
                    .font(.body.weight(.semibold))
                    .foregroundStyle(Theme.foreground)
                Text(Self.cheers[Calendar.current.component(.day, from: day) % Self.cheers.count])
                    .font(.subheadline)
                    .foregroundStyle(Theme.mutedForeground)
            }
        }
        .card()
        .accessibilityElement(children: .combine)
    }
}

/// What costs to miss: each thing with what happens otherwise, and a tap to be rid of it.
struct BriefingCard: View {
    let briefing: Briefing
    /// Nil for what isn't an open task.
    let opener: (BriefingItem) -> (() -> Void)?
    let onSettle: (BriefingItem, API.ItemState) async -> Void

    @State private var isSending = false
    @State private var settled = 0
    @Environment(\.openURL) private var openURL

    var body: some View {
        TodaySection("Costs to miss") {
            VStack(alignment: .leading, spacing: 14) {
                ForEach(briefing.items) { item in
                    if item.id != briefing.items.first?.id { Divider().overlay(Theme.border) }
                    row(item)
                }
            }
            .card()
            .disabled(isSending)
            .haptic(.success, trigger: settled)
            if let closing = briefing.closing, !closing.isEmpty {
                Text(closing)
                    .font(.footnote)
                    .foregroundStyle(Theme.mutedForeground)
                    .padding(.horizontal, 4)
            }
        }
    }

    private func row(_ item: BriefingItem) -> some View {
        let open = opener(item)
        return VStack(alignment: .leading, spacing: 12) {
            Button { open?() } label: {
                VStack(alignment: .leading, spacing: 4) {
                    Text(item.title)
                        .font(.body.weight(.semibold))
                        .foregroundStyle(Theme.foreground)
                    Text(item.why)
                        .font(.subheadline)
                        .foregroundStyle(Theme.mutedForeground)
                }
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .allowsHitTesting(open != nil)
            .accessibilityHint(open == nil ? "" : "Opens the task")
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 6) {
                    openLink(item)
                    settleButtons(item)
                }
                VStack(alignment: .leading, spacing: 6) {
                    openLink(item)
                    HStack(spacing: 6) { settleButtons(item) }
                }
            }
        }
    }

    @ViewBuilder
    private func openLink(_ item: BriefingItem) -> some View {
        if let link = item.link {
            Button("Open \(link.host)") { openURL(link.url) }
                .buttonStyle(PillButtonStyle())
                .lineLimit(1)
                .truncationMode(.middle)
        }
    }

    @ViewBuilder
    private func settleButtons(_ item: BriefingItem) -> some View {
        Button("Done") { settle(item, .done) }
            .buttonStyle(PillButtonStyle())
            .lineLimit(1)
        Button(item.laterLabel) { settle(item, .later) }
            .buttonStyle(QuietButtonStyle())
            .lineLimit(1)
    }

    private func settle(_ item: BriefingItem, _ state: API.ItemState) {
        isSending = true
        Task {
            await onSettle(item, state)
            isSending = false
            if !briefing.items.contains(item) { settled += 1 }
        }
    }
}

struct AgendaRow: View {
    let event: CalendarEvent
    let color: Color
    let now: Date

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(time)
                .font(.subheadline)
                .monospacedDigit()
                .foregroundStyle(Theme.mutedForeground)
                .frame(minWidth: 52, alignment: .leading)
            Circle()
                .fill(color)
                .frame(width: 8, height: 8)
                .alignmentGuide(.firstTextBaseline) { $0[.bottom] + 2 }
            Text(event.displayTitle)
                .font(.body)
                .foregroundStyle(Theme.foreground)
                .multilineTextAlignment(.leading)
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .combine)
    }

    /// The 24-hour clock, whatever the phone is set to, as everywhere in Bessel.
    private static let clock: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "HH:mm"
        return formatter
    }()

    private var time: String {
        if event.allDay { return "All day" }
        if event.start <= now { return "Now" }
        return Self.clock.string(from: event.start)
    }
}

/// What Claude wonders or suggests, answered with a tap or in your own words.
struct QuestionCard: View {
    let question: ClaudeQuestion
    /// How many more wait behind it.
    let left: Int
    let onAnswer: ([String], String?) async -> Void
    let onSkip: () async -> Void

    @State private var chosen: [String] = []
    @State private var isWriting = false
    @State private var note = ""
    @State private var isSending = false
    @FocusState private var isFocused: Bool

    /// With no options there's only your own words.
    private var showsField: Bool { isWriting || question.options.isEmpty }
    private var trimmedNote: String { note.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        TodaySection(question.isIdea ? "An idea" : "A question") {
            VStack(alignment: .leading, spacing: 14) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(question.text)
                        .font(.body.weight(.semibold))
                        .foregroundStyle(Theme.foreground)
                    if let why = question.why, !why.isEmpty {
                        Text(why)
                            .font(.subheadline)
                            .foregroundStyle(Theme.mutedForeground)
                    }
                }
                VStack(spacing: 8) {
                    ForEach(question.options, id: \.self) { option in
                        optionButton(option)
                    }
                }
                if showsField {
                    TextField("In your own words", text: $note, axis: .vertical)
                        .lineLimit(1...5)
                        .focused($isFocused)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 12)
                        .background(Theme.fill, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                }
                ViewThatFits(in: .horizontal) {
                    buttons(showsLeft: true)
                    buttons(showsLeft: false)
                }
                .lineLimit(1)
                // Quiet buttons bring their own room, more than the card needs below them.
                .padding(.leading, showsField || question.multiple ? 0 : -10)
                .padding(.vertical, showsField || question.multiple ? 0 : -8)
            }
            .card()
            .disabled(isSending)
        }
    }

    private func buttons(showsLeft: Bool) -> some View {
        HStack(spacing: 6) {
            if showsField || question.multiple {
                Button("Answer") { send { await onAnswer(chosen, trimmedNote.nonEmpty) } }
                    .buttonStyle(PillButtonStyle(isProminent: true))
                    .disabled(chosen.isEmpty && trimmedNote.isEmpty)
            }
            if !showsField {
                Button("Something else") {
                    withAnimation(.snappy) { isWriting = true }
                    isFocused = true
                }
                .buttonStyle(QuietButtonStyle())
            }
            Button(question.isIdea ? "Not for me" : "Skip") { send(onSkip) }
                .buttonStyle(QuietButtonStyle())
            Spacer(minLength: 0)
            if showsLeft, left > 0 {
                Text("\(left) more")
                    .font(.footnote)
                    .foregroundStyle(Theme.faintForeground)
            }
        }
    }

    private func optionButton(_ option: String) -> some View {
        let isChosen = chosen.contains(option)
        return Button { pick(option) } label: {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(option)
                    if !isWriting, let step = question.step(for: option) {
                        Text(step.promise)
                            .font(.footnote)
                            .foregroundStyle(Theme.mutedForeground)
                    }
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
                if isChosen { Image(systemName: "checkmark") }
            }
            .font(.subheadline.weight(.medium))
            .foregroundStyle(isChosen ? Theme.primary : Theme.foreground)
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .background(isChosen ? Theme.primarySoft : Theme.fill, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isChosen ? .isSelected : [])
    }

    private func pick(_ option: String) {
        if question.multiple {
            if isChosen(option) { chosen.removeAll { $0 == option } } else { chosen.append(option) }
        } else if isWriting {
            chosen = isChosen(option) ? [] : [option]
        } else {
            chosen = [option]
            send { await onAnswer([option], nil) }
        }
    }

    private func isChosen(_ option: String) -> Bool { chosen.contains(option) }

    private func send(_ action: @escaping () async -> Void) {
        isSending = true
        isFocused = false
        Task {
            await action()
            // Still here only when it didn't go through.
            isSending = false
            if !question.multiple, !isWriting { chosen = [] }
        }
    }
}

/// Says something only when it isn't as usual: one tap, and why if you know.
struct MoodCard: View {
    let current: MoodEntry?
    let onMark: (Mood) async -> Void
    let onExplain: (MoodEntry, String) async -> Void
    let onUndo: (MoodEntry) async -> Void

    @State private var isSending = false

    var body: some View {
        TodaySection("Not quite as usual?") {
            Group {
                if let current {
                    VStack(alignment: .leading, spacing: 12) {
                        HStack(spacing: 10) {
                            Text(current.mood.emoji).font(.title2)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(current.mood.label)
                                    .font(.body.weight(.semibold))
                                    .foregroundStyle(Theme.foreground)
                                if let why = current.why {
                                    Text(why)
                                        .font(.subheadline)
                                        .foregroundStyle(Theme.mutedForeground)
                                }
                            }
                            Spacer(minLength: 0)
                            Button("Undo") { send { await onUndo(current) } }
                                .buttonStyle(QuietButtonStyle())
                                .padding(.vertical, -8)
                                .padding(.trailing, -10)
                        }
                        if current.why == nil, !current.mood.reasons.isEmpty {
                            ChipRow(bleed: 16) {
                                ForEach(current.mood.reasons, id: \.self) { reason in
                                    FilterPill(title: reason, isSelected: false) { send { await onExplain(current, reason) } }
                                }
                            }
                        }
                    }
                } else {
                    HStack(spacing: 0) {
                        ForEach(Mood.allCases, id: \.self) { mood in
                            Button { send { await onMark(mood) } } label: {
                                VStack(spacing: 6) {
                                    Text(mood.emoji).font(.title)
                                    Text(mood.label)
                                        .font(.caption.weight(.medium))
                                        .foregroundStyle(Theme.mutedForeground)
                                        .lineLimit(1)
                                        .minimumScaleFactor(0.8)
                                }
                                .frame(maxWidth: .infinity)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(mood.label)
                        }
                    }
                }
            }
            .card()
            .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
            .disabled(isSending)
            .haptic(.selection, trigger: current?.mood)
        }
    }

    private func send(_ action: @escaping () async -> Void) {
        isSending = true
        Task {
            await action()
            isSending = false
        }
    }
}
