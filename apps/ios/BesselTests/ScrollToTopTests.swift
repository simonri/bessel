import SwiftUI
import XCTest
@testable import Bessel

@MainActor
final class ScrollToTopTests: XCTestCase {
    private var window: UIWindow!

    override func setUp() async throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        window = UIWindow(windowScene: scene)
        // Low, so every page has to scroll.
        window.frame = CGRect(x: 0, y: 0, width: 375, height: 420)
    }

    override func tearDown() async throws {
        window.isHidden = true
        window.rootViewController = nil
        window = nil
        Clock.stoppedAt = nil
    }

    private func show(_ page: some View) async {
        window.rootViewController = UIHostingController(rootView: page)
        window.makeKeyAndVisible()
        window.layoutIfNeeded()
        try? await Task.sleep(for: .milliseconds(300))
    }

    private func scrollViews(in view: UIView) -> [UIScrollView] {
        view.subviews.flatMap(scrollViews) + [view as? UIScrollView].compactMap { $0 }
    }

    /// The page itself: the tallest thing that scrolls down.
    private func page() -> UIScrollView? {
        scrollViews(in: window)
            .filter { $0.contentSize.height > $0.bounds.height && $0.bounds.width > 300 }
            .max { $0.bounds.height < $1.bounds.height }
    }

    private func assertComesBackUp(_ name: String) throws {
        let page = try XCTUnwrap(page(), "\(name) doesn't scroll")
        let top = -page.adjustedContentInset.top
        page.setContentOffset(CGPoint(x: 0, y: top + 90), animated: false)

        ScrollToTop.scroll(in: window, animated: false)

        XCTAssertEqual(page.contentOffset.y, top, accuracy: 1, name)
    }

    func testEveryPageComesBackToItsTop() async throws {
        let pages = PreviewPages(.long)
        await show(await pages.today())
        try assertComesBackUp("Today")
        await show(await pages.tasks())
        try assertComesBackUp("Tasks")
        for section in [HealthSection.health, .gym] {
            await show(await pages.health(section))
            try assertComesBackUp(section.title)
        }
        for section in MoreSection.allCases where section != .money {
            await show(await pages.more(section))
            try assertComesBackUp(section.title)
        }
        for money in MoneyPage.allCases {
            await show(await pages.more(.money, money))
            try assertComesBackUp("Money, \(money)")
        }
    }

    func testAPageAtItsTopStaysThere() async throws {
        await show(await PreviewPages(.long).tasks())

        XCTAssertNil(ScrollToTop.scrolledPage(in: window))
    }

    func testTappingTheTabYoureOnScrollsItsPageUp() async throws {
        await show(await PreviewPages(.long).tabs())
        try? await Task.sleep(for: .seconds(1))
        let page = try XCTUnwrap(page())
        let top = -page.adjustedContentInset.top
        page.setContentOffset(CGPoint(x: 0, y: top + 90), animated: false)
        let tabs = try XCTUnwrap(tabBarController(in: try XCTUnwrap(window.rootViewController)))

        // What a tap on the bar tells SwiftUI.
        tabs.delegate?.tabBarController?(tabs, didSelect: try XCTUnwrap(tabs.selectedViewController))
        try? await Task.sleep(for: .seconds(1))

        XCTAssertEqual(page.contentOffset.y, top, accuracy: 1)
    }

    private func tabBarController(in controller: UIViewController) -> UITabBarController? {
        controller as? UITabBarController ?? controller.children.lazy.compactMap { self.tabBarController(in: $0) }.first
    }

    func testOnlyChoosingTheSameAgainCounts() {
        var chosen = AppTab.today
        var again = 0
        let selection = Binding { chosen } set: { chosen = $0 }.onReselect { again += 1 }

        selection.wrappedValue = .tasks
        XCTAssertEqual(chosen, .tasks)
        XCTAssertEqual(again, 0)
        selection.wrappedValue = .tasks
        XCTAssertEqual(again, 1)
    }
}
