import Foundation

typealias PreparedWork = API.PreparedWorkSchema
typealias ClaudeQuestion = API.QuestionSchema
typealias Mood = API.Mood
typealias MoodEntry = API.MoodSchema

extension PreparedWork: Identifiable {
    /// Private work doesn't say what it is until it's opened.
    var listTitle: String { `private` ? "Something private" : title }
    var listDetail: String? { `private` ? nil : why }

    var approveLabel: String { taskId == nil ? "Add to tasks" : "Add to the task" }

    var approveDetail: String {
        taskId == nil
            ? "Becomes the task \u{201C}\(nextStep)\u{201D}. Nothing is sent, booked or paid."
            : "Goes into the notes of the task it's for. Nothing is sent, booked or paid."
    }
}

extension ClaudeQuestion: Identifiable {
    var isIdea: Bool { kind == .idea }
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
