import SwiftUI

/// The first tab, for a glance: one thing to start with and what's left of the
/// day, in the evening how it went, and late at night what to put down.
struct TodayView: View {
    let auth: AuthSession
    @Bindable var tasks: TasksStore
    let isActive: Bool
    let onOpen: (AppTab) -> Void

    @State private var store: TodayStore
    @State private var editingTask: TaskItem?
    @State private var openWork: PreparedWork?
    @State private var openLookup: Lookup?
    @State private var showsEarlierLookups = false
    @State private var showsAllTasks = false
    @State private var addsTask = 0
    @AppStorage(StartGuide.progressKey) private var guideProgress: StartGuide.Progress = .unseen
    @Environment(ToastCenter.self) private var toasts

    private static let restShown = 4
    /// Day first, like every date in Bessel.
    private static let day: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_GB")
        formatter.dateFormat = "EEEE d MMMM"
        return formatter
    }()

    init(auth: AuthSession, services: AppServices, tasks: TasksStore, isActive: Bool, store: TodayStore? = nil, onOpen: @escaping (AppTab) -> Void) {
        self.auth = auth
        self.tasks = tasks
        self.isActive = isActive
        self.onOpen = onOpen
        _store = State(initialValue: store ?? TodayStore(services: services))
    }

    private var hasLoaded: Bool { store.hasLoaded && tasks.hasLoaded }

    var body: some View {
        NavigationStack {
            // Every minute, so what's over drops off.
            TimelineView(.everyMinute) { context in
                ScrollView {
                    // As wide as the page while it loads too, or the page shrinks to nothing.
                    VStack(spacing: 0) {
                        if hasLoaded {
                            content(now: Clock.at(context.date))
                                .padding(.horizontal, 16)
                                .padding(.top, Theme.pageTop)
                                .padding(.bottom, 24)
                        }
                    }
                    .frame(maxWidth: .infinity)
                }
                .refreshable { await refresh() }
                .contentMargins(.bottom, 80, for: .scrollContent)
                .scrollDismissesKeyboard(.interactively)
                .navigationTitle(DayPart(Clock.at(context.date)) == .night ? "Good night" : "Today")
            }
            .background(Theme.background)
            .overlay {
                if !hasLoaded { ProgressView() }
            }
            .quickAddTask(to: tasks, confirms: true, opensOn: addsTask)
            .toolbarTitleDisplayMode(.inlineLarge)
            .toolbar {
                ProfileToolbarItem(auth: auth)
            }
            .sheet(item: $editingTask) { task in
                TaskFormView(store: tasks, task: task)
            }
            .sheet(item: $openWork) { work in
                PreparedWorkSheet(work: work, store: store) { Task { await tasks.load() } }
            }
            .sheet(item: $openLookup) { lookup in
                LookupSheet(lookup: lookup, store: store) { Task { await tasks.load() } }
            }
            .sheet(isPresented: $showsEarlierLookups) {
                EarlierLookupsSheet(store: store) { Task { await tasks.load() } }
            }
            .alert("Something went wrong", isPresented: errorBinding) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(store.errorMessage ?? tasks.errorMessage ?? "")
            }
            .refreshWhileVisible(isActive) {
                async let today: Void = store.loadIfStale()
                async let open: Void = tasks.loadIfStale()
                _ = await (today, open)
            }
            .loadErrorToast($store.loadError, isActive: isActive) { await refresh() }
        }
    }

    private func refresh() async {
        async let today: Void = store.load()
        async let open: Void = tasks.load()
        _ = await (today, open)
    }

    private func content(now: Date) -> some View {
        let plan = store.plan(tasks: tasks.open, now: now)
        let mood = store.mood(now: now)
        return VStack(alignment: .leading, spacing: 24) {
            Text((DayPart(now) == .night ? "Still " : "") + Self.day.string(from: Clock.wakingDay(now)))
                .font(.subheadline)
                .foregroundStyle(Theme.mutedForeground)
                .padding(.horizontal, 4)
                // Close to the card it belongs with, but not to a heading.
                .padding(.bottom, startsWithCard(plan, now: now) ? -12 : 0)
            if showsGuide(now: now) { guideCard }
            switch DayPart(now) {
            case .day:
                focusSection(plan, now: now)
                costsSection(now: now)
                readySection(plan, store.lookups.filter(\.new))
                questionSection
                if !showsGuide(now: now) || tasks.hasOpen || !store.agenda(now: now).isEmpty { daySection(plan, goesEasy: goesEasy(mood), now: now) }
                mindSection("On your mind", store.lookups.filter { !$0.new })
                moodSection(mood)
            case .evening:
                focusSection(plan, now: now)
                costsSection(now: now)
                // On your mind isn't here in the evening, so what was found is, read or not.
                readySection(plan, store.lookups.filter { $0.state != .waiting })
                questionSection
                if !goesEasy(mood) { leftRow(plan, now: now) }
                tonightSection(now: now)
                tomorrowSection("Tomorrow", now: now)
                if store.isClear(plan, tasks: tasks, now: now) { quietLine("Nothing more needs you tonight.") }
                moodSection(mood)
            case .night:
                let facts = nightFacts(plan, now: now)
                // Nothing on the calendar is no comfort while something still costs to miss.
                let leads = plan.focus == nil && store.briefing(now: now) == nil && !facts.isEmpty && !showsGuide(now: now)
                if leads { NightLead(lines: facts) }
                if let focus = plan.focus { focusCard(focus, plan, now: now) }
                costsSection(now: now)
                mindSection("Off your mind before you sleep", store.lookups, showsEarlier: false)
                tonightSection(now: now)
                if !hasFreeMorning(now: now) { tomorrowSection("When you wake up", now: now) }
                doneSection(plan, now: now)
                if !leads { ForEach(facts, id: \.self, content: quietLine) }
            }
        }
    }

    private func startsWithCard(_ plan: TodayPlan, now: Date) -> Bool {
        showsGuide(now: now) || plan.focus != nil || (plan.finished != nil && DayPart(now) != .night)
    }

    // MARK: - Just started

    private var guide: StartGuide { StartGuide(hasTask: tasks.hasAny, hasCalendar: !store.calendars.isEmpty) }

    private func showsGuide(now: Date) -> Bool {
        tasks.hasContent && StartGuide.isShown(guide, progress: guideProgress, isKnown: tasks.isUpToDate && store.isComplete(now: now))
    }

    private var guideCard: some View {
        StartGuideCard(
            guide: guide,
            onAddTask: { addsTask += 1 },
            onConnectCalendar: { onOpen(.calendar) },
            onClose: { withAnimation(.snappy) { guideProgress = .closed } }
        )
        .onAppear { guideProgress = .started }
        .transition(.opacity)
    }

    private func hasFreeMorning(now: Date) -> Bool {
        !store.calendars.isEmpty && store.knowsAgenda(now: now) && store.tomorrow(now: now).isEmpty
    }

    private func nightFacts(_ plan: TodayPlan, now: Date) -> [String] {
        [
            store.isClear(plan, tasks: tasks, now: now) ? "Nothing more needs you tonight." : nil,
            hasFreeMorning(now: now) ? "Nothing on the calendar when you wake up." : nil,
        ].compactMap { $0 }
    }

    private func quietLine(_ text: String) -> some View {
        Text(text)
            .font(.subheadline)
            .foregroundStyle(Theme.mutedForeground)
            .padding(.horizontal, 4)
    }

    // MARK: - The one thing

    @ViewBuilder
    private func focusSection(_ plan: TodayPlan, now: Date) -> some View {
        if plan.finished != nil || plan.focus != nil {
            VStack(alignment: .leading, spacing: 12) {
                if let finished = plan.finished {
                    FinishedCard(title: finished.title, day: Clock.wakingDay(now))
                }
                if let focus = plan.focus { focusCard(focus, plan, now: now) }
            }
        }
    }

    private func focusCard(_ focus: TodayPlan.Focus, _ plan: TodayPlan, now: Date) -> some View {
        FocusCard(
            focus: focus,
            asksHowItWent: focus.chosen != nil && DayPart(now) != .day,
            prepared: store.prepared(for: focus),
            onOpen: focus.task.map { task in { editingTask = task } },
            onOpenWork: { openWork = $0 },
            onDone: { act { await store.finish(focus, tasks: tasks, toasts: toasts) } },
            onAnswer: { answer in
                let saved = await store.finish(focus, answer: answer, tasks: tasks, toasts: toasts)
                await store.loadIfStale()
                return saved
            },
            onSettle: { state in
                await store.settle(focus, as: state, tasks: tasks, toasts: toasts)
                await store.loadIfStale()
            },
            onSkip: plan.skippable.isEmpty ? nil : { store.skip(plan, tasks: tasks.open, now: now) }
        )
        .id(focus.id)
        .transition(.opacity)
    }

    @ViewBuilder
    private func doneSection(_ plan: TodayPlan, now: Date) -> some View {
        let done = tasks.doneToday(now: now).filter { $0.id != plan.finished?.taskId }.map(\.title)
        let titles = [plan.finished?.title].compactMap { $0 } + done
        if !titles.isEmpty { DoneToday(titles: titles) }
    }

    // MARK: - What waits for you

    @ViewBuilder
    private func costsSection(now: Date) -> some View {
        if let briefing = store.briefing(now: now) {
            CostsCard(briefing: briefing) { item in
                tasks.open.first { $0.id == item.taskId }.map { task in { editingTask = task } }
            } onSettle: { item, state in
                await store.settle(item, as: state, tasks: tasks, toasts: toasts)
                await store.loadIfStale()
            }
            .transition(.opacity)
        }
    }

    @ViewBuilder
    private func readySection(_ plan: TodayPlan, _ answers: [Lookup]) -> some View {
        let onTheCard = store.prepared(for: plan.focus)
        let prepared = store.prepared.filter { !onTheCard.contains($0) }
        if !prepared.isEmpty || !answers.isEmpty || store.beingRedone > 0 {
            TodaySection("Ready for you") {
                if !prepared.isEmpty || !answers.isEmpty {
                    VStack(spacing: 0) {
                        ForEach(prepared) { work in
                            if work.id != prepared.first?.id { Divider().overlay(Theme.border) }
                            Button { openWork = work } label: { ReadyRow(title: work.title, detail: work.why) }
                        }
                        ForEach(answers) { lookup in
                            if !prepared.isEmpty || lookup.id != answers.first?.id { Divider().overlay(Theme.border) }
                            Button { openLookup = lookup } label: { ReadyRow(lookup) }
                        }
                    }
                    .buttonStyle(.plain)
                    .padding(.vertical, -8)
                    .card()
                }
                if store.beingRedone > 0 {
                    Text("\(store.beingRedone) waiting for a new version")
                        .font(.footnote)
                        .foregroundStyle(Theme.mutedForeground)
                        .padding(.horizontal, 4)
                }
            }
        }
    }

    @ViewBuilder
    private var questionSection: some View {
        if let question = store.questions.first {
            QuestionCard(question: question, left: store.questions.count - 1) { chosen, note in
                await store.answer(question, chosen: chosen, note: note, tasks: tasks, toasts: toasts)
                await store.loadIfStale()
            } onSkip: {
                await store.skip(question)
                await store.loadIfStale()
            }
            .id(question.id)
            .transition(.opacity)
        }
    }

    private func mindSection(_ title: String, _ lookups: [Lookup], showsEarlier: Bool = true) -> some View {
        LookupsSection(title: title, store: store, lookups: lookups, onOpen: { openLookup = $0 }, onEarlier: showsEarlier ? { showsEarlierLookups = true } : nil)
    }

    private func moodSection(_ mood: MoodEntry?) -> some View {
        MoodCard(
            current: mood,
            onMark: { mood in await store.mark(mood) },
            onExplain: { entry, why in await store.explain(entry, why: why) },
            onUndo: { entry in await store.takeBack(entry) }
        )
    }

    // MARK: - The day

    private func goesEasy(_ mood: MoodEntry?) -> Bool { mood.map { $0.mood != .energetic } ?? false }

    /// Added without a connection, and due.
    private func waiting(now: Date) -> [TaskItem] { tasks.queued.filter { TodayPlan.isDue($0, now: now) } }

    private func daySection(_ plan: TodayPlan, goesEasy: Bool, now: Date) -> some View {
        let events = store.agenda(now: now)
        let waiting = waiting(now: now)
        let count = plan.rest.count + waiting.count
        // On a heavy day one thing is enough, and the rest is out of sight until asked for.
        let hides = goesEasy && !showsAllTasks && plan.focus != nil
        let shown = hides ? [] : Array(plan.rest.prefix(Self.restShown))
        let notes = dayNotes(plan, isEmpty: events.isEmpty && count == 0, hides: hides, now: now)
        return VStack(alignment: .leading, spacing: 10) {
            if !events.isEmpty || !shown.isEmpty || !notes.isEmpty || (!hides && count > 0) {
                TodaySection("The day") {
                    if !events.isEmpty || (!hides && count > 0) {
                        rows {
                            ForEach(events) { event in
                                if event.id != events.first?.id { Divider().overlay(Theme.border) }
                                eventButton(event, now: now)
                            }
                            ForEach(shown) { task in
                                if !events.isEmpty || task.id != shown.first?.id { Divider().overlay(Theme.border) }
                                DueRow(task: task, onComplete: { Task { await tasks.complete(task, toasts: toasts) } }, now: now)
                                    .onTapGesture { editingTask = task }
                            }
                            if !hides {
                                ForEach(waiting) { task in
                                    if !events.isEmpty || !shown.isEmpty || task.id != waiting.first?.id { Divider().overlay(Theme.border) }
                                    DueRow(task: task, onComplete: nil, now: now)
                                }
                                if plan.rest.count > shown.count {
                                    more("\(plan.rest.count - shown.count) more to do", .tasks)
                                }
                            }
                        }
                    }
                    ForEach(notes, id: \.self, content: quietLine)
                }
            }
            if hides {
                VStack(alignment: .leading, spacing: 0) {
                    quietLine("One thing is enough today, or nothing at all.")
                    if count > 0 {
                        Button("Show the other \(count)") {
                            withAnimation(.snappy) { showsAllTasks = true }
                        }
                        .buttonStyle(QuietButtonStyle())
                        .padding(.leading, -6)
                    }
                }
            }
        }
    }

    /// What didn't load is never the same as nothing.
    private func dayNotes(_ plan: TodayPlan, isEmpty: Bool, hides: Bool, now: Date) -> [String] {
        var notes: [String] = []
        if !tasks.hasContent { notes.append("Couldn't load your tasks. Pull down to try again.") }
        if let note = calendarNote(now: now) { notes.append(note) }
        guard notes.isEmpty, isEmpty, !hides else { return notes }
        return [
            plan.focus != nil || plan.finished != nil
                ? "Nothing else is due. A good day to do something you like."
                : "Nothing due today. Pick something from your tasks when you're ready.",
        ]
    }

    private func calendarNote(now: Date) -> String? {
        !store.calendars.isEmpty && store.agendaFailed && !store.knowsAgenda(now: now)
            ? "Couldn't load your calendar. Pull down to try again." : nil
    }

    /// Evenings only say that there's more, not what.
    @ViewBuilder
    private func leftRow(_ plan: TodayPlan, now: Date) -> some View {
        let count = plan.rest.count + waiting(now: now).count
        if count > 0 {
            Button { onOpen(.tasks) } label: {
                HStack(spacing: 6) {
                    Text(count == 1 ? "1 task left today" : "\(count) tasks left today")
                        .font(.subheadline)
                    Image(systemName: "chevron.right")
                        .font(.caption.weight(.semibold))
                }
                .foregroundStyle(Theme.mutedForeground)
                .padding(.horizontal, 4)
                .contentShape(Rectangle().inset(by: -10))
            }
            .buttonStyle(.plain)
            .accessibilityHint("Opens your tasks")
        } else if !tasks.hasContent {
            quietLine("Couldn't load your tasks. Pull down to try again.")
        }
    }

    /// Only what has a time: the day itself is nearly over.
    @ViewBuilder
    private func tonightSection(now: Date) -> some View {
        let events = store.agenda(now: now).filter { !$0.allDay }
        if !events.isEmpty {
            TodaySection("Tonight") { eventRows(events, now: now) }
        }
    }

    @ViewBuilder
    private func tomorrowSection(_ title: String, now: Date) -> some View {
        let events = store.tomorrow(now: now)
        if !events.isEmpty {
            TodaySection(title) { eventRows(events, now: now) }
        } else if let note = calendarNote(now: now) {
            TodaySection(title) { quietLine(note) }
        } else if !store.calendars.isEmpty, store.knowsAgenda(now: now) {
            TodaySection(title) { quietLine("Nothing on the calendar.") }
        }
    }

    private func eventRows(_ events: [CalendarEvent], now: Date) -> some View {
        rows {
            ForEach(events.prefix(Self.restShown)) { event in
                if event.id != events.first?.id { Divider().overlay(Theme.border) }
                eventButton(event, now: now)
            }
            if events.count > Self.restShown {
                more("\(events.count - Self.restShown) more", .calendar)
            }
        }
    }

    private func eventButton(_ event: CalendarEvent, now: Date) -> some View {
        Button { onOpen(.calendar) } label: { EventRow(event: event, now: now) }
            .buttonStyle(.plain)
            .accessibilityHint("Opens the calendar")
    }

    @ViewBuilder
    private func more(_ title: String, _ tab: AppTab) -> some View {
        Divider().overlay(Theme.border)
        Button(title) { onOpen(tab) }
            .buttonStyle(QuietButtonStyle())
            .padding(.leading, -10)
            .padding(.vertical, 2)
    }

    private func rows(@ViewBuilder _ content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 0, content: content)
            .padding(.vertical, -13)
            .card()
    }

    /// A change dropped any refresh already on its way, so ask again after it.
    private func act(_ change: @escaping () async -> Void) {
        Task {
            await change()
            await store.loadIfStale()
        }
    }

    private var errorBinding: Binding<Bool> {
        Binding(
            get: { isActive && openWork == nil && openLookup == nil && !showsEarlierLookups && (store.errorMessage != nil || tasks.errorMessage != nil) },
            set: {
                guard !$0 else { return }
                store.errorMessage = nil
                tasks.errorMessage = nil
            }
        )
    }
}

struct TodaySection<Content: View>: View {
    let title: String
    @ViewBuilder let content: Content

    init(_ title: String, @ViewBuilder content: () -> Content) {
        self.title = title
        self.content = content()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionHeading(title: title)
                .padding(.horizontal, 4)
                .accessibilityAddTraits(.isHeader)
            content
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
