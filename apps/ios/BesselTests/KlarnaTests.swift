import WebKit
import XCTest
@testable import Bessel

final class KlarnaAddressTests: XCTestCase {
    private func decide(_ address: String, inside: Bool = false) throws -> KlarnaAddress {
        KlarnaAddress.decide(try XCTUnwrap(URL(string: address)), isMainFrame: !inside)
    }

    func testOnlyKlarnasSignInPagesStay() throws {
        for address in ["https://app.klarna.com/se/", "https://login.klarna.com/x?y=1", "https://APP.klarna.com/"] {
            XCTAssertEqual(try decide(address), .stay, address)
        }
        for address in [
            "http://app.klarna.com/", "https://klarna.com.example.com/", "https://app.klarna.com.example.com/", "https://example.com/app.klarna.com",
            "https://evilklarna.com/", "https://app.klarna.com@example.com/", "https://app.klarna.com:8443/", "https://www.klarna.com/",
            "about:blank", "file:///etc/hosts", "javascript:alert(1)", "tel:123", "itms-apps://example",
        ] {
            XCTAssertEqual(try decide(address), .stop, address)
        }
    }

    func testBankIDOpensInItsApp() throws {
        for address in ["bankid:///?autostarttoken=made-up&redirect=null", "BANKID:///", "https://app.bankid.com/?autostarttoken=made-up"] {
            XCTAssertEqual(try decide(address), .bankID, address)
            XCTAssertEqual(try decide(address, inside: true), .bankID, address)
        }
        XCTAssertEqual(try decide("http://app.bankid.com/"), .stop)
        XCTAssertEqual(try decide("https://bankid.com/"), .stop)
        XCTAssertEqual(try decide("https://app.bankid.com.example.com/"), .stop)
    }

    func testFramesInsideThePageOnlyLoadOverHTTPS() throws {
        XCTAssertEqual(try decide("https://example.com/", inside: true), .stay)
        XCTAssertEqual(try decide("about:blank", inside: true), .stay)
        XCTAssertEqual(try decide("http://example.com/", inside: true), .stop)
        XCTAssertEqual(try decide("itms-apps://example", inside: true), .stop)
    }
}

final class KlarnaAnswersTests: XCTestCase {
    private static func purchases(next: String) -> String { #"{"data":{"transactionsList":{"items":[{}],"paginationToken":\#(next)}}}"# }
    private static func newest(_ day: String, next: String?) -> String {
        #"{"items":[{"groupHeader":{"headerKey":"\#(day)"}}],"cursor":\#(next.map { "\"\($0)\"" } ?? "null")}"#
    }

    private static let since = DateParsing.dateOnly.date(from: "2026-01-10")

    /// Reads from made-up answers, and says what was asked for.
    private func read(_ answers: [String: String], logosSince: Date? = since) async -> (found: KlarnaAnswers?, asked: [String]) {
        var asked: [String] = []
        let found = try? await KlarnaAnswers.read(logosSince: { logosSince }) { what, next in
            asked.append("\(what) \(next)")
            guard let answer = answers["\(what) \(next)"] ?? answers[what] else { throw URLError(.timedOut) }
            return Data(answer.utf8)
        }
        return (found, asked)
    }

    private let normal = [
        "purchases 0": purchases(next: "100"), "purchases 100": purchases(next: "null"), "active": "{}", "completed": "{}",
        "newestPurchases ": newest("2026-01-10", next: "a"), "newestPurchases a": newest("2026-01-09", next: "b"),
    ]

    func testEveryPageIsReadAndLogosOnlyAsFarBackAsNeeded() async {
        let (found, asked) = await read(normal)
        XCTAssertEqual(asked, ["purchases 0", "purchases 100", "active ", "completed ", "newestPurchases ", "newestPurchases a"])
        XCTAssertEqual(found?.purchases.count, 2)
        XCTAssertEqual(found?.newestPurchases.count, 2)
    }

    func testLogosAreNotReadWhenNoneIsMissing() async {
        let (found, asked) = await read(normal, logosSince: nil)
        XCTAssertEqual(asked.count, 4)
        XCTAssertEqual(found?.newestPurchases, [])
    }

    func testPurchasesAreImportedWithoutLogosThatCannotBeRead() async {
        for page in ["{}", nil] {
            let (found, _) = await read(normal.merging(["newestPurchases a": page ?? ""]) { $1 })
            XCTAssertEqual(found?.purchases.count, 2)
            XCTAssertEqual(found?.newestPurchases, [])
        }
    }

    func testLogosStopAtFiftyPagesOrTheLast() async {
        let endless = await read(normal.merging(["newestPurchases ": Self.newest("2026-01-10", next: "a"), "newestPurchases a": Self.newest("2026-01-10", next: "a")]) { $1 })
        XCTAssertEqual(endless.found?.newestPurchases.count, 50)
        let last = await read(normal.merging(["newestPurchases ": Self.newest("2026-01-10", next: nil)]) { $1 })
        XCTAssertEqual(last.found?.newestPurchases.count, 1)
    }

    func testNothingIsImportedWhenAnyOfThePurchasesCannotBeRead() async {
        let unreadable = ["{}", "<html>", #"{"errors":[{}],"data":{"transactionsList":{"items":[]}}}"#, Self.purchases(next: #""text""#)]
        for answer in unreadable {
            let (found, _) = await read(normal.merging(["purchases 100": answer]) { $1 })
            XCTAssertNil(found, answer)
        }
        for part in ["active", "completed"] {
            let (found, _) = await read(normal.merging([part: "<html>"]) { $1 })
            XCTAssertNil(found, part)
        }
        let endless = await read(normal.merging(["purchases 100": Self.purchases(next: "100")]) { $1 })
        XCTAssertNil(endless.found, "A list that never ends")
    }
}

@MainActor
final class KlarnaSendingTests: XCTestCase {
    override func setUp() { MockURLProtocol.reset() }

    private func money() -> MoneyStore {
        let client = makeTestClient()
        return MoneyStore(services: AppServices(
            client: client, account: "test", outbox: DeleteOutbox(client: client, account: "test", fileURL: temporaryURL("deletes.json")),
            cache: ResponseCache(account: "test", root: temporaryURL("cache"))
        ))
    }

    func testKlarnasAnswersAreSentUntouchedUnderTheSameKey() async throws {
        MockURLProtocol.respond(with: [(200, [:], #"{"created":1,"updated":0,"paid_at_purchase":0,"payments":2,"owed":84900,"drift":0,"declined":0,"unrecognized_plans":[]}"#)])
        let account = UUID()
        let answers = KlarnaAnswers(
            purchases: [Data(#"{"id":9007199254740993}"#.utf8), Data(#"{"aB":1}"#.utf8)], active: Data(#"{"made":"up"}"#.utf8), completed: Data("{}".utf8)
        )
        let money = money()
        for _ in 0..<2 {
            let result = try await money.importFromKlarna(answers, into: account)
            XCTAssertEqual(result.owed, 84_900)
        }
        let request = try XCTUnwrap(MockURLProtocol.requests.first)
        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertEqual(request.url?.path(), "/v1/klarna/import-responses")
        XCTAssertEqual(MockURLProtocol.requests.map { $0.value(forHTTPHeaderField: "Idempotency-Key") }, [answers.id, answers.id])
        let sent = try XCTUnwrap(sentJSON(request))
        XCTAssertEqual(sent as NSDictionary, [
            "bank_account_id": account.uuidString.lowercased(), "purchases": [["id": 9_007_199_254_740_993], ["aB": 1]],
            "active": ["made": "up"], "completed": [:] as [String: Any], "newest_purchases": [] as [Any],
        ] as NSDictionary)
    }

    func testTheServerSaysHowFarBackLogosAreMissing() async {
        let money = money()
        MockURLProtocol.respond(with: [(200, [:], #"{"newest_purchases_since":"2026-01-10"}"#), (200, [:], #"{"newest_purchases_since":null}"#), (500, [:], "{}")])
        let since = await money.klarnaLogosMissingSince()
        XCTAssertEqual(since, DateParsing.dateOnly.date(from: "2026-01-10"))
        let none = await money.klarnaLogosMissingSince()
        XCTAssertNil(none)
        let unknown = await money.klarnaLogosMissingSince()
        XCTAssertNil(unknown)
        XCTAssertEqual(MockURLProtocol.requests.first?.url?.path(), "/v1/klarna/needs")
    }
}

@MainActor
final class KlarnaImportTests: XCTestCase {
    static let result = API.KlarnaImportResponse(
        created: 3, updated: 1, paidAtPurchase: 9, payments: 2, owed: 84_900, drift: 0, declined: 0, unrecognizedPlans: []
    )

    func testWhatWasReadIsSentAgainWhenBesselDidNotGetIt() async {
        let read = KlarnaAnswers(purchases: [Data("made up".utf8)])
        var sent: [KlarnaAnswers] = []
        let klarna = KlarnaImport(logosSince: { nil }) { answers in
            sent.append(answers)
            if sent.count == 1 { throw URLError(.notConnectedToInternet) }
            return Self.result
        }
        await klarna.deliver(read)
        XCTAssertEqual(klarna.phase, .unsent)
        await klarna.sendAgain()
        XCTAssertEqual(klarna.phase, .done(Self.result))
        XCTAssertEqual(sent, [read, read])
    }

    func testAnswersTheServerCannotReadAreNotSentAgain() async {
        for status in [400, 422] {
            let klarna = KlarnaImport(logosSince: { nil }) { _ in throw APIError(statusCode: status, detail: "") }
            await klarna.deliver(KlarnaAnswers())
            guard case let .failed(reason) = klarna.phase else { return XCTFail("\(status): \(klarna.phase)") }
            XCTAssertTrue(reason.hasPrefix("Klarna has changed"))
        }
    }

    func testClosingForgetsThePage() {
        let klarna = KlarnaImport(logosSince: { nil }) { _ in Self.result }
        klarna.start()
        XCTAssertEqual(klarna.webView?.configuration.websiteDataStore.isPersistent, false)
        klarna.close()
        XCTAssertNil(klarna.webView)
    }
}

/// The script in a made-up page that says it's Klarna's: nothing here goes over the network.
@MainActor
final class KlarnaScriptTests: XCTestCase, WKScriptMessageHandler {
    private var webView: WKWebView!
    private var messages: [Any] = []

    nonisolated func userContentController(_: WKUserContentController, didReceive message: WKScriptMessage) {
        MainActor.assumeIsolated { messages.append(message.body) }
    }

    private static let fakeNetwork = """
    window.asked = [];
    window.fetch = async (url, options) => {
      const headers = Object.fromEntries(new Headers(options?.headers));
      window.asked.push({ url: String(url), method: options?.method ?? "GET", headers });
      return new Response('{"made":"up"}', { status: 200 });
    };
    XMLHttpRequest.prototype.send = function () {};
    """

    private func open(_ base: String) async throws {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        for source in [Self.fakeNetwork, KlarnaScript.source] {
            configuration.userContentController.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .page))
        }
        configuration.userContentController.add(self, contentWorld: .page, name: KlarnaScript.signedIn)
        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.loadHTMLString("<p>Made up</p>", baseURL: URL(string: base))
        for _ in 0..<100 where webView.isLoading { try await Task.sleep(for: .milliseconds(20)) }
    }

    private func run(_ script: String) async throws -> Any? {
        let result = try await webView.callAsyncJavaScript(script, arguments: [:], in: nil, contentWorld: .page)
        try await Task.sleep(for: .milliseconds(50))
        return result
    }

    private static let signIn = """
    await fetch("/se/api/post_purchase_bff/x", { headers: { Authorization: "Bearer made-up", "x-klarna-market": "SE", "x-other": "1" } });
    """

    func testItTellsThatThePageSignedInButNeverTheToken() async throws {
        try await open("https://app.klarna.com/se/")
        _ = try await run(#"await fetch("/se/api/other/x", { headers: { Authorization: "Bearer made-up" } }); await fetch("/se/api/post_purchase_bff/x");"#)
        XCTAssertEqual(messages.count, 0)
        _ = try await run(Self.signIn + Self.signIn)
        XCTAssertEqual(messages.count, 1)
        XCTAssertTrue(messages.allSatisfy { $0 is NSNull })
    }

    func testItSeesRequestsMadeTheOldWay() async throws {
        try await open("https://app.klarna.com/se/")
        _ = try await run("""
        const request = new XMLHttpRequest();
        request.open("GET", "/se/api/post_purchase_bff/x");
        request.setRequestHeader("Authorization", "Bearer made-up");
        """)
        XCTAssertEqual(messages.count, 1)
    }

    func testItReadsTheFourListsAndNothingElse() async throws {
        try await open("https://app.klarna.com/se/")
        _ = try await run(Self.signIn + "window.asked.length = 0;")
        let answer = try await run("""
        for (const what of ["purchases", "newestPurchases", "active", "completed"]) await window.besselRead(what, 0);
        return window.asked.map((a) => `${a.method} ${a.url} ${a.headers.authorization} ${a.headers["x-klarna-market"]} ${a.headers["x-other"]}`);
        """)
        let feature = "/se/api/post_purchase_bff/post-purchase/feature/"
        XCTAssertEqual(answer as? [String], [
            "POST \(feature)graphql", "POST \(feature)transactions-list/v2", "GET \(feature)manage-payments/v1/active", "POST \(feature)manage-payments/v1/completed",
        ].map { "\($0) Bearer made-up SE undefined" })
        do {
            _ = try await run(#"return await window.besselRead("pay")"#)
            XCTFail("It must not do anything but read")
        } catch {}
    }

    func testItDoesNothingOnOtherPages() async throws {
        try await open("https://login.klarna.com/")
        let there = try await run("return typeof window.besselRead")
        XCTAssertEqual(there as? String, "undefined")
    }
}
