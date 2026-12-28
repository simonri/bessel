import Foundation

/// The part of an image that shows, in percent of the whole.
struct ImageCrop: Equatable {
    var x: Double, y: Double, width: Double, height: Double

    static let whole = ImageCrop(x: 0, y: 0, width: 100, height: 100)
    private static let smallest = 5.0

    /// Nil when it's the whole image, which needs no crop.
    var meaningful: ImageCrop? { width > 99.5 && height > 99.5 ? nil : self }

    /// Which edges are dragged; none of them moves it all.
    struct Edges: OptionSet, Hashable {
        let rawValue: Int
        static let top = Edges(rawValue: 1), bottom = Edges(rawValue: 2), left = Edges(rawValue: 4), right = Edges(rawValue: 8)
    }

    /// After a drag of this many percent, never outside the image.
    func dragged(_ edges: Edges, by dx: Double, _ dy: Double) -> ImageCrop {
        func clamp(_ value: Double, _ low: Double, _ high: Double) -> Double { min(max(value, low), high) }
        if edges.isEmpty {
            return ImageCrop(x: clamp(x + dx, 0, 100 - width), y: clamp(y + dy, 0, 100 - height), width: width, height: height)
        }
        var left = x, top = y, right = x + width, bottom = y + height
        if edges.contains(.left) { left = clamp(left + dx, 0, right - Self.smallest) }
        if edges.contains(.right) { right = clamp(right + dx, left + Self.smallest, 100) }
        if edges.contains(.top) { top = clamp(top + dy, 0, bottom - Self.smallest) }
        if edges.contains(.bottom) { bottom = clamp(bottom + dy, top + Self.smallest, 100) }
        return ImageCrop(x: left, y: top, width: right - left, height: bottom - top)
    }
}

/// An image in a task's notes, written like the web does (image-marker.ts):
/// `![name|width|crop=x,y,width,height](attachment:id)`, where only the name is always there.
struct ImageMarker: Equatable {
    var id: String
    var name: String
    /// As large as the image is, or as fits, when nil.
    var width: Double?
    var crop: ImageCrop?

    private static let pending = "pending:"
    static func pendingID() -> String { pending + UUID().uuidString.lowercased() }
    /// Not uploaded yet, so it must never be saved.
    var isPending: Bool { id.hasPrefix(Self.pending) }

    private static let pattern = try! NSRegularExpression(pattern: #"!\[([^\]\n]*)\]\(attachment:([^)\s]+)\)"#)

    static func all(in text: String) -> [(marker: ImageMarker, range: NSRange)] {
        let source = text as NSString
        return pattern.matches(in: text, range: NSRange(location: 0, length: source.length)).map { match in
            var parts = source.substring(with: match.range(at: 1)).components(separatedBy: "|")
            var marker = ImageMarker(id: source.substring(with: match.range(at: 2)).lowercased(), name: "")
            while parts.count > 1, let last = parts.last {
                if marker.crop == nil, marker.width == nil, let crop = crop(last) {
                    marker.crop = crop
                } else if marker.width == nil, last.wholeMatch(of: /[1-9][0-9]{0,4}/) != nil {
                    marker.width = Double(last)
                } else {
                    break
                }
                parts.removeLast()
            }
            marker.name = parts.joined(separator: "|")
            return (marker, match.range)
        }
    }

    static func ids(in text: String) -> Set<String> { Set(all(in: text).map(\.marker.id)) }

    /// The text with each marker rewritten, or taken out where `change` gives nil.
    static func map(_ text: String, _ change: (ImageMarker) -> ImageMarker?) -> String {
        let result = NSMutableString(string: text)
        for (marker, range) in all(in: text).reversed() {
            let changed = change(marker)
            if changed != marker { result.replaceCharacters(in: range, with: changed?.text ?? "") }
        }
        return result as String
    }

    /// The text with the image on a line of its own at `offset`, or last.
    static func insert(_ marker: ImageMarker, into text: String, at offset: Int?) -> (text: String, end: Int) {
        let result = NSMutableString(string: text)
        let at = min(offset ?? result.length, result.length)
        let startsLine = at == 0 || result.character(at: at - 1) == 10
        let added = (startsLine ? "" : "\n") + marker.text + "\n"
        result.insert(added, at: at)
        return (result as String, at + (added as NSString).length)
    }

    var text: String {
        var parts = [name.replacing(/[\[\]\n]/, with: " ")]
        if let width { parts.append(String(Int(width.rounded()))) }
        if let crop { parts.append("crop=" + [crop.x, crop.y, crop.width, crop.height].map(Self.short).joined(separator: ",")) }
        return "![\(parts.joined(separator: "|"))](attachment:\(id))"
    }

    private static func short(_ value: Double) -> String {
        let rounded = (value * 10).rounded() / 10
        return rounded == rounded.rounded() ? String(Int(rounded)) : String(rounded)
    }

    private static func crop(_ part: String) -> ImageCrop? {
        guard part.wholeMatch(of: /crop=[0-9.]+(,[0-9.]+){3}/) != nil else { return nil }
        let numbers = part.dropFirst(5).split(separator: ",").compactMap { Double($0) }
        guard numbers.count == 4, numbers[2] > 0, numbers[3] > 0, numbers[0] + numbers[2] <= 101, numbers[1] + numbers[3] <= 101 else { return nil }
        return ImageCrop(x: numbers[0], y: numbers[1], width: numbers[2], height: numbers[3])
    }
}
