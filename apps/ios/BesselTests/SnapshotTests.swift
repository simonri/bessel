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

    /// All in dark mode, which is the one that's used.
    private enum Look: String, CaseIterable {
        /// The narrowest iPhone, tall enough to show the whole page.
        case narrow
        /// The largest iPhone.
        case wide
        /// The smallest screen there is, so the page has to scroll.
        case small

        var size: CGSize {
            switch self {
            case .narrow: CGSize(width: 375, height: 2600)
            case .wide: CGSize(width: 440, height: 956)
            case .small: CGSize(width: 375, height: 667)
            }
        }
    }

    /// Takes pictures on any iOS version, and of pages that aren't compared: `TEST_RUNNER_PICTURES=1`.
    private static let takesPictures = ProcessInfo.processInfo.environment["PICTURES"] != nil

    private struct Shown {
        let window: UIWindow
        let name: String
        let line: UInt
    }

    private var shown: [Shown] = []

    override func setUp() async throws {
        let version = UIDevice.current.systemVersion
        guard Self.takesPictures || version == Self.recordedOn || version.hasPrefix(Self.recordedOn + ".") else {
            throw XCTSkip("The snapshots are from iOS \(Self.recordedOn), and this is \(version).")
        }
        UIView.setAnimationsEnabled(false)
        StartGuide.forget()
    }

    override func tearDown() async throws {
        UIView.setAnimationsEnabled(true)
        Clock.stoppedAt = nil
    }

    func testComponents() async {
        show(ComponentGallery(), "components")
        show(FactGallery(), "facts")
        await compare()
    }

    func testToday() async {
        await show(PreviewPages(.normal).today(), "normal")
        await show(PreviewPages(.empty).today(), "empty")
        await show(PreviewPages(.loading).today(), "loading", [.wide])
        await show(PreviewPages(.error).today(), "error")
        await show(PreviewPages(.long).today(), "long")
        await show(PreviewPages(.done).today(), "done")
        await show(PreviewPages(.firstDay).today(), "first-day")
        await show(PreviewPages(.asks).today(), "asks", [.narrow])
        await show(PreviewPages(.normal).costs(), "costs-opened", [.wide])
        await show(PreviewPages(.long).costs(), "costs-opened-long", [.narrow])
        await compare()
    }

    /// The clock stands still for all that's shown at once, so each time of day has its own.
    func testTodayInTheEvening() async {
        await show(PreviewPages(.evening).today(), "open")
        await show(PreviewPages(.eveningClear).today(), "clear")
        await compare()
    }

    func testTodayAfterMidnight() async {
        await show(PreviewPages(.night).today(), "done")
        await show(PreviewPages(.nightOpen).today(), "open")
        await show(PreviewPages(.nightQuiet).today(), "quiet")
        await compare()
    }

    func testPreparedWork() async {
        await show(PreviewPages(.normal).preparedWork(), "normal", [.wide])
        await compare()
    }

    func testLookups() async {
        await show(PreviewPages(.normal).lookup(0), "answered", [.wide])
        await show(PreviewPages(.normal).lookup(1), "not-found", [.narrow])
        await show(PreviewPages(.normal).lookup(3), "dealt-with", [.narrow])
        await show(PreviewPages(.normal).earlierLookups(), "earlier", [.wide])
        await show(PreviewPages(.empty).earlierLookups(), "earlier-empty", [.wide])
        await compare()
    }

    func testTasks() async {
        for mode in TasksStore.Mode.allCases {
            await show(PreviewPages(.normal).tasks(mode), "normal-\(mode)")
            await show(PreviewPages(.empty).tasks(mode), "empty-\(mode)", [.wide])
            await show(PreviewPages(.error).tasks(mode), "error-\(mode)", [.wide])
        }
        await compare()
    }

    func testRecipes() async {
        await show(PreviewPages(.normal).recipe(), "recipe", [.narrow])
        await show(PreviewPages(.empty).recipes(), "empty", [.wide])
        await show(PreviewPages(.error).recipes(), "error", [.wide])
        await compare()
    }

    func testCategories() async {
        await show(PreviewPages(.normal).categories(), "categories")
        await compare()
    }

    /// These go by the real date, so they are only for looking at.
    func testPagesThatFollowTheDate() async throws {
        try XCTSkipUnless(Self.takesPictures, "Set TEST_RUNNER_PICTURES=1 to take them.")
        for state in [PreviewState.normal, .long] {
            for section in MoreSection.allCases where section != .money {
                await show(PreviewPages(state).more(section), "\(section)-\(state)")
                await compare()
            }
            for page in MoneyPage.allCases {
                await show(PreviewPages(state).more(.money, page), "money-\(page)-\(state)")
                await compare()
            }
            for section in [HealthSection.health, .gym] {
                await show(PreviewPages(state).health(section), "\(section)-\(state)")
                await compare()
            }
            await show(PreviewPages(state).taskForm(), "task-\(state)")
            await show(PreviewPages(state).transaction(), "transaction-\(state)")
        }
        await show(PreviewPages(.normal).calendar(), "calendar", [.wide])
        show(PreviewPages(.normal).settings(), "settings")
        await compare()
    }

    func testContacts() async {
        await show(PreviewPages(.normal).contacts(), "normal")
        await show(PreviewPages(.empty).contacts(), "empty")
        await show(PreviewPages(.loading).contacts(), "loading", [.wide])
        await show(PreviewPages(.error).contacts(), "error")
        await show(PreviewPages(.long).contacts(), "long")
        await compare()
    }

    func testPerson() async {
        await show(PreviewPages(.normal).contact(), "normal")
        await show(PreviewPages(.normal).contact(PreviewData.elsa), "nothing-known", [.wide])
        await show(PreviewPages(.normal).contact(PreviewData.johan), "only-a-contact", [.wide])
        await show(PreviewPages(.personLoading).contact(), "loading", [.narrow])
        await show(PreviewPages(.personError).contact(), "error", [.narrow])
        await show(PreviewPages(.long).contact(), "long", [.narrow])
        await compare()
    }

    func testTaskNotes() async throws {
        await show(PreviewPages(.normal).taskNotes(), "notes")
        try await Task.sleep(for: .milliseconds(600))
        let image = try XCTUnwrap(UIImage(data: PreviewData.picture))
        let marker = ImageMarker(id: "a", name: "wall.png", crop: ImageCrop(x: 0, y: 0, width: 50, height: 100))
        show(TaskImageViewer(image: image, marker: marker, onChange: { _ in }) {}, "image")
        show(TaskImageViewer(image: image, marker: marker, onChange: { _ in }, onRemove: {}, isCropping: true), "crop")
        await compare()
    }

    func testKlarnaImport() async {
        var differs = KlarnaImportTests.result
        differs.created = 0
        differs.drift = -4_900
        for (phase, name) in [(KlarnaImport.Phase.done(KlarnaImportTests.result), "done"), (.done(differs), "differs"), (.unsent, "unsent")] {
            show(KlarnaImportProgress(phase: phase) {}.frame(maxWidth: .infinity, maxHeight: .infinity).background(Theme.background), name)
        }
        await compare()
    }

    /// The page ends where its content does, and the + isn't over the last row.
    func testScrolledToTheEnd() async {
        await show(PreviewPages(.normal).today(), "today", [.small])
        await show(PreviewPages(.normal).tasks(.board), "tasks", [.small])
        await show(PreviewPages(.normal).contact(), "person", [.small])
        // A list learns how long it is as its rows come into view.
        for _ in 0..<4 {
            try? await Task.sleep(for: .milliseconds(200))
            for page in shown { scrollToTheEnd(page.window) }
        }
        await compare()
    }

    private func scrollToTheEnd(_ view: UIView) {
        if let scroll = view as? UIScrollView, scroll.bounds.height > 300 {
            let end = scroll.contentSize.height + scroll.adjustedContentInset.bottom - scroll.bounds.height
            scroll.setContentOffset(CGPoint(x: 0, y: max(end, -scroll.adjustedContentInset.top)), animated: false)
        }
        view.subviews.forEach(scrollToTheEnd)
    }

    /// Puts the page on a screen of its own for each look; `compare` takes the pictures.
    private func show(_ page: some View, _ name: String, _ looks: [Look] = [.narrow, .wide], line: UInt = #line) {
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first!
        for look in looks {
            let window = UIWindow(windowScene: scene)
            window.frame = CGRect(origin: .zero, size: look.size)
            window.traitOverrides.userInterfaceStyle = .dark
            window.traitOverrides.preferredContentSizeCategory = .large
            window.rootViewController = UIHostingController(rootView: page)
            window.isHidden = false
            window.layoutIfNeeded()
            shown.append(Shown(window: window, name: "\(name)-\(look.rawValue)", line: line))
        }
    }

    private func compare(file: StaticString = #filePath, testName: String = #function) async {
        // For what SwiftUI measures first and lays out next, on all of them at once.
        try? await Task.sleep(for: .milliseconds(400))
        for page in shown {
            assertSnapshot(of: picture(of: page.window), as: .image(precision: 0.9999, perceptualPrecision: 0.98), named: page.name, file: file, testName: testName, line: page.line)
            page.window.isHidden = true
            page.window.rootViewController = nil
        }
        shown = []
    }

    private func picture(of window: UIWindow) -> UIImage {
        // A spinner stands still.
        window.layer.speed = 0
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: window.bounds.size, format: format).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
    }
}
