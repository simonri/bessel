import Foundation

typealias PersonBrief = API.PersonBrief
typealias PersonDetail = API.PersonDetail
typealias PersonDossier = API.PersonDossier
typealias PersonFact = API.PersonFact
typealias LifeEvent = API.EventBrief

extension PersonDossier {
    var about: [PersonFact] { facts.filter { !$0.mentioned } }

    /// Facts that only hold the name, so they may be about someone else.
    var mentions: [PersonFact] { facts.filter(\.mentioned) }
}

extension LifeEvent {
    /// When it happened, saying no more than is known: "19 Dec 2026", "Around
    /// 2009", "Jun 2022 - Feb 2024" (apps/web life-events.ts eventDays).
    var when: String {
        let pattern = switch precision {
        case .day: "d MMM yyyy"
        case .month: "MMM yyyy"
        case .year, .unknown: "yyyy"
        }
        let from = PersonText.format(happenedOn, pattern)
        let to = endedOn.map { PersonText.format($0, pattern) } ?? from
        return (approximate ? "Around " : "") + (from == to ? from : "\(from) - \(to)")
    }

    func isComing(today: Date = Clock.now, calendar: Calendar = .current) -> Bool {
        ContactText.daysBetween(today, and: happenedOn, calendar: calendar) > 0
    }

    var systemImage: String {
        switch category {
        case .birth: "figure.child"
        case .move: "house"
        case .work: "briefcase"
        case .education: "graduationcap"
        case .relationship: "heart"
        case .family: "person.2"
        case .health: "heart.text.square"
        case .travel: "airplane"
        case .milestone: "flag"
        case .decision: "signpost.right"
        case .other, .unknown: "circle.fill"
        }
    }

    /// Who else was there, and what kind of sensitive it is: "Elsa, Johan - Health".
    var footnote: String? {
        let kind: String? = switch sensitivity {
        case .normal, .unknown: nil
        case .health: "Health"
        case .money: "Money"
        case .relationships: "Relationships"
        case .private: "Private"
        }
        let parts = [people.isEmpty ? nil : people.joined(separator: ", "), kind].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " - ")
    }

    /// For a decision: how it turned out, or when to look back at it.
    var lookingBack: String? {
        if let outcome, !outcome.isEmpty { return "How it turned out: \(outcome)" }
        return reviewOn.map { "Look back \(PersonText.format($0, "d MMM yyyy"))" }
    }
}

/// A line of what's known about someone: "Lives in", "Gothenburg".
struct PersonLine: Equatable {
    let label: String
    let text: String
    var url: URL?
    var isGuess = false
}

enum PersonText {
    /// What Claude knows about someone: their card, then the facts, most important first.
    static func lines(_ dossier: PersonDossier, contactHasBirthday: Bool, today: Date = Clock.now) -> [PersonLine] {
        var lines: [PersonLine] = []
        if let person = dossier.person {
            if let relation = person.relation, !relation.isEmpty { lines.append(PersonLine(label: "In your life", text: relation)) }
            if !person.aliases.isEmpty { lines.append(PersonLine(label: "Also called", text: person.aliases.joined(separator: ", "))) }
            if !contactHasBirthday, let birthday = person.birthday.flatMap(birthday) {
                lines.append(PersonLine(label: "Birthday", text: ContactText.birthday(birthday, today: today, locale: Locale(identifier: "en_GB"))))
            }
            if let livesIn = person.livesIn, !livesIn.isEmpty { lines.append(PersonLine(label: "Lives in", text: livesIn)) }
            lines += person.socials.map { social in
                let name = social.handle.map { "@\($0)" } ?? social.url ?? ""
                let note = social.note.map { " - \($0)" } ?? ""
                return PersonLine(label: social.platform, text: name + note, url: socialURL(social))
            }
        }
        return lines + dossier.about.map(line)
    }

    static func line(_ fact: PersonFact) -> PersonLine {
        PersonLine(label: fact.attribute, text: fact.statement, isGuess: fact.status == .hypothesis)
    }

    /// "1998-05-03", or "--05-03" when the year isn't known.
    static func birthday(_ text: String) -> ContactBirthday? {
        let knowsYear = !text.hasPrefix("--")
        let parts = text.split(separator: "-").compactMap { Int($0) }
        guard parts.count == (knowsYear ? 3 : 2) else { return nil }
        return ContactBirthday(month: parts[parts.count - 2], day: parts[parts.count - 1], year: knowsYear ? parts[0] : nil)
    }

    private static let sites = [
        "instagram": "https://www.instagram.com/",
        "x": "https://x.com/",
        "twitter": "https://x.com/",
        "tiktok": "https://www.tiktok.com/@",
        "facebook": "https://www.facebook.com/",
        "linkedin": "https://www.linkedin.com/in/",
        "youtube": "https://www.youtube.com/@",
        "twitch": "https://www.twitch.tv/",
        "github": "https://github.com/",
        "telegram": "https://t.me/",
    ]

    /// Where an account is, from its web address or, for sites we know, its
    /// user name (apps/web life-events.ts socialUrl).
    static func socialURL(_ social: API.SocialOutput) -> URL? {
        if let url = social.url.flatMap(URL.init(string:)) {
            return ["http", "https"].contains(url.scheme?.lowercased()) ? url : nil
        }
        guard let site = sites[social.platform.trimmingCharacters(in: .whitespaces).lowercased()],
              let handle = social.handle?.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-_.")))
        else { return nil }
        return URL(string: site + handle)
    }

    static func format(_ date: Date, _ pattern: String) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = pattern
        return formatter.string(from: date)
    }
}
