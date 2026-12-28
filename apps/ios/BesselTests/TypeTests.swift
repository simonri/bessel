import XCTest

/// Text only looks calm while there are few styles of it, so a page can't bring
/// its own: they're all in `Support/Type.swift`.
final class TypeTests: XCTestCase {
    private static let roles = [
        "amount", "display", "lead", "fromAfar", "heading", "reading", "fact", "label", "support", "note", "fine", "grid", "chevron",
    ]

    func testEveryTextUsesAStyleFromTheScale() throws {
        let sources = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().appending(path: "Bessel")
        let files = try XCTUnwrap(FileManager.default.enumerator(at: sources, includingPropertiesForKeys: nil))
            .compactMap { $0 as? URL }
            .filter { $0.pathExtension == "swift" && $0.lastPathComponent != "Type.swift" && !$0.path().contains("/Generated/") }
        XCTAssertGreaterThan(files.count, 50)

        // An icon, an emoji or initials are drawn to a size of their own.
        let allowed = try Regex("\\.font\\((\\.(\(Self.roles.joined(separator: "|")))\\)|\\.system\\()")
        for file in files {
            for (index, line) in try String(contentsOf: file, encoding: .utf8).components(separatedBy: "\n").enumerated() {
                let place = "\(file.lastPathComponent):\(index + 1) \(line.trimmingCharacters(in: .whitespaces))"
                if line.contains(".font("), line.firstMatch(of: allowed) == nil {
                    XCTFail("Not in the scale: \(place)")
                }
                if line.contains("fontDesign(") || line.contains("design: .rounded") {
                    XCTFail("Another typeface: \(place)")
                }
            }
        }
    }
}
