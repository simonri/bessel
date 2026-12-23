import SwiftUI

struct TasksView: View {
    let auth: AuthSession
    /// Shared with Today, so a task done in one is done in the other.

    @Bindable var store: TasksStore
    let isActive: Bool

    @State private var editingTask: TaskItem?
    @State private var confirmingDelete: TaskItem?
    @Environment(ToastCenter.self) private var toasts

    var body: some View {
        NavigationStack {
            List {
                if store.hasLoaded {
                    switch store.mode {
                    case .today: todayContent
                    case .board: boardContent
                    case .done: doneContent
                    }
                }
            }
            .listStyle(.insetGrouped)
            .refreshable { await store.load() }
            .listSectionSpacing(18)
            .contentMargins(.top, 0, for: .scrollContent)
            .contentMargins(.bottom, 80, for: .scrollContent)
            .scrollContentBackground(.hidden)
            .scrollDismissesKeyboard(.immediately)
            .stickyHeader { filters }
            .background(Theme.background)
            .overlay {
                if !store.hasLoaded {
                    ProgressView()
                }
            }
            .quickAddTask(to: store)
            .navigationTitle("Tasks")
            .toolbarTitleDisplayMode(.inlineLarge)
            .toolbar {
                ProfileToolbarItem(auth: auth)
            }
            .sheet(item: $editingTask) { task in
                TaskFormView(store: store, task: task)
            }
            .alert(
                "Delete this task?",
                isPresented: Binding(get: { confirmingDelete != nil }, set: { if !$0 { confirmingDelete = nil } }),
                presenting: confirmingDelete
            ) { task in
                Button("Delete", role: .destructive) {
                    store.delete(task, toasts: toasts)
                }
                Button("Cancel", role: .cancel) {}
            } message: { task in
                Text(task.title)
            }
            .alert("Something went wrong", isPresented: errorBinding) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(store.errorMessage ?? "")
            }
            .refreshWhileVisible(isActive) { await store.loadIfStale() }
            .loadErrorToast($store.loadError, isActive: isActive) { await store.load() }
            .haptic(.selection, trigger: store.mode)
        }
    }

    // MARK: - Filters

    /// Pinned above the list, so switching views is always in reach.
    private var filters: some View {
        HStack(spacing: 8) {
            ForEach(TasksStore.Mode.allCases) { mode in
                FilterPill(title: mode.rawValue, isSelected: store.mode == mode) {
                    withAnimation(.snappy) { store.mode = mode }
                }
            }
            Spacer(minLength: 0)
            if !store.projects.isEmpty {
                projectFilterMenu
            }
        }
    }

    /// One button that opens a checklist of projects; pick as many as you like.
    private var projectFilterMenu: some View {
        Menu {
            Button {
                withAnimation(.snappy) { store.projectFilter = [] }
            } label: {
                if store.projectFilter.isEmpty {
                    Label("All projects", systemImage: "checkmark")
                } else {
                    Text("All projects")
                }
            }
            Divider()
            ForEach(store.projects, id: \.self) { project in
                Toggle(project, isOn: Binding(
                    get: { store.projectFilter.contains(project) },
                    set: { isOn in
                        withAnimation(.snappy) {
                            if isOn { store.projectFilter.insert(project) } else { store.projectFilter.remove(project) }
                        }
                    }
                ))
            }
        } label: {
            let filter = store.projectFilter
            HStack(spacing: 5) {
                Image(systemName: "line.3.horizontal.decrease")
                    .font(.system(size: 13, weight: .semibold))
                Text(filter.isEmpty ? "Projects" : filter.count == 1 ? filter.first! : "\(filter.count) projects")
                    .lineLimit(1)
            }
            .dynamicTypeSize(...Chip.largestText)
            .font(.subheadline.weight(.medium))
            .foregroundStyle(filter.isEmpty ? Theme.foreground : Theme.background)
            .padding(.horizontal, 12)
            .padding(.vertical, 7)
            .background(filter.isEmpty ? Theme.fill : Theme.foreground, in: Capsule())
        }
        .menuActionDismissBehavior(.disabled)
        .accessibilityLabel("Filter by project")
    }

    // MARK: - Today

    @ViewBuilder
    private var todayContent: some View {
        if !store.routines.isEmpty {
            Section {
            } header: {
                VStack(alignment: .leading, spacing: 10) {
                    Label("Routines", systemImage: "repeat")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Theme.mutedForeground)
                    ChipRow(inset: 16) {
                        ForEach(store.routines) { task in
                            RoutineChip(task: task, onSelect: { editingTask = task }) {
                                Task { await store.complete(task, toasts: toasts) }
                            }
                            .contextMenu { taskMenu(task) }
                        }
                    }
                    .padding(.horizontal, -32)
                }
                .textCase(nil)
            }
        }

        let groups = store.whenGroups()
        if groups.isEmpty {
            emptySection(EmptyState(emoji: "🌷", title: "All clear", detail: "Enjoy your day. Add something below whenever you're ready."))
        }
        ForEach(groups) { group in
            Section {
                ForEach(group.tasks) { task in
                    if store.isQueued(task) {
                        queuedRow(task)
                    } else {
                        openRow(task)
                    }
                }
            } header: {
                SectionHeading(
                    title: group.title,
                    count: group.tasks.count,
                    tint: group.key == .overdue ? Theme.dueOverdue : Theme.mutedForeground
                )
            }
        }
    }

    // MARK: - Board

    @ViewBuilder
    private var boardContent: some View {
        if store.boardTodo.isEmpty && store.boardDoing.isEmpty && store.boardReview.isEmpty {
            emptySection(EmptyState(emoji: "🫧", title: "Nothing on the board", detail: "Add a task below to get started."))
        }
        boardSection("In review", tasks: store.boardReview, status: .inReview)
        boardSection("Doing", tasks: store.boardDoing, status: .inProgress)
        boardSection("To do", tasks: store.boardTodo, status: .todo)
    }

    @ViewBuilder
    private func boardSection(_ title: String, tasks: [TaskItem], status: TaskStatus) -> some View {
        if !tasks.isEmpty {
            Section {
                ForEach(tasks) { task in
                    openRow(task)
                }
                .onMove { source, destination in
                    Task { await store.move(in: status, from: source, to: destination) }
                }
            } header: {
                SectionHeading(title: title, count: tasks.count)
            } footer: {
                if status == .todo, tasks.count > 1 {
                    Text("Touch and hold a task to reorder.")
                        .font(.caption)
                        .foregroundStyle(Theme.faintForeground)
                }
            }
        }
    }

    // MARK: - Done

    @ViewBuilder
    private var doneContent: some View {
        if !store.visibleDone.isEmpty {
            Section {
                ForEach(store.visibleDone) { task in
                    TaskRow(task: task, onComplete: nil)
                        .contentShape(Rectangle())
                        .onTapGesture { editingTask = task }
                        .contextMenu { taskMenu(task) }
                        .listRowBackground(Theme.card)
                        .swipeActions(edge: .leading) {
                            Button {
                                Task { await store.reopen(task) }
                            } label: {
                                Label("Reopen", systemImage: "arrow.uturn.backward")
                            }
                            .tint(Theme.info)
                        }
                        .swipeActions(edge: .trailing) {
                            Button(role: .destructive) {
                                store.delete(task, toasts: toasts)
                            } label: {
                                Label("Delete", systemImage: "trash")
                            }
                        }
                }
                if store.canLoadMoreDone {
                    HStack {
                        Spacer()
                        ProgressView()
                        Spacer()
                    }
                    .listRowBackground(Color.clear)
                    .task { await store.loadMoreDone() }
                }
            }
        } else if !store.hasContent {
            couldNotLoad
        } else {
            Section {
                Text("Finished tasks land here.")
                    .font(.subheadline)
                    .foregroundStyle(Theme.mutedForeground)
                    .listRowBackground(Theme.card)
            }
        }
    }

    // MARK: - Nothing to show

    @ViewBuilder
    private func emptySection(_ empty: EmptyState) -> some View {
        if store.hasContent {
            section(empty)
        } else {
            couldNotLoad
        }
    }

    private var couldNotLoad: some View {
        section(EmptyState(emoji: "📡", title: "Couldn't load your tasks", detail: "Pull down to try again."))
    }

    private func section(_ state: EmptyState) -> some View {
        Section {
            state
                .padding(.vertical, 40)
                .listRowBackground(Color.clear)
        }
    }

    // MARK: - Rows

    private func openRow(_ task: TaskItem) -> some View {
        TaskRow(task: task) {
            Task { await store.complete(task, toasts: toasts) }
        }
        .contentShape(Rectangle())
        .onTapGesture { editingTask = task }
        .contextMenu { taskMenu(task) }
        .listRowBackground(Theme.card)
        .listRowSeparatorTint(Theme.border)
        .swipeActions(edge: .leading) {
            Button {
                Task { await store.complete(task, toasts: toasts) }
            } label: {
                Label("Done", systemImage: "checkmark")
            }
            .tint(Theme.primary)
        }
        .swipeActions(edge: .trailing) {
            Button(role: .destructive) {
                store.delete(task, toasts: toasts)
            } label: {
                Label("Delete", systemImage: "trash")
            }
            if task.status == .todo {
                Button {
                    Task { try? await store.update(task, with: .status(.inProgress, for: task)) }
                } label: {
                    Label("Start", systemImage: "play")
                }
                .tint(Theme.info)
            }
        }
    }

    /// Added without a connection: it can only be deleted until it's sent.
    private func queuedRow(_ task: TaskItem) -> some View {
        TaskRow(task: task, onComplete: nil, isWaiting: true)
            .contentShape(Rectangle())
            .onTapGesture { toasts.show("This one is still waiting for a connection.") }
            .listRowBackground(Theme.card)
            .listRowSeparatorTint(Theme.border)
            .swipeActions(edge: .trailing) {
                Button(role: .destructive) {
                    store.discardQueued(task)
                } label: {
                    Label("Delete", systemImage: "trash")
                }
            }
    }

    /// Press and hold a task: copy it as a prompt for Claude, or delete it.
    @ViewBuilder
    private func taskMenu(_ task: TaskItem) -> some View {
        Button {
            UIPasteboard.general.string = task.claudePrompt
            toasts.show("Copied for Claude")
        } label: {
            Label("Copy task", systemImage: "doc.on.doc")
        }
        Button(role: .destructive) {
            confirmingDelete = task
        } label: {
            Label("Delete", systemImage: "trash")
        }
    }

    private var errorBinding: Binding<Bool> {
        Binding(
            get: { isActive && store.errorMessage != nil },
            set: { if !$0 { store.errorMessage = nil } }
        )
    }
}

/// A repeating task as a small capsule you can tick off in place.
private struct RoutineChip: View {
    let task: TaskItem
    let onSelect: () -> Void
    let onComplete: () -> Void

    @State private var isTicked = false

    var body: some View {
        HStack(spacing: 8) {
            Button {
                guard !isTicked else { return }
                isTicked = true
                Task {
                    try? await Task.sleep(for: .milliseconds(450))
                    onComplete()
                }
            } label: {
                CheckCircle(isChecked: isTicked, size: 18)
            }
            .buttonStyle(.plain)
            .haptic(.success, trigger: isTicked) { _, new in new }
            .accessibilityLabel("Complete \(task.title)")

            Button(action: onSelect) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(task.title)
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(isTicked ? Theme.mutedForeground : Theme.foreground)
                        .strikethrough(isTicked, color: Theme.faintForeground)
                    if let recurrence = task.recurrenceLabel {
                        Text(recurrence)
                            .font(.caption)
                            .foregroundStyle(Theme.faintForeground)
                    }
                }
                .lineLimit(1)
            }
            .buttonStyle(.plain)
        }
        .padding(.leading, 10)
        .padding(.trailing, 14)
        .padding(.vertical, 9)
        .background(Theme.card, in: Capsule())
    }
}
