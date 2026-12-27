import Foundation

typealias DayFocus = API.Focus

/// One thing to start with and the rest of what's due, by the same rules as
/// the web's Today (apps/web/src/components/today/today-summary.ts).
struct TodayPlan {
    struct Focus: Equatable {
        let title: String
        /// Why this one today, when Claude chose it.
        let why: String?
        /// The task behind it; what Claude chose may not be one.
        let task: TaskItem?
        /// Set when Claude chose it.
        let chosen: DayFocus?

        var id: UUID? { chosen?.id ?? task?.id }
        var isStarted: Bool { task?.status == .inProgress }
    }

    private(set) var focus: Focus?
    /// What Claude chose, once it's done.
    private(set) var finished: DayFocus?
    /// Everything else started, due or in review, most pressing first.
    private(set) var rest: [TaskItem] = []
    /// What "Something else" puts off, empty when there's nothing else to offer.
    private(set) var skippable: [UUID] = []

    /// `skipped` are the ones put off today: they step back in the queue, and
    /// the first of them returns when all are. `elsewhere` are on the page
    /// already. From the evening on only what Claude chose is asked about:
    /// it's too late to be handed something new.
    init(tasks: [TaskItem], chosen: DayFocus?, skipped: [UUID], elsewhere: Set<UUID> = [], now: Date = Clock.now) {
        let handsOut = DayPart(now) == .day
        let queue = Self.queue(tasks, now: now)
        let review = tasks.filter { $0.status == .inReview && Self.isShown($0, now: now) }.sorted(by: Self.isMorePressing)
        let first = Self.first(in: queue, skipped: skipped)
        let chosenTask = chosen?.taskId.flatMap { id in tasks.first { $0.id == id } }

        // An open task says it isn't done, whatever the focus last said: it may have just been reopened.
        if chosen?.state == .done, chosenTask == nil { finished = chosen }
        // Moved or let go is dealt with too, and there's nothing to say about it.
        let isOpen = chosen?.state == .open || (chosen?.state == .done && chosenTask != nil)

        if let chosen, isOpen, !skipped.contains(chosen.id) {
            focus = Focus(title: chosen.title, why: chosen.why, task: chosenTask, chosen: chosen)
            if handsOut {
                skippable = [chosen.id]
                if let chosenTask, queue.count > 1 { skippable.append(chosenTask.id) }
            }
        } else if let first, handsOut {
            focus = Focus(title: first.title, why: nil, task: first, chosen: nil)
            if queue.count > 1 { skippable = [first.id] }
        }
        rest = ([first].compactMap { $0 } + (queue + review).filter { $0.id != first?.id })
            .filter { $0.id != focus?.task?.id && !elsewhere.contains($0.id) }
    }

    /// What's put off after putting off `more` too. Once round with nothing
    /// left, it starts over from the top.
    static func skipping(_ more: [UUID], after skipped: [UUID], tasks: [TaskItem], now: Date = Clock.now) -> [UUID] {
        let all = skipped + more
        guard let next = first(in: queue(tasks, now: now), skipped: all) else { return all }
        return all.contains(next.id) ? [] : all
    }

    private static func first(in queue: [TaskItem], skipped: [UUID]) -> TaskItem? {
        queue.first { !skipped.contains($0.id) } ?? queue.first
    }

    /// What's started, then what's due today or was before.
    private static func queue(_ tasks: [TaskItem], now: Date) -> [TaskItem] {
        let shown = tasks.filter { isShown($0, now: now) }
        return shown.filter { $0.status == .inProgress }.sorted(by: isMorePressing)
            + shown.filter { $0.status == .todo && isDue($0, now: now) }.sorted(by: isMorePressing)
    }

    /// Routines only show up once they're due.
    private static func isShown(_ task: TaskItem, now: Date) -> Bool {
        !task.isRecurring || isDue(task, now: now)
    }

    static func isDue(_ task: TaskItem, now: Date) -> Bool {
        task.dueDate.map { TaskItem.daysUntil($0, now: now) <= 0 } ?? false
    }

    private static func isMorePressing(_ lhs: TaskItem, _ rhs: TaskItem) -> Bool {
        if lhs.priority != rhs.priority { return lhs.priority > rhs.priority }
        let (left, right) = (lhs.dueDate ?? .distantFuture, rhs.dueDate ?? .distantFuture)
        return left == right ? lhs.position < rhs.position : left < right
    }
}
