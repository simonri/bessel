import Foundation

/// A web or email address written in plain text, such as a task's notes.
struct TextLink: Identifiable, Equatable {
    let url: URL
    /// The address as people read it, without the scheme or "www.".
    let label: String

    var id: URL { url }
    var isEmail: Bool { url.scheme == "mailto" }

    /// Every address in the text once, in the order they come. A bare one needs a path ("x.se/a"), or file names would count.
    static func all(in text: String) -> [TextLink] {
        let range = NSRange(text.startIndex..., in: text)
        var seen = Set<URL>()
        return pattern.matches(in: text, range: range).compactMap { match in
            guard let found = Range(match.range, in: text) else { return nil }
            let written = trimmed(String(text[found]))
            guard let url = URL(string: address(written)), seen.insert(url).inserted else { return nil }
            return TextLink(url: url, label: label(written))
        }
    }

    private static let pattern = try! NSRegularExpression(
        pattern: #"\b(?:https?://|mailto:)[^\s<>"]+"#
            + #"|(?<![\p{L}\p{N}_.+-])[\p{L}\p{N}_.+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+"#
            + #"|(?<![\p{L}\p{N}_.@/-])(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}/[^\s<>"]*"#,
        options: .caseInsensitive
    )

    /// Without sentence punctuation, quotes and a closing bracket the address didn't open, as in "(see https://x.se/a)."
    private static func trimmed(_ raw: String) -> String {
        var link = Substring(raw)
        while let last = link.last, ".,;:!?'\"*”’»«".contains(last) || isUnopened(last, in: link) {
            link.removeLast()
        }
        return String(link)
    }

    private static func isUnopened(_ last: Character, in link: Substring) -> Bool {
        guard let open: Character = [")": "(", "]": "["][last] else { return false }
        return link.count { $0 == open } < link.count { $0 == last }
    }

    private static func hasPrefix(_ text: String, _ prefix: String) -> Bool {
        text.range(of: prefix, options: [.anchored, .caseInsensitive]) != nil
    }

    private static func address(_ written: String) -> String {
        if ["http://", "https://", "mailto:"].contains(where: { hasPrefix(written, $0) }) { return written }
        return written.contains("/") ? "https://\(written)" : "mailto:\(written)"
    }

    private static func label(_ written: String) -> String {
        var label = Substring(written)
        for prefix in ["http://", "https://", "mailto:", "www."] where hasPrefix(String(label), prefix) {
            label = label.dropFirst(prefix.count)
        }
        if label.last == "/" { label.removeLast() }
        return String(label)
    }
}
