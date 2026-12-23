import SnapshotTesting
import SwiftUI
import XCTest
@testable import Bessel

/// Pages and shared parts against their pictures in `__Snapshots__`. After a
/// change that's meant to be seen, record new ones (README, "How it looks").
@MainActor
final class SnapshotTests: XCTestCase {
    /// iOS draws a little differently from one version to the next.
    private static let recordedOn = "26.0"

    private enum Look: String, CaseIterable {
        /// The narrowest iPhone, tall enough to show the whole page.
        case narrow
        /// The largest iPhone.
        case wide
        case dark
        /// The narrowest, with text at an accessibility size.
        case largeText = "large-text"

        var size: CGSize {
            switch self {
            case .narrow: CGSize(width: 375, height: 2600)
            case .wide, .dark: CGSize(width: 440, height: 956)
            case .largeText: CGSize(width: 375, height: 2600)
            }
        }
    }

    override func setUp() async throws {
        let version = UIDevice.current.systemVersion
        guard version == Self.recordedOn || version.hasPrefix(Self.recordedOn + ".") else {
            let reason = "The snapshots are from iOS \(Self.recordedOn), and this is \(version)."
            // CI is there to compare them, so there it's a mistake.
            if ProcessInfo.processInfo.environment["CI"] != nil { XCTFail(reason) }
            throw XCTSkip(reason)
        }
        UIView.setAnimationsEnabled(false)
    }

    override func tearDown() async throws {
        UIView.setAnimationsEnabled(true)
        Clock.stoppedAt = nil
    }

    func testComponents() async {
        await check(ComponentGallery(), "components", Look.allCases)
    }

    func testToday() async {
        await check(PreviewPages(.normal).today(), "normal", Look.allCases)
        await check(PreviewPages(.empty).today(), "empty")
        await check(PreviewPages(.loading).today(), "loading", [.wide])
        await check(PreviewPages(.error).today(), "error")
        await check(PreviewPages(.long).today(), "long", [.narrow, .wide, .largeText])
        await check(PreviewPages(.done).today(), "done")
    }

    func testPreparedWork() async {
        await check(PreviewPages(.normal).preparedWork(), "normal", [.wide, .dark, .largeText])
    }

    func testContacts() async {
        await check(PreviewPages(.normal).contacts(), "normal", Look.allCases)
        await check(PreviewPages(.empty).contacts(), "empty")
        await check(PreviewPages(.loading).contacts(), "loading", [.wide])
        await check(PreviewPages(.error).contacts(), "error")
        await check(PreviewPages(.long).contacts(), "long")
    }

    func testPerson() async {
        await check(PreviewPages(.normal).contact(), "normal", Look.allCases)
        await check(PreviewPages(.normal).contact(PreviewData.elsa), "nothing-known", [.wide])
        await check(PreviewPages(.normal).contact(PreviewData.johan), "only-a-contact", [.wide])
        await check(PreviewPages(.personLoading).contact(), "loading", [.narrow])
        await check(PreviewPages(.personError).contact(), "error", [.narrow])
        await check(PreviewPages(.long).contact(), "long", [.narrow, .largeText])
    }

    private func check(_ page: some View, _ name: String, _ looks: [Look] = [.narrow, .wide], file: StaticString = #filePath, testName: String = #function, line: UInt = #line) async {
        for look in looks {
            let image = await picture(of: page, look)
            assertSnapshot(of: image, as: .image(precision: 0.9999, perceptualPrecision: 0.98), named: "\(name)-\(look.rawValue)", file: file, testName: testName, line: line)
        }
    }

    private func picture(of page: some View, _ look: Look) async -> UIImage {
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first!
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(origin: .zero, size: look.size)
        window.traitOverrides.userInterfaceStyle = look == .dark ? .dark : .light
        window.traitOverrides.preferredContentSizeCategory = look == .largeText ? .accessibilityExtraLarge : .large
        window.rootViewController = UIHostingController(rootView: page)
        window.isHidden = false
        window.layoutIfNeeded()
        // For what SwiftUI measures first and lays out next.
        try? await Task.sleep(for: .milliseconds(400))
        // A spinner stands still.
        window.layer.speed = 0
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let image = UIGraphicsImageRenderer(size: look.size, format: format).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        window.isHidden = true
        window.rootViewController = nil
        return image
    }
}
