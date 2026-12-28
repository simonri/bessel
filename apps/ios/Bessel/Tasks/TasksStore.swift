import Foundation
import Observation
import SwiftUI

@MainActor
@Observable
final class TasksStore {
    enum Mode: String, CaseIterable, Identifiable {
        case today = "Today"
        case board = "Board"
        case done = "Done"

        var id: String { rawValue }
    }

    /// Open tasks grouped by when they matter, mirroring the web Today view.
    struct WhenGroup: Identifiable {
        enum Key: String {
            case doing, review, overdue, today, week, later, someday
        }

        let key: Key
        let tasks: [TaskItem]
        var id: Key { key }

        var title: String {
            switch key {
            case .doing: "Doing"
            case .review: "In review"
            case .overdue: "Overdue"
            case .today: "Today"
            case .week: "This week"
            case .later: "Later"
            case .someday: "Someday"
            }
        }
    }

    var mode: Mode = .today
    /// Projects to show; empty shows everything.
    var projectFilter: Set<String> = []
    private(set) var open: [TaskItem] = []
    /// Added without a connection and still on their way, shown in Today.
    private(set) var queued: [TaskItem] = []
    private(set) var done: [TaskItem] = []
    private(set) var projects: [String] = []
    private(set) var hasLoaded = false
    /// Whether the tasks ever came over. Until then an empty list says nothing about them.
    private(set) var hasContent = false
    /// Whether the last try to get them went through.
    private(set) var isUpToDate = false
    /// A change that didn't go through; shown as an alert.
    var errorMessage: String?
    /// A refresh that didn't go through; shown quietly over what's already there.
    var loadError: String?

    private let client: APIClient
    private let outbox: DeleteOutbox
    private let cache: ResponseCache
    @ObservationIgnored private let queue: TaskQueue
    @ObservationIgnored private var isSendingQueue = false
    @ObservationIgnored private var loads = LoadGeneration()
    @ObservationIgnored private let changes = SerialQueues<UUID>()
    private var donePage = 1
    private var doneMaxPage = 1
    /// Bumped by every full load, so a "load more" that started before it
    /// doesn't append a page from the old list.
    @ObservationIgnored private var doneEpoch = 0

    private struct Snapshot: Codable {
        let open: [TaskItem]
        let done: [TaskItem]
        let doneMaxPage: Int
        let projects: [String]
    }

    private static let cacheKey = "tasks.v1"

    init(services: AppServices, queue: TaskQueue? = nil) {
        client = services.client
        outbox = services.outbox
        cache = services.cache
        self.queue = queue ?? TaskQueue(account: services.account)
        queued = self.queue.tasks.map(\.placeholder)
        if let snapshot = cache.load(Snapshot.self, key: Self.cacheKey) {
            let pending = outbox.pendingIDs
            open = snapshot.open.filter { !pending.contains($0.id) && $0.status != .unknown }
            done = snapshot.done.filter { !pending.contains($0.id) }
            doneMaxPage = snapshot.doneMaxPage
            projects = snapshot.projects
            hasLoaded = true
            hasContent = true
        }
    }

    func images(of task: TaskItem) -> TaskImages { TaskImages(client: client, taskID: task.id) }

    var hasOpen: Bool { !open.isEmpty || !queued.isEmpty }
    /// Whether there has ever been a task.
    var hasAny: Bool { hasOpen || !done.isEmpty }
    var canLoadMoreDone: Bool { donePage < doneMaxPage }

    // MARK: - Derived lists

    private func matchesFilter(_ task: TaskItem) -> Bool {
        projectFilter.isEmpty || task.project.map(projectFilter.contains) == true
    }

    var routines: [TaskItem] {
        open.filter { $0.isRecurring && matchesFilter($0) }
    }

    var oneOffs: [TaskItem] {
        open.filter { !$0.isRecurring && matchesFilter($0) }
    }

    var boardTodo: [TaskItem] { oneOffs.filter { $0.status == .todo } }
    var boardDoing: [TaskItem] { oneOffs.filter { $0.status == .inProgress } }
    var boardReview: [TaskItem] { oneOffs.filter { $0.status == .inReview } }
    var visibleDone: [TaskItem] { done.filter(matchesFilter) }

    /// Ticked off since the day began, latest first.
    func doneToday(now: Date = Clock.now) -> [TaskItem] {
        let day = Clock.dayStarts(now)..<Clock.dayStarts(now, plus: 1)
        return done.filter { $0.completedAt.map(day.contains) ?? false }
    }

    func whenGroups(now: Date = Clock.now) -> [WhenGroup] {
        var buckets: [WhenGroup.Key: [TaskItem]] = [:]
        for task in oneOffs + queued.filter(matchesFilter) {
            buckets[when(task, now: now), default: []].append(task)
        }
        buckets[.overdue]?.sort { ($0.dueDate ?? .distantPast) < ($1.dueDate ?? .distantPast) }
        let order: [WhenGroup.Key] = [.doing, .review, .overdue, .today, .week, .later, .someday]
        return order.compactMap { key in
            guard let tasks = buckets[key], !tasks.isEmpty else { return nil }
            return WhenGroup(key: key, tasks: tasks)
        }
    }

    private func when(_ task: TaskItem, now: Date) -> WhenGroup.Key {
        if task.status == .inProgress { return .doing }
        if task.status == .inReview { return .review }
        guard let due = task.dueDate else { return .someday }
        let days = TaskItem.daysUntil(due, now: now)
        if days < 0 { return .overdue }
        if days == 0 { return .today }
        if days < 7 { return .week }
        return .later
    }

    // MARK: - Loading

    func loadIfStale() async {
        try? await sendQueued()
        guard loads.isStale(maxAge: AppServices.freshFor) else { return }
        await load()
    }

    /// Sends waiting tasks first, so the list that comes back already has them.
    func load() async {
        try? await sendQueued()
        let ticket = loads.begin()
        defer { hasLoaded = true }
        do {
            async let openTask: [TaskItem] = client.getAllPages("/v1/tasks", query: [
                URLQueryItem(name: "status", value: "todo"),
                URLQueryItem(name: "status", value: "in_progress"),
                URLQueryItem(name: "status", value: "in_review"),
                URLQueryItem(name: "sorting", value: "position"),
            ])
            async let doneTask: TaskListResponse = client.get("/v1/tasks", query: doneQuery(page: 1))
            async let projectsTask: [Project] = client.get("/v1/projects")
            let (openItems, doneResponse, projectList) = try await (openTask, doneTask, projectsTask)
            guard loads.isCurrent(ticket) else { return }

            let pending = outbox.pendingIDs
            open = openItems.filter { !pending.contains($0.id) && $0.status != .unknown }
            done = doneResponse.items.filter { !pending.contains($0.id) }
            donePage = 1
            doneMaxPage = doneResponse.pagination.maxPage
            doneEpoch += 1
            projects = projectList.map(\.name).sorted { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending }
            hasContent = true
            isUpToDate = true
            loadError = nil
            loads.finish(ticket)
            cache.save(Snapshot(open: openItems, done: doneResponse.items, doneMaxPage: doneMaxPage, projects: projects), as: Self.cacheKey)
        } catch {
            guard loads.isCurrent(ticket), !error.isCancellation else { return }
            isUpToDate = false
            loadError = error.userMessage
        }
    }

    func loadMoreDone() async {
        guard canLoadMoreDone else { return }
        let epoch = doneEpoch
        do {
            let response: TaskListResponse = try await client.get("/v1/tasks", query: doneQuery(page: donePage + 1))
            guard epoch == doneEpoch else { return }
            donePage += 1
            doneMaxPage = response.pagination.maxPage
            let known = Set(done.map(\.id)).union(outbox.pendingIDs)
            done += response.items.filter { !known.contains($0.id) }
        } catch {
            guard !error.isCancellation else { return }
            loadError = error.userMessage
        }
    }

    private func doneQuery(page: Int) -> [URLQueryItem] {
        [
            URLQueryItem(name: "status", value: "done"),
            URLQueryItem(name: "sorting", value: "-completed_at"),
            URLQueryItem(name: "limit", value: "50"),
            URLQueryItem(name: "page", value: String(page)),
        ]
    }

    // MARK: - Mutations

    /// Kept on the phone first, then sent, so it's never lost to a bad
    /// connection. Returns false when it's waiting to be sent; throws when the
    /// server turned it down.
    @discardableResult
    func create(_ draft: TaskCreate) async throws -> Bool {
        loads.invalidate()
        let pending = queue.add(draft)
        withAnimation(.snappy) { queued = queue.tasks.map(\.placeholder) }
        rememberProject(draft.project)
        try await sendQueued(reporting: pending.id)
        return !queue.contains(pending.id)
    }

    func isQueued(_ task: TaskItem) -> Bool {
        queue.contains(task.id)
    }

    /// Deleting a task that never reached the server: it just stops waiting.
    func discardQueued(_ task: TaskItem) {
        queue.remove(task.id)
        withAnimation(.snappy) { queued = queue.tasks.map(\.placeholder) }
    }

    /// Sends waiting tasks oldest first and stops at the first that can't get
    /// through. One the server turns down is dropped and said out loud, or
    /// thrown when it's `reporting`, the one just added.
    func sendQueued(reporting id: UUID? = nil) async throws {
        guard !isSendingQueue else { return }
        isSendingQueue = true
        defer { isSendingQueue = false }
        while let pending = queue.tasks.first {
            do {
                let created: TaskItem = try await client.post("/v1/tasks", body: pending.draft, idempotencyKey: pending.id.uuidString)
                queue.remove(pending.id)
                withAnimation(.snappy) {
                    queued = queue.tasks.map(\.placeholder)
                    place(created)
                }
            } catch where error.leavesChangeWaiting {
                return
            } catch {
                queue.remove(pending.id)
                withAnimation(.snappy) { queued = queue.tasks.map(\.placeholder) }
                if pending.id == id { throw error }
                errorMessage = "\u{201C}\(pending.draft.title)\u{201D} couldn't be added. \(error.userMessage)"
            }
        }
    }

    func update(_ task: TaskItem, with update: TaskUpdate) async throws {
        loads.invalidate()
        let updated: TaskItem = try await changes.run(task.id) { [client] in
            try await client.patch("/v1/tasks/\(task.id)", body: update)
        }
        withAnimation(.snappy) { place(updated) }
        rememberProject(updated.project)
    }

    /// `onUndo` takes back what was said along with it.
    func complete(_ task: TaskItem, toasts: ToastCenter, onUndo: (() async -> Void)? = nil) async {
        loads.invalidate()
        withAnimation(.snappy) { open.removeAll { $0.id == task.id } }
        do {
            let response: TaskCompleteResponse = try await changes.run(task.id) { [client] in
                try await client.post("/v1/tasks/\(task.id)/complete")
            }
            withAnimation(.snappy) {
                place(response.completedTask)
                if let next = response.nextTask, next.status != .done {
                    place(next)
                }
            }
            toasts.show("Done") { [weak self] in
                Task {
                    await onUndo?()
                    await self?.undoComplete(response)
                }
            }
        } catch {
            report(error)
            await load()
        }
    }

    /// Puts the task back and removes the next occurrence it spawned, in one
    /// request where the server supports it so the two can't come apart.
    private func undoComplete(_ response: TaskCompleteResponse) async {
        loads.invalidate()
        let task = response.completedTask
        if let next = response.nextTask {
            withAnimation(.snappy) { open.removeAll { $0.id == next.id } }
        }
        do {
            let reopened: TaskItem = try await changes.run(task.id) { [client] in
                do {
                    return try await client.post("/v1/tasks/\(task.id)/undo-complete")
                } catch let error as APIError where error.isMissingRoute {
                    // An older server: the same thing in two steps.
                    if let next = response.nextTask {
                        try? await client.deleteNoContent("/v1/tasks/\(next.id)")
                    }
                    return try await client.post("/v1/tasks/\(task.id)/reopen")
                }
            }
            withAnimation(.snappy) { place(reopened) }
        } catch {
            report(error)
            await load()
        }
    }

    func reopen(_ task: TaskItem) async {
        loads.invalidate()
        do {
            let reopened: TaskItem = try await changes.run(task.id) { [client] in
                try await client.post("/v1/tasks/\(task.id)/reopen")
            }
            withAnimation(.snappy) { place(reopened) }
        } catch {
            report(error)
        }
    }

    /// Hides the task right away and deletes it for real after the undo
    /// window, so Undo never has to recreate it.
    func delete(_ task: TaskItem, toasts: ToastCenter) {
        loads.invalidate()
        let wasOpen = open.contains { $0.id == task.id }
        withAnimation(.snappy) {
            open.removeAll { $0.id == task.id }
            done.removeAll { $0.id == task.id }
        }
        outbox.schedule(task.id, path: "/v1/tasks/\(task.id)")
        toasts.show("Task deleted") { [weak self] in
            guard let self, outbox.cancel(task.id) else { return }
            withAnimation(.snappy) {
                if wasOpen {
                    self.open.append(task)
                    self.open.sort { $0.position < $1.position }
                } else {
                    self.done.insert(task, at: 0)
                }
            }
        }
    }

    /// Reorders within one board column and renormalizes that column's positions
    /// to (index + 1) * 1000, the same renormalization the web board uses.
    func move(in status: TaskStatus, from source: IndexSet, to destination: Int) async {
        var column = switch status {
        case .todo: boardTodo
        case .inReview: boardReview
        default: boardDoing
        }
        column.move(fromOffsets: source, toOffset: destination)
        let reordered = column.enumerated().map { index, task in
            var task = task
            task.position = Double(index + 1) * 1000
            return task
        }
        loads.invalidate()
        let positions = Dictionary(uniqueKeysWithValues: reordered.map { ($0.id, $0.position) })
        open = open.map { task in
            var task = task
            if let position = positions[task.id] { task.position = position }
            return task
        }.sorted { $0.position < $1.position }
        do {
            try await client.patchNoContent(
                "/v1/tasks/reorder",
                body: reordered.map { TaskReorderItem(id: $0.id, position: $0.position) }
            )
        } catch {
            report(error)
            await load()
        }
    }

    private func place(_ task: TaskItem) {
        open.removeAll { $0.id == task.id }
        done.removeAll { $0.id == task.id }
        switch task.status {
        case .todo, .inProgress, .inReview:
            open.append(task)
            open.sort { $0.position < $1.position }
        case .done:
            done.insert(task, at: 0)
        case .cancelled, .unknown:
            break
        }
    }

    private func rememberProject(_ project: String?) {
        guard let project, !projects.contains(project) else { return }
        projects.append(project)
        projects.sort { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending }
    }

    private func report(_ error: Error) {
        if error.isCancellation { return }
        errorMessage = error.userMessage
    }
}
