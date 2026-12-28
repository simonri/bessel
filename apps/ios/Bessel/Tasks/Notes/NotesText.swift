import Foundation

/// A task's notes the way they read: the plain text cut into words and the marks between
/// them. A mark takes one place on screen and keeps what's written, so putting the pieces
/// together again always gives the same text back.
struct NotesText: Equatable {
    enum Mark: Equatable {
        case bullet(level: Int)
        case checkbox(isDone: Bool, level: Int)
        case quote
        case image(ImageMarker)
        /// Says how the text beside it looks, and isn't seen itself: `**`, `# `.
        case hidden
    }

    struct Style: OptionSet, Hashable {
        let rawValue: Int
        static let bold = Style(rawValue: 1), italic = Style(rawValue: 2), struck = Style(rawValue: 4), code = Style(rawValue: 8)
        static let link = Style(rawValue: 16), heading = Style(rawValue: 32), quote = Style(rawValue: 64)
    }

    struct Piece: Equatable {
        /// What's written.
        let source: String
        let mark: Mark?
        let style: Style

        fileprivate var sourceLength: Int { (source as NSString).length }
        var length: Int { mark == nil ? sourceLength : 1 }
    }

    let pieces: [Piece]
    var source: String { pieces.map(\.source).joined() }

    init(_ text: String) {
        let whole = text as NSString
        var pieces: [Piece] = []
        var isCode = false
        var start = 0
        while start < whole.length {
            let line = whole.lineRange(for: NSRange(location: start, length: 0))
            let written = whole.substring(with: line)
            let isFence = written.drop { $0 == " " }.hasPrefix("```")
            if isCode || isFence {
                pieces.append(Piece(source: written, mark: nil, style: .code))
                if isFence { isCode.toggle() }
            } else {
                pieces += Self.line(written)
            }
            start = NSMaxRange(line)
        }
        self.pieces = pieces
    }

    // MARK: - Reading a line

    private static func line(_ line: String) -> [Piece] {
        var rest = line
        var style: Style = []
        var pieces: [Piece] = []
        func take(_ prefix: Substring, _ mark: Mark) {
            pieces.append(Piece(source: String(prefix), mark: mark, style: style))
            rest = String(rest.dropFirst(prefix.count))
        }
        if let match = line.prefixMatch(of: /([ \t]*)[-*+] (?:\[([ xX])\] )?/) {
            let level = match.1.reduce(0) { $0 + ($1 == "\t" ? 2 : 1) } / 2
            take(match.0, match.2.map { .checkbox(isDone: $0 != " ", level: level) } ?? .bullet(level: level))
        } else if let match = line.prefixMatch(of: #/\#{1,3}[ ]/#) {
            style = .heading
            take(match.0, .hidden)
        } else if let match = line.prefixMatch(of: #/>[ ]/#) {
            style = .quote
            take(match.0, .quote)
        }
        return pieces + inline(rest, style)
    }

    private struct Span { let open: NSRange, inside: NSRange, close: NSRange, style: Style }

    /// Later ones never reach into code or addresses, where a `*` or `_` is just that.
    private static let spans: [(NSRegularExpression, Style)] = ([
        (#"(`)([^`\n]+)(`)"#, .code),
        (#"(\[)([^\[\]\n]*[^\[\]\s][^\[\]\n]*)(\]\((?:https?:|mailto:)[^)\s]+\))"#, .link),
        (#"(\*\*)(?=\S)([^\n]*?\S)(\*\*)"#, .bold),
        (#"(~~)(?=\S)([^\n]*?\S)(~~)"#, .struck),
        (#"(?<![\p{L}\p{N}*])(\*)(?=[^\s*])([^*\n]*?[^\s*])(\*)(?![\p{L}\p{N}*])"#, .italic),
        (#"(?<![\p{L}\p{N}_])(_)(?=[^\s_])([^\n]*?[^\s_])(_)(?![\p{L}\p{N}_])"#, .italic),
    ] as [(String, Style)]).map { (try! NSRegularExpression(pattern: $0.0, options: .caseInsensitive), $0.1) }
    private static let address = try! NSRegularExpression(pattern: #"(?:https?://|mailto:)[^\s<>"]+"#, options: .caseInsensitive)

    private static func inline(_ text: String, _ base: Style) -> [Piece] {
        let whole = text as NSString
        let all = NSRange(location: 0, length: whole.length)
        let images = ImageMarker.all(in: text)
        var closed = images.map(\.range)
        var found: [Span] = []
        for (pattern, style) in spans {
            // Only now: an address inside a link or code is already spoken for.
            if style == .bold { closed += address.matches(in: text, range: all).map(\.range) }
            for match in pattern.matches(in: text, range: all) {
                let span = Span(open: match.range(at: 1), inside: match.range(at: 2), close: match.range(at: 3), style: style)
                let marks = [span.open, span.close]
                let isFree = !closed.contains { range in marks.contains { NSIntersectionRange($0, range).length > 0 } }
                let nests = found.allSatisfy { other in
                    let common = NSIntersectionRange(match.range, NSUnionRange(other.open, other.close))
                    return common.length == 0 || common == match.range && NSIntersectionRange(match.range, other.inside) == match.range
                        || NSIntersectionRange(NSUnionRange(other.open, other.close), span.inside) == NSUnionRange(other.open, other.close)
                }
                guard isFree, nests else { continue }
                found.append(span)
                if style == .code { closed.append(match.range) }
                if style == .link { closed.append(span.close) }
            }
        }

        var marks: [(range: NSRange, mark: Mark)] = images.map { ($0.range, .image($0.marker)) }
        marks += found.flatMap { [($0.open, .hidden), ($0.close, .hidden)] }
        marks.sort { $0.range.location < $1.range.location }

        var pieces: [Piece] = []
        func words(to end: Int, from start: Int) {
            // Cut where a style starts or ends, which is always at a mark.
            guard end > start else { return }
            let range = NSRange(location: start, length: end - start)
            let style = found.reduce(base) { NSIntersectionRange($1.inside, range).length > 0 ? $0.union($1.style) : $0 }
            pieces.append(Piece(source: whole.substring(with: range), mark: nil, style: style))
        }
        var at = 0
        for (range, mark) in marks {
            words(to: range.location, from: at)
            pieces.append(Piece(source: whole.substring(with: range), mark: mark, style: base))
            at = NSMaxRange(range)
        }
        words(to: whole.length, from: at)
        return pieces
    }

    // MARK: - Places

    /// Where a place on screen is in the written text.
    func sourceOffset(_ place: Int) -> Int {
        var shown = 0, written = 0
        for piece in pieces {
            if place < shown + piece.length { return written + (piece.mark == nil ? place - shown : 0) }
            shown += piece.length
            written += piece.sourceLength
        }
        return written
    }

    /// Where a place in the written text is on screen; after the mark when it's in one.
    func place(_ sourceOffset: Int) -> Int {
        var shown = 0, written = 0
        for piece in pieces {
            if sourceOffset <= written { return shown }
            if sourceOffset < written + piece.sourceLength { return shown + (piece.mark == nil ? sourceOffset - written : 1) }
            shown += piece.length
            written += piece.sourceLength
        }
        return shown
    }

    // MARK: - Writing

    /// Return on a line of a list goes on with the list, and on an empty one ends it.
    /// Nil where it's only a new line.
    static func newLine(in text: String, at selection: NSRange) -> (text: String, caret: Int)? {
        let whole = text as NSString
        let line = whole.lineRange(for: NSRange(location: selection.location, length: 0))
        let written = whole.substring(with: line).trimmingCharacters(in: .newlines)
        let before = whole.substring(with: NSRange(location: line.location, length: selection.location - line.location))
        let prefix: Substring
        let next: String
        if let match = written.prefixMatch(of: /([ \t]*[-*+] )(\[[ xX]\] )?/) {
            prefix = match.0
            next = String(match.1) + (match.2 == nil ? "" : "[ ] ")
        } else if let match = written.prefixMatch(of: /([ \t]*)([0-9]{1,6})([.)] )/), let number = Int(match.2) {
            prefix = match.0
            next = "\(match.1)\(number + 1)\(match.3)"
        } else {
            return nil
        }
        guard before.count >= prefix.count else { return nil }
        let result = NSMutableString(string: text)
        if written.count == prefix.count, selection.length == 0 {
            result.deleteCharacters(in: NSRange(location: line.location, length: (String(prefix) as NSString).length))
            return (result as String, line.location)
        }
        result.replaceCharacters(in: selection, with: "\n" + next)
        return (result as String, selection.location + 1 + (next as NSString).length)
    }

    /// The text with the checkbox written at `offset` ticked, or not any more.
    static func toggled(_ text: String, at offset: Int) -> String {
        let whole = NSMutableString(string: text)
        let line = whole.lineRange(for: NSRange(location: offset, length: 0))
        let box = whole.range(of: #"\[[ xX]\]"#, options: .regularExpression, range: line)
        guard box.location != NSNotFound else { return text }
        whole.replaceCharacters(in: box, with: whole.substring(with: box) == "[ ]" ? "[x]" : "[ ]")
        return whole as String
    }
}
