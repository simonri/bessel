import Foundation

typealias PreparedWork = API.PreparedWorkSchema
typealias ClaudeQuestion = API.QuestionSchema
typealias Mood = API.Mood
typealias MoodEntry = API.MoodSchema

extension PreparedWork: Identifiable {
    var approveLabel: String { taskId == nil ? "Add to tasks" : "Add to the task" }

    var approveDetail: String {
        taskId == nil
            ? "Becomes the task \u{201C}\(nextStep)\u{201D}. Nothing is sent, booked or paid."
            : "Goes into the notes of the task it's for. Nothing is sent, booked or paid."
    }
}

extension ClaudeQuestion: Identifiable {
    var isIdea: Bool { kind == .idea }

    /// What a tap on `option` does to a task. Your own words do nothing by themselves.
    func step(for option: String) -> API.StepSchema? {
        multiple ? nil : steps.first { $0.option == option && $0.do != .unknown }
    }
}

extension API.StepSchema {
    /// Day first, like every date in Bessel.
    private static let dayFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_GB")
        formatter.dateFormat = "d MMM"
        return formatter
    }()

    private var dayLabel: String { day.map(Self.dayFormatter.string) ?? "" }

    /// Said on the button, before the tap.
    var promise: String {
        switch self.do {
        case .move: "Moves \u{201C}\(taskTitle)\u{201D} to \(dayLabel)"
        case .done: "Ticks off \u{201C}\(taskTitle)\u{201D}"
        case .drop: "Cancels \u{201C}\(taskTitle)\u{201D}"
        case .unknown: ""
        }
    }

    var outcome: String {
        switch self.do {
        case .move: "\u{201C}\(taskTitle)\u{201D} moved to \(dayLabel)"
        case .done: "\u{201C}\(taskTitle)\u{201D} done"
        case .drop: "\u{201C}\(taskTitle)\u{201D} cancelled"
        case .unknown: ""
        }
    }
}

extension Mood {
    var label: String {
        switch self {
        case .tired: "Tired"
        case .stressed: "Stressed"
        case .low: "Low"
        case .energetic: "Energetic"
        case .unknown: "Not as usual"
        }
    }

    var emoji: String {
        switch self {
        case .tired: "😴"
        case .stressed: "😵‍💫"
        case .low: "🌧️"
        case .energetic: "⚡️"
        case .unknown: "💭"
        }
    }

    /// The reasons offered, the same as on the web (mood-block.tsx).
    var reasons: [String] {
        switch self {
        case .tired: ["Slept badly", "Too much work", "Long day", "Don't know"]
        case .stressed: ["Work", "Money", "Someone", "Too much at once", "Don't know"]
        case .low: ["Someone", "Lonely", "Something didn't work out", "Don't know"]
        case .energetic: ["Slept well", "Got something done", "Someone", "Been out"]
        case .unknown: []
        }
    }
}
