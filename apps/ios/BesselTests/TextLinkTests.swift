import XCTest
@testable import Bessel

final class TextLinkTests: XCTestCase {
    private func addresses(_ text: String) -> [String] {
        TextLink.all(in: text).map(\.url.absoluteString)
    }

    func testLinksInTheOrderTheyComeAndOnce() {
        XCTAssertEqual(
            addresses("Pay at https://pay.example.com/i?id=4\nMore: http://example.se/a. Again https://pay.example.com/i?id=4"),
            ["https://pay.example.com/i?id=4", "http://example.se/a"]
        )
    }

    func testLeavesOutWhatIsAroundTheLink() {
        XCTAssertEqual(
            addresses("(see https://x.se/a). ”https://x.se/b”, [https://x.se/c]! https://x.se/d_(e)"),
            ["https://x.se/a", "https://x.se/b", "https://x.se/c", "https://x.se/d_(e)"]
        )
    }

    func testEmailAddresses() {
        let links = TextLink.all(in: "Mail help@example.com or mailto:anna@example.se")
        XCTAssertEqual(links.map(\.url.absoluteString), ["mailto:help@example.com", "mailto:anna@example.se"])
        XCTAssertEqual(links.map(\.label), ["help@example.com", "anna@example.se"])
        XCTAssertEqual(links.map(\.isEmail), [true, true])
        XCTAssertEqual(TextLink.all(in: "https://x.se/a").map(\.isEmail), [false])
    }

    func testABareAddressNeedsAPath() {
        XCTAssertEqual(addresses("Log in at example.com/my-page > Invoices"), ["https://example.com/my-page"])
        XCTAssertEqual(addresses("README.md, example.com, 1.5/2.0, and/or, src/lib/a.ts/b, file:///etc/x, javascript:alert(1)"), [])
    }

    func testLabelsReadWithoutTheScheme() {
        XCTAssertEqual(
            TextLink.all(in: "https://www.example.com/ HTTPS://example.com/docs/ example.se/a").map(\.label),
            ["example.com", "example.com/docs", "example.se/a"]
        )
    }

    func testNoLinksInAPastedPicture() {
        XCTAssertEqual(addresses("![photo.png](attachment:3f1c0f7e-0000-4000-8000-000000000002)"), [])
        XCTAssertEqual(addresses(""), [])
    }
}
