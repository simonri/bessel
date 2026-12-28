import XCTest
@testable import Bessel

final class AddButtonTests: XCTestCase {
    private var scroll = AddButtonScroll()

    override func setUp() {
        scroll = AddButtonScroll()
    }

    func testItStepsAsideOnTheWayDownAndComesBackOnTheWayUp() {
        for y in stride(from: 0, through: 300, by: 5) { scroll.scroll(to: CGFloat(y), end: 1000) }
        XCTAssertTrue(scroll.isAside)

        scroll.scroll(to: 295, end: 1000)
        XCTAssertTrue(scroll.isAside, "A finger resting isn't scrolling up")
        scroll.scroll(to: 280, end: 1000)
        XCTAssertFalse(scroll.isAside)
    }

    func testBouncingAtTheEndDoesntBringItBack() {
        scroll.scroll(to: 1000, end: 1000)
        scroll.scroll(to: 1080, end: 1000)
        scroll.scroll(to: 1000, end: 1000)
        XCTAssertTrue(scroll.isAside)
    }

    func testAPageThatFitsMovesItWhenPulled() {
        scroll.scroll(to: 5, end: -20)
        XCTAssertFalse(scroll.isAside)
        scroll.scroll(to: 40, end: -20)
        scroll.scroll(to: 0, end: -20)
        XCTAssertTrue(scroll.isAside, "The last row can be reached once the page has settled")
        scroll.scroll(to: -40, end: -20)
        XCTAssertFalse(scroll.isAside)
    }

    func testAtTheTopItsAlwaysThere() {
        scroll.scroll(to: 13, end: 1000)
        XCTAssertTrue(scroll.isAside)
        scroll.scroll(to: 0, end: 1000)
        XCTAssertFalse(scroll.isAside)
    }
}
