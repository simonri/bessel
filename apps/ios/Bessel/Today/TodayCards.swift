import SwiftUI

/// The one thing to do now, big enough to be the first thing read, with what
/// it takes to do it right there. In the evening it asks how it went.
struct FocusCard: View {
    let focus: TodayPlan.Focus
    let asksHowItWent: Bool
    /// What Claude did the first part of, for this.
    let prepared: [PreparedWork]
    let onOpen: (() -> Void)?
    let onOpenWork: (PreparedWork) -> Void
    let onDone: () -> Void
    /// Whether it went through.
    let onAnswer: (String) async -> Bool
    let onSettle: (API.FocusState) async -> Void
    /// Absent when there's nothing else to do instead.
    let onSkip: (() -> Void)?

    @State private var isDone = false
    @State private var isSending = false
    @State private var text: String
    @FocusState private var isFocused: Bool
    @Environment(\.openURL) private var openURL

    /// What the API takes as an answer.
    private static let longestAnswer = 4000

    init(
        focus: TodayPlan.Focus, asksHowItWent: Bool, prepared: [PreparedWork], onOpen: (() -> Void)?,
        onOpenWork: @escaping (PreparedWork) -> Void, onDone: @escaping () -> Void, onAnswer: @escaping (String) async -> Bool,
        onSettle: @escaping (API.FocusState) async -> Void, onSkip: (() -> Void)?
    ) {
        self.focus = focus
        self.asksHowItWent = asksHowItWent
        self.prepared = prepared
        self.onOpen = onOpen
        self.onOpenWork = onOpenWork
        self.onDone = onDone
        self.onAnswer = onAnswer
        self.onSettle = onSettle
        self.onSkip = onSkip
        // Written before it was taken back.
        _text = State(initialValue: focus.chosen?.answer ?? "")
    }

    private var trimmed: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var asks: String? { focus.chosen?.asks?.nonEmpty }
    private var label: String {
        asksHowItWent ? "Did it happen?" : focus.isStarted ? "Doing now" : "Start here"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Button { onOpen?() } label: {
                VStack(alignment: .leading, spacing: 8) {
                    Text(label)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Theme.primary)
                    Text(focus.title)
                        .font(.title2.weight(.bold))
                        .foregroundStyle(Theme.foreground)
                    if !asksHowItWent, let why = focus.why, !why.isEmpty {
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

            ForEach(prepared, content: workRow)

            if let asks {
                VStack(alignment: .leading, spacing: 8) {
                    Text(asks)
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(Theme.foreground)
                    TextField("In your own words", text: $text, axis: .vertical)
                        .lineLimit(1...6)
                        .focused($isFocused)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 12)
                        .background(Theme.fill, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                        .accessibilityLabel(asks)
                        .onChange(of: text) { _, new in
                            if new.count > Self.longestAnswer { text = String(new.prefix(Self.longestAnswer)) }
                        }
                }
            }

            FlowLayout(spacing: 6) {
                if asksHowItWent { outcomes } else { actions }
            }
        }
        .card()
        .disabled(isSending)
        .haptic(.success, trigger: isDone) { _, new in new }
        // A change that didn't go through leaves the card here, to try again.
        .task(id: isDone) {
            guard isDone else { return }
            try? await Task.sleep(for: .seconds(1))
            isDone = false
        }
    }

    /// One button stands out: the one that gets it done.
    @ViewBuilder
    private var actions: some View {
        let way = focus.chosen?.way
        if asks != nil { save }
        if let way {
            Button { openURL(way.url) } label: { Label(way.label, systemImage: way.icon).lineLimit(1).truncationMode(.middle) }
                .buttonStyle(PillButtonStyle(isProminent: asks == nil))
        }
        if asks == nil {
            Button(action: finish) {
                // Room for all three on the narrowest iPhone.
                if way == nil { Label("Done", systemImage: "checkmark") } else { Text("Done") }
            }
            .buttonStyle(PillButtonStyle(isProminent: way == nil))
        }
        if let onSkip {
            Button("Something else", action: onSkip)
                .buttonStyle(QuietButtonStyle())
        }
    }

    @ViewBuilder
    private var outcomes: some View {
        if asks != nil, !trimmed.isEmpty {
            save
        } else {
            Button("Yes", action: finish)
                .buttonStyle(PillButtonStyle(isProminent: true))
        }
        Button("Tomorrow") { send { await onSettle(.moved) } }
            .buttonStyle(QuietButtonStyle())
        Button("Let it go") { send { await onSettle(.dropped) } }
            .buttonStyle(QuietButtonStyle())
    }

    private var save: some View {
        Button("Save") {
            send { if await onAnswer(trimmed) { isDone = true } }
        }
        .buttonStyle(PillButtonStyle(isProminent: true))
        .disabled(trimmed.isEmpty)
    }

    private func workRow(_ work: PreparedWork) -> some View {
        Button { onOpenWork(work) } label: {
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Ready for you")
                        .font(.footnote)
                        .foregroundStyle(Theme.mutedForeground)
                    Text(work.title)
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(Theme.foreground)
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
                Image(systemName: "chevron.right")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Theme.faintForeground)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .background(Theme.fill, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func finish() {
        isDone = true
        onDone()
    }

    private func send(_ action: @escaping () async -> Void) {
        isSending = true
        isFocused = false
        Task {
            await action()
            isSending = false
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

/// Said late at night: what got done today. It's over, so it's quiet.
struct DoneToday: View {
    let titles: [String]

    @Environment(\.dynamicTypeSize) private var textSize

    private static let named = 3

    /// A reference number or due date in brackets says nothing once it's done.
    static func short(_ title: String) -> String {
        title.replacing(/\s*\([^()]*\)\s*$/, with: "").nonEmpty ?? title
    }

    var body: some View {
        TodaySection("Done today") {
            VStack(alignment: .leading, spacing: 12) {
                ForEach(Array(titles.prefix(Self.named).enumerated()), id: \.offset) { _, title in
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Image(systemName: "checkmark")
                            .font(.footnote.weight(.bold))
                            .foregroundStyle(Theme.positive)
                            .accessibilityHidden(true)
                        Text(Self.short(title))
                            .font(.body)
                            .foregroundStyle(Theme.foreground)
                            .lineLimit(textSize.isAccessibilitySize ? nil : 2)
                    }
                }
                if titles.count > Self.named {
                    Text("And \(titles.count - Self.named) more")
                        .font(.subheadline)
                        .foregroundStyle(Theme.mutedForeground)
                }
            }
            .padding(.horizontal, 4)
        }
        .accessibilityElement(children: .combine)
    }
}

/// The first thing said late at night: whether you can put the day down.
struct NightLead: View {
    let lines: [String]

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(lines[0])
                .font(.title2.weight(.semibold))
                .foregroundStyle(Theme.foreground)
            ForEach(lines.dropFirst(), id: \.self) { line in
                Text(line)
                    .font(.body)
                    .foregroundStyle(Theme.mutedForeground)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(.horizontal, 4)
        .padding(.bottom, 8)
        .accessibilityElement(children: .combine)
    }
}

/// What costs to miss: a line each, and a tap for what happens otherwise and to be rid of it.
struct CostsCard: View {
    let briefing: Briefing
    /// Nil for what isn't an open task.
    let opener: (BriefingItem) -> (() -> Void)?
    let onSettle: (BriefingItem, API.ItemState) async -> Void

    @State private var opened: UUID?
    @State private var isSending = false
    @State private var settled = 0
    @Environment(\.openURL) private var openURL
    @Environment(\.dynamicTypeSize) private var textSize

    init(briefing: Briefing, opened: UUID? = nil, opener: @escaping (BriefingItem) -> (() -> Void)?, onSettle: @escaping (BriefingItem, API.ItemState) async -> Void) {
        self.briefing = briefing
        self.opener = opener
        self.onSettle = onSettle
        _opened = State(initialValue: opened)
    }

    var body: some View {
        TodaySection("Costs to miss") {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(briefing.items) { item in
                    if item.id != briefing.items.first?.id { Divider().overlay(Theme.border) }
                    row(item)
                }
            }
            .padding(.vertical, -14)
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
        let isOpen = opened == item.id
        return VStack(alignment: .leading, spacing: 12) {
            Button {
                withAnimation(.snappy) { opened = isOpen ? nil : item.id }
            } label: {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(item.title)
                        .font(.body)
                        .foregroundStyle(Theme.foreground)
                        .lineLimit(isOpen || textSize.isAccessibilitySize ? nil : 1)
                        .multilineTextAlignment(.leading)
                    Spacer(minLength: 0)
                    Text("Today")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Theme.dueOverdue)
                        .lineLimit(1)
                        .fixedSize()
                    Image(systemName: "chevron.down")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Theme.faintForeground)
                        .rotationEffect(.degrees(isOpen ? 180 : 0))
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint(isOpen ? "Closes it" : "Shows why, and what to do")
            if isOpen { details(item).transition(.opacity) }
        }
        .padding(.vertical, 14)
    }

    private func details(_ item: BriefingItem) -> some View {
        let open = opener(item)
        return VStack(alignment: .leading, spacing: 12) {
            Button { open?() } label: {
                Text(item.why)
                    .font(.subheadline)
                    .foregroundStyle(Theme.mutedForeground)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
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

/// Lines of the day in one card: a time or a circle first, then what it is.
struct DayRow<Leading: View, Trailing: View>: View {
    let title: String
    @ViewBuilder let leading: Leading
    @ViewBuilder let trailing: Trailing

    @ScaledMetric(relativeTo: .subheadline) private var column = 52.0

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            leading.frame(minWidth: column, alignment: .leading)
            Text(title)
                .font(.body)
                .foregroundStyle(Theme.foreground)
                .lineLimit(3)
                .multilineTextAlignment(.leading)
            Spacer(minLength: 0)
            trailing
        }
        .padding(.vertical, 13)
        .contentShape(Rectangle())
    }
}

struct EventRow: View {
    let event: CalendarEvent
    let now: Date

    var body: some View {
        DayRow(title: event.displayTitle) {
            Text(time)
                .font(.subheadline)
                .monospacedDigit()
                .foregroundStyle(Theme.mutedForeground)
        } trailing: {}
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

struct DueRow: View {
    let task: TaskItem
    /// Nil while it waits to be sent.
    let onComplete: (() -> Void)?
    let now: Date

    @State private var isTicked = false

    var body: some View {
        DayRow(title: task.title) {
            TaskTick(task: task, isTicked: $isTicked, onComplete: onComplete)
                .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 5 }
        } trailing: {
            if onComplete == nil {
                Image(systemName: "icloud.slash")
                    .font(.footnote)
                    .foregroundStyle(Theme.mutedForeground)
                    .accessibilityLabel("Waiting to sync")
            } else if let due = task.dueDate, TaskItem.daysUntil(due, now: now) < 0 {
                Text(QuickTask.dueLabel(due, now: now))
                    .font(.footnote)
                    .foregroundStyle(Theme.dueOverdue)
                    .lineLimit(1)
                    .fixedSize()
            }
        }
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
    private var heading: String {
        (question.isIdea ? "An idea" : "A question") + (left > 0 ? ", \(left) more waiting" : "")
    }

    var body: some View {
        TodaySection(heading) {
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
                if !question.options.isEmpty {
                    FlowLayout(spacing: 8) {
                        ForEach(question.options, id: \.self) { option in
                            optionButton(option)
                        }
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
                buttons
                    .lineLimit(1)
                    // Quiet buttons bring their own room, more than the card needs below them.
                    .padding(.leading, showsField || question.multiple ? 0 : -10)
                    .padding(.vertical, showsField || question.multiple ? 0 : -8)
            }
            .card()
            .disabled(isSending)
        }
    }

    private var buttons: some View {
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
        TodaySection("Feeling different today?") {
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
                    HStack(spacing: 8) {
                        ForEach(Mood.allCases, id: \.self) { mood in
                            Button { send { await onMark(mood) } } label: {
                                Text(mood.label)
                                    .font(.footnote.weight(.medium))
                                    .foregroundStyle(Theme.foreground)
                                    .lineLimit(1)
                                    .minimumScaleFactor(0.7)
                                    .padding(.horizontal, 2)
                                    .padding(.vertical, 12)
                                    .frame(maxWidth: .infinity)
                                    .background(Theme.fill, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                                    .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .dynamicTypeSize(...Chip.largestText)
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
