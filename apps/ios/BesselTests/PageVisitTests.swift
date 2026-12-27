import XCTest
@testable import Bessel

@MainActor
final class PageVisitTests: XCTestCase {
    override func setUp() async throws { MockURLProtocol.reset() }

    func testEveryPageHasItsName() {
        let tabs = AppTab.allCases.map { PageVisits.name(of: $0, health: .gym, more: .money) }
        XCTAssertEqual(tabs, ["ios-today", "ios-tasks", "ios-calendar", "ios-gym", "ios-money"])
        XCTAssertEqual(MoreSection.allCases.map { PageVisits.name(of: .more, health: .health, more: $0) }, ["ios-recipes", "ios-places", "ios-contacts", "ios-money"])
        XCTAssertEqual(PageVisits.name(of: .health, health: .health, more: .money), "ios-health")
    }

    func testAStayCountsOnceAndPassingByDoesNot() async throws {
        let client = makeTestClient()
        let passing = Task { await PageVisits.count("ios-tasks", client: client, after: .seconds(5)) }
        let staying = Task { await PageVisits.count("ios-today", client: client, after: .milliseconds(1)) }
        for _ in 0..<100 where MockURLProtocol.requests.isEmpty { try await Task.sleep(for: .milliseconds(10)) }
        try await Task.sleep(for: .milliseconds(100))
        passing.cancel()
        staying.cancel()
        await passing.value
        await staying.value

        XCTAssertEqual(MockURLProtocol.requests.map { $0.url!.path }, ["/v1/page-visits"])
        XCTAssertEqual(sentJSON(MockURLProtocol.requests[0])?["page"] as? String, "ios-today")
    }
}
