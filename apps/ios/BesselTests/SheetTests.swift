import SwiftUI
import XCTest
@testable import Bessel

@MainActor
final class SheetTests: XCTestCase {
    private var window: UIWindow!

    override func setUp() async throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        window = UIWindow(windowScene: scene)
    }

    override func tearDown() async throws {
        window.isHidden = true
        window.rootViewController = nil
        window = nil
        Clock.stoppedAt = nil
    }

    private func height(of sheet: some View) async throws -> UISheetPresentationController.Detent.Identifier? {
        window.rootViewController = UIHostingController(rootView: Color.clear.sheet(isPresented: .constant(true)) { sheet })
        window.makeKeyAndVisible()
        try await Task.sleep(for: .seconds(1))
        let presented = try XCTUnwrap(window.rootViewController?.presentedViewController)
        return try XCTUnwrap(presented.sheetPresentationController).selectedDetentIdentifier
    }

    private func rows(_ count: Int) -> some View {
        NavigationStack {
            List(0..<count, id: \.self) { Text("Row \($0)") }.pageList()
        }
        .halfSheet()
    }

    func testItOpensAllTheWayOnlyWhenItWouldHaveToBeScrolled() async throws {
        let short = try await height(of: rows(2))
        XCTAssertNotEqual(short, .large)
        let long = try await height(of: rows(30))
        XCTAssertEqual(long, .large)
    }

    func testATransactionIsSeenWhole() async throws {
        let transaction = await PreviewPages(.long).transaction()
        let opened = try await height(of: transaction)
        XCTAssertEqual(opened, .large)
    }

    func testEverySheetThatCanBeHalfwayOpensLikeThis() throws {
        let sources = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().appending(path: "Bessel")
        let files = try XCTUnwrap(FileManager.default.enumerator(at: sources, includingPropertiesForKeys: nil))
            .compactMap { $0 as? URL }
            .filter { $0.pathExtension == "swift" && $0.lastPathComponent != "Sheet.swift" }
        for file in files {
            let source = try String(contentsOf: file, encoding: .utf8)
            for line in source.components(separatedBy: "\n") where line.contains("presentationDetents(") && line.contains(".medium, .large") {
                XCTFail("Use halfSheet(): \(file.lastPathComponent) \(line.trimmingCharacters(in: .whitespaces))")
            }
        }
    }
}
