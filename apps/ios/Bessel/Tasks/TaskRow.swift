import SwiftUI

struct TaskRow: View {
    let task: TaskItem
    /// Nil for finished tasks, which show a static tick.
    let onComplete: (() -> Void)?
    /// Added without a connection and not sent yet.
    var isWaiting = false
    /// Off under a heading that says the day already.
    var showsDue = true

    @State private var isTicked = false

    private var isDone: Bool { task.status == .done || isTicked }

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            TaskTick(task: task, isTicked: $isTicked, onComplete: onComplete)
                .padding(.top, 1)

            VStack(alignment: .leading, spacing: 6) {
                Text(task.title)
                    .font(.body)
                    .foregroundStyle(isDone ? Theme.mutedForeground : Theme.foreground)
                    .strikethrough(isDone, color: Theme.faintForeground)
                    .lineLimit(3)
                    .animation(.easeOut(duration: 0.2), value: isDone)

                if hasMeta {
                    meta
                }
            }

            Spacer(minLength: 0)

            if task.priority >= 2, !isDone {
                Image(systemName: "flag.fill")
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.priorityColor(task.priority))
                    .padding(.top, 5)
                    .accessibilityLabel("\(task.priorityLabel ?? "") priority")
            }
        }
        .padding(.vertical, 4)
    }

    private var hasMeta: Bool {
        isWaiting || (showsDue && task.dueDate != nil) || task.completedAt != nil || task.project != nil || task.recurrenceLabel != nil
    }

    private var meta: some View {
        HStack(spacing: 8) {
            if isWaiting {
                Label("Waiting to sync", systemImage: "icloud.slash")
                    .labelStyle(CompactLabelStyle())
                    .font(.caption.weight(.medium))
                    .foregroundStyle(Theme.mutedForeground)
            }
            if task.status == .done, let completedAt = task.completedAt {
                Text(completedAt.formatted(.relative(presentation: .named)))
                    .font(.caption)
                    .foregroundStyle(Theme.faintForeground)
            } else if showsDue, let due = task.dueDate {
                Text(QuickTask.dueLabel(due))
                    .font(.caption.weight(.medium))
                    .foregroundStyle(dueColor(due))
            }
            if let recurrence = task.recurrenceLabel {
                Label(recurrence, systemImage: "repeat")
                    .labelStyle(CompactLabelStyle())
                    .font(.caption)
                    .foregroundStyle(Theme.mutedForeground)
            }
            if let project = task.project {
                Text(project)
                    .font(.caption.weight(.medium))
                    .foregroundStyle(Theme.pastel(PastelHue.forName(project)))
            }
        }
        .lineLimit(1)
    }

    private func dueColor(_ date: Date) -> Color {
        let days = TaskItem.daysUntil(date)
        if days < 0 { return Theme.dueOverdue }
        if days == 0 { return Theme.dueToday }
        return Theme.mutedForeground
    }
}

/// The circle that ticks a task off: it fills first, and then the task goes.
struct TaskTick: View {
    let task: TaskItem
    @Binding var isTicked: Bool
    /// Nil for finished tasks, which show a static tick.
    let onComplete: (() -> Void)?

    private var isDone: Bool { task.status == .done || isTicked }

    var body: some View {
        Button(action: tick) {
            CheckCircle(isChecked: isDone)
                .contentShape(Rectangle().inset(by: -8))
        }
        .buttonStyle(.plain)
        .disabled(onComplete == nil)
        .haptic(.success, trigger: isTicked) { _, new in new }
        .accessibilityLabel(isDone ? "Completed" : "Complete \(task.title)")
        // The row outlives a complete-then-undo (same task, same identity),
        // so the optimistic tick has to follow the task back to open.
        .onChange(of: task.status) { _, status in
            if status != .done { isTicked = false }
        }
    }

    private func tick() {
        guard let onComplete, !isTicked else { return }
        isTicked = true
        Task {
            try? await Task.sleep(for: .milliseconds(450))
            onComplete()
        }
    }
}

struct CompactLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 3) {
            configuration.icon
                .imageScale(.small)
            configuration.title
        }
    }
}
