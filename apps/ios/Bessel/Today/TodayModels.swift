import Foundation

typealias PreparedWork = API.PreparedWorkSchema
typealias ClaudeQuestion = API.QuestionSchema
typealias Briefing = API.BriefingSchema
typealias BriefingItem = API.BriefingItem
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

extension URL {
    /// Only an https page, and its host the way it's said.
    static func webPage(_ text: String) -> (url: URL, host: String)? {
        guard let url = URL(string: text), url.scheme == "https", let host = url.host() else { return nil }
        return (url, host.hasPrefix("www.") ? String(host.dropFirst(4)) : host)
    }
}

extension DayFocus {
    /// Where it's done: a number to call or a web page, and nothing else.
    var way: (url: URL, label: String, icon: String)? {
        guard let text = url else { return nil }
        if let url = URL(string: text), url.scheme == "tel", text.count > "tel:".count { return (url, "Call", "phone.fill") }
        return URL.webPage(text).map { ($0.url, "Open \($0.host)", "arrow.up.right") }
    }
}

extension BriefingItem: Identifiable {
    /// Only a web page, and named so you know where a tap takes you.
    var link: (url: URL, host: String)? { url.flatMap(URL.webPage) }

    var laterLabel: String { movesTask ? "Move to tomorrow" : "Hide for today" }

    /// The same words as on the web (briefing-block.tsx).
    func outcome(_ state: API.ItemState) -> String {
        let name = "\u{201C}\(title)\u{201D}"
        if state == .done { return taskId == nil ? "\(name) done" : "\(name) ticked off" }
        return movesTask ? "\(name) moved to tomorrow" : "\(name) hidden for today"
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

typealias Lookup = API.LookupSchema

extension Lookup: Identifiable {
    var latestAnswer: API.LookupEntry? { entries.last { $0.kind != .asked } }

    /// The same words as on the web (lookups-block.tsx).
    var status: String {
        guard state == .waiting else { return latestAnswer?.text ?? "" }
        return tries > 0 ? "Not found yet - Claude tries again tonight" : "Claude takes it tonight"
    }

    var badge: String? {
        if state == .stuck { return "Needs you" }
        guard new else { return nil }
        return latestAnswer?.done == true ? "Dealt with" : "New answer"
    }
}

extension API.LookupEntry {
    /// What came of it, over the answer.
    var heading: String {
        guard kind == .found else { return "Couldn't find it" }
        return done ? "Dealt with" : "Found"
    }
}

extension API.LookupSource {
    /// Only a web page: anything else is just its name.
    var link: URL? {
        url.flatMap(URL.init(string:)).flatMap { ["http", "https"].contains($0.scheme) ? $0 : nil }
    }
}
