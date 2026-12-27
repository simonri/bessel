import SwiftUI

/// The first tab: one thing to start with, what waits for a yes or an answer,
/// and what's left of the day.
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
                                .padding(.bottom, 24)
                        }
                    }
                    .frame(maxWidth: .infinity)
                }
                .refreshable { await refresh() }
                .contentMargins(.bottom, 80, for: .scrollContent)
                .scrollDismissesKeyboard(.interactively)
            }
            .background(Theme.background)
            .overlay {
                if !hasLoaded { ProgressView() }
            }
            .quickAddTask(to: tasks, confirms: true)
            .navigationTitle("Today")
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
            VStack(alignment: .leading, spacing: 12) {
                Text("\(Greeting.now(now)). It's \(Self.day.string(from: now)).")
                    .font(.subheadline)
                    .foregroundStyle(Theme.mutedForeground)
                    .padding(.horizontal, 4)
                if let finished = plan.finished {
                    FinishedCard(title: finished.title, day: now)
                }
                if let focus = plan.focus {
                    FocusCard(
                        focus: focus,
                        onOpen: focus.task.map { task in { editingTask = task } },
                        onDone: { act { await store.finish(focus, tasks: tasks, toasts: toasts) } },
                        onSkip: plan.skippable.isEmpty ? nil : { store.skip(plan, tasks: tasks.open, now: now) }
                    )
                    .id(focus.id)
                    .transition(.opacity)
                }
            }
            if let briefing = store.briefing(now: now) {
                BriefingCard(briefing: briefing) { item in
                    tasks.open.first { $0.id == item.taskId }.map { task in { editingTask = task } }
                } onSettle: { item, state in
                    await store.settle(item, as: state, tasks: tasks, toasts: toasts)
                    await store.loadIfStale()
                }
                .transition(.opacity)
            }
            if !store.prepared.isEmpty || store.beingRedone > 0 {
                preparedSection
            }
            LookupsSection(store: store, onOpen: { openLookup = $0 }, onEarlier: { showsEarlierLookups = true })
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
            // Yesterday's calendar waits for today's, unless that didn't come.
            if !store.calendars.isEmpty, store.knowsAgenda(now: now) || store.agendaFailed || !store.agenda(now: now).isEmpty {
                agendaSection(now: now)
            }
            tasksSection(plan, goesEasy: mood.map { $0.mood != .energetic } ?? false, now: now)
            MoodCard(
                current: mood,
                onMark: { mood in await store.mark(mood) },
                onExplain: { entry, why in await store.explain(entry, why: why) },
                onUndo: { entry in await store.takeBack(entry) }
            )
        }
    }

    // MARK: - Ready for you

    private var preparedSection: some View {
        TodaySection("Ready for you") {
            if !store.prepared.isEmpty {
                VStack(spacing: 0) {
                    ForEach(store.prepared) { work in
                        Button { openWork = work } label: {
                            HStack(spacing: 12) {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(work.title)
                                        .font(.body.weight(.medium))
                                        .foregroundStyle(Theme.foreground)
                                    Text(work.why)
                                        .font(.subheadline)
                                        .foregroundStyle(Theme.mutedForeground)
                                        .lineLimit(2)
                                }
                                .multilineTextAlignment(.leading)
                                Spacer(minLength: 0)
                                Image(systemName: "chevron.right")
                                    .font(.footnote.weight(.semibold))
                                    .foregroundStyle(Theme.faintForeground)
                            }
                            .padding(.vertical, 12)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        if work.id != store.prepared.last?.id { Divider().overlay(Theme.border) }
                    }
                }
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

    // MARK: - Calendar

    private func agendaSection(now: Date) -> some View {
        let events = store.agenda(now: now)
        return TodaySection("On the calendar") {
            if events.isEmpty {
                Text(store.knowsAgenda(now: now) ? "Nothing more today." : "Couldn't load your calendar. Pull down to try again.")
                    .font(.subheadline)
                    .foregroundStyle(Theme.mutedForeground)
                    .padding(.horizontal, 4)
            } else {
                Button { onOpen(.calendar) } label: {
                    VStack(alignment: .leading, spacing: 14) {
                        ForEach(events) { event in
                            AgendaRow(event: event, color: color(of: event), now: now)
                        }
                    }
                    .card()
                }
                .buttonStyle(.plain)
                .accessibilityHint("Opens the calendar")
            }
        }
    }

    private func color(of event: CalendarEvent) -> Color {
        event.colorId.map(EventColors.color)
            ?? store.calendars.first { $0.id == event.calendarId }?.swiftColor
            ?? Theme.faintForeground
    }

    // MARK: - Tasks

    @ViewBuilder
    private func tasksSection(_ plan: TodayPlan, goesEasy: Bool, now: Date) -> some View {
        let waiting = tasks.queued.filter { TodayPlan.isDue($0, now: now) }
        let count = plan.rest.count + waiting.count
        if goesEasy, !showsAllTasks, plan.focus != nil {
            // On a heavy day one thing is enough, and the rest is out of sight until asked for.
            VStack(alignment: .leading, spacing: 0) {
                Text("One thing is enough today, or nothing at all.")
                    .font(.subheadline)
                    .foregroundStyle(Theme.mutedForeground)
                    .padding(.horizontal, 4)
                if count > 0 {
                    Button("Show the other \(count)") {
                        withAnimation(.snappy) { showsAllTasks = true }
                    }
                    .buttonStyle(QuietButtonStyle())
                    .padding(.leading, -6)
                }
            }
        } else {
            TodaySection(plan.focus == nil ? "Tasks" : "Then") {
                if count == 0 {
                    Text(emptyTasks(plan))
                        .font(.subheadline)
                        .foregroundStyle(Theme.mutedForeground)
                        .padding(.horizontal, 4)
                } else {
                    let shown = plan.rest.prefix(Self.restShown)
                    VStack(alignment: .leading, spacing: 12) {
                        ForEach(shown) { task in
                            TaskRow(task: task) {
                                Task { await tasks.complete(task, toasts: toasts) }
                            }
                            .contentShape(Rectangle())
                            .onTapGesture { editingTask = task }
                        }
                        ForEach(waiting) { task in
                            TaskRow(task: task, onComplete: nil, isWaiting: true)
                        }
                        if plan.rest.count > shown.count {
                            Button("\(plan.rest.count - shown.count) more") { onOpen(.tasks) }
                                .buttonStyle(QuietButtonStyle())
                                .padding(.leading, 24)
                                .padding(.vertical, -8)
                        }
                    }
                    .card()
                }
            }
        }
    }

    private func emptyTasks(_ plan: TodayPlan) -> String {
        guard tasks.hasContent else { return "Couldn't load your tasks. Pull down to try again." }
        return plan.focus != nil || plan.finished != nil
            ? "Nothing else is due. A good day to do something you like."
            : "Nothing due today. Pick something from your tasks when you're ready."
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
