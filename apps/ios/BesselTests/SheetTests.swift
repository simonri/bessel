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

    private func open(_ sheet: some View) async throws -> UISheetPresentationController {
        window.rootViewController = UIHostingController(rootView: Color.clear.sheet(isPresented: .constant(true)) { sheet })
        window.makeKeyAndVisible()
        try await Task.sleep(for: .seconds(1))
        let presented = try XCTUnwrap(window.rootViewController?.presentedViewController)
        return try XCTUnwrap(presented.sheetPresentationController)
    }

    private func heights(_ sheet: UISheetPresentationController) -> [UISheetPresentationController.Detent.Identifier] {
        sheet.detents.map(\.identifier)
    }

    private func rows(_ count: Int) -> some View {
        NavigationStack {
            List(0..<count, id: \.self) { Text("Row \($0)") }.pageList()
        }
        .halfSheet()
    }

    func testItOpensAllTheWayOnlyWhenItWouldHaveToBeScrolled() async throws {
        let short = try await open(rows(2))
        XCTAssertNotEqual(short.selectedDetentIdentifier, .large)
        XCTAssertEqual(heights(short).count, 2)
        let long = try await open(rows(30))
        XCTAssertEqual(long.selectedDetentIdentifier, .large)
    }

    func testAllTheWayUpItCanOnlyBeClosed() async throws {
        let long = try await open(rows(30))
        XCTAssertEqual(heights(long), [.large])

        let pulledUp = try await open(rows(2))
        pulledUp.selectedDetentIdentifier = .large
        pulledUp.delegate?.sheetPresentationControllerDidChangeSelectedDetentIdentifier?(pulledUp)
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertEqual(heights(pulledUp), [.large])
        XCTAssertEqual(pulledUp.selectedDetentIdentifier, .large)
    }

    func testNoSheetHasAGrabBar() async throws {
        for count in [2, 30] {
            let sheet = try await open(rows(count))
            XCTAssertFalse(sheet.prefersGrabberVisible, "\(count) rows")
        }
    }

    func testATransactionIsSeenWhole() async throws {
        let transaction = await PreviewPages(.long).transaction()
        let opened = try await open(transaction)
        XCTAssertEqual(opened.selectedDetentIdentifier, .large)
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
