import SwiftUI

/// Shown on Today to someone who has just started: how a day in Bessel goes,
/// and the two things that make it work. It goes by itself once they're done.
struct StartGuide: Equatable {
    enum Progress: String {
        /// Not shown yet.
        case unseen
        case started
        case closed
    }

    let hasTask: Bool
    let hasCalendar: Bool

    var isFinished: Bool { hasTask && hasCalendar }

    static let progressKey = "today.startGuide"

    /// Nothing says someone is new until everything has loaded, and someone who
    /// has tasks isn't. `isKnown` is whether it has.
    static func isShown(_ guide: StartGuide, progress: Progress, isKnown: Bool) -> Bool {
        switch progress {
        case .unseen: isKnown && !guide.hasTask
        case .started: !guide.isFinished
        case .closed: false
        }
    }

    /// The next one to sign in on this phone may be new.
    static func forget() {
        UserDefaults.standard.removeObject(forKey: progressKey)
    }
}

struct StartGuideCard: View {
    let guide: StartGuide
    let onAddTask: () -> Void
    let onConnectCalendar: () -> Void
    let onClose: () -> Void

    @ScaledMetric(relativeTo: .body) private var iconWidth = 26.0

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text("How a day goes here")
                .font(.title2.weight(.bold))
                .foregroundStyle(Theme.foreground)
            VStack(alignment: .leading, spacing: 14) {
                part("sun.max", "In the day", "One thing to start with, then what else is due.")
                part("sunset", "In the evening", "Did it happen? If not, move it or let it go.")
                part("moon", "Before you sleep", "Write down what's on your mind, and leave it here.")
            }
            VStack(spacing: 0) {
                step("Add something to do", isDone: guide.hasTask, action: onAddTask)
                Divider().overlay(Theme.border)
                step("Connect your calendar", isDone: guide.hasCalendar, action: onConnectCalendar)
            }
            .padding(.vertical, -4)
            Button("Hide this", action: onClose)
                .buttonStyle(QuietButtonStyle())
                .padding(.leading, -10)
                .padding(.vertical, -8)
        }
        .card()
    }

    private func part(_ icon: String, _ title: String, _ detail: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: icon)
                .font(.body)
                .foregroundStyle(Theme.primary)
                .frame(width: iconWidth)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.body.weight(.medium))
                    .foregroundStyle(Theme.foreground)
                Text(detail)
                    .font(.subheadline)
                    .foregroundStyle(Theme.mutedForeground)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func step(_ title: String, isDone: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                CheckCircle(isChecked: isDone, tint: Theme.positive)
                Text(title)
                    .font(.body)
                    .foregroundStyle(isDone ? Theme.mutedForeground : Theme.foreground)
                    .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
                if !isDone {
                    Image(systemName: "chevron.right")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Theme.faintForeground)
                }
            }
            .padding(.vertical, 13)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(isDone)
        .accessibilityValue(isDone ? "Done" : "")
    }
}
