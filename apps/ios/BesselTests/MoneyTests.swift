import XCTest
@testable import Bessel

private let accountID = "6F1C2B3A-4D5E-4F60-8172-93A4B5C6D7E8"
private let transactionID = "1A2B3C4D-5E6F-4A7B-8C9D-0E1F2A3B4C5D"
private let categoryID = "C0FFEE00-1234-4567-89AB-CDEF01234567"

private func transactionJSON(id: String = transactionID, categoryID: String? = nil) -> String {
    let category = categoryID.map { "\"\($0)\"" } ?? "null"
    return """
    {"created_at":"2026-10-01T08:00:00Z","modified_at":null,"id":"\(id)","amount":8950,"currency":"SEK",
     "transaction_date":"2026-10-14","direction":"debit","description":"KORTKOP CAFE EXEMPEL","name":null,"note":null,
     "category_id":\(category),"document_count":0,"dedup_hash":"abc","bank_account_id":"\(accountID)",
     "is_business":false,"company_account":false,"transfer_id":null,"investment_kind":null,"same_description_count":0,
     "tags":[],"reviewed":true}
    """
}

private func total(_ owner: String, _ currency: String, cash: Int, investments: Int = 0, debt: Int = 0) -> String {
    #"{"owner":"\#(owner)","currency":"\#(currency)","cash":\#(cash),"investments":\#(investments),"debt":\#(debt),"net":\#(cash + investments - debt)}"#
}

private func accountJSON(name: String, currency: String = "SEK", subtype: String = "checking", isBusiness: Bool = false, inNetWorth: Bool = true, balance: Int, holdings: Int? = nil, issue: String = "null") -> String {
    """
    {"created_at":"2026-01-01T08:00:00Z","modified_at":null,"id":"\(UUID().uuidString)","name":"\(name)","currency":"\(currency)",
     "base_balance":0,"subtype":"\(subtype)","is_business":\(isBusiness),"include_in_net_worth":\(inNetWorth),"current_balance":\(balance),
     "group":"cash","source":{"kind":"bank","label":"Exempelbanken","logo":null,"synced_at":null,"access_until":null,"import_bank":null,"issue":\(issue),"problem":null},
     "bank_balance":null,"balance_drift":null,"holdings_value":\(holdings.map(String.init) ?? "null"),"first_transaction":null,"last_transaction":null,
     "transaction_count":0,"history":[]}
    """
}

private func overview(accounts: [String] = [], totals: [String]) throws -> MoneyOverview {
    let json = #"{"accounts":[\#(accounts.joined(separator: ","))],"totals":[\#(totals.joined(separator: ","))]}"#
    return try JSONDecoder.api.decode(MoneyOverview.self, from: Data(json.utf8))
}

final class MoneyFormatTests: XCTestCase {
    func testWholeKronorWithSpacesBetweenThousands() {
        XCTAssertEqual(MoneyFormat.kr(123_456), "1 235 kr")
        XCTAssertEqual(MoneyFormat.kr(123_456_789), "1 234 568 kr")
        XCTAssertEqual(MoneyFormat.kr(99_900), "999 kr")
        XCTAssertEqual(MoneyFormat.kr(0), "0 kr")
    }

    func testOtherCurrenciesKeepTheirCode() {
        XCTAssertEqual(MoneyFormat.kr(1_200, currency: "EUR"), "12 EUR")
    }

    func testHalvesRoundAwayFromZeroSoARefundReadsAsThePurchase() {
        XCTAssertEqual(MoneyFormat.kr(150), "2 kr")
        XCTAssertEqual(MoneyFormat.kr(-150), "-2 kr")
        XCTAssertEqual(MoneyFormat.kr(149), "1 kr")
        XCTAssertEqual(MoneyFormat.kr(-149), "-1 kr")
    }

    func testSignOnlyOnWhatRoundsAboveZero() {
        XCTAssertEqual(MoneyFormat.kr(5_000, sign: true), "+50 kr")
        XCTAssertEqual(MoneyFormat.kr(-5_000, sign: true), "-50 kr")
        XCTAssertEqual(MoneyFormat.kr(40, sign: true), "0 kr")
    }

    func testExactKeepsOreOnlyWhenThereAreAny() {
        XCTAssertEqual(MoneyFormat.kr(8_950, exact: true), "89,50 kr")
        XCTAssertEqual(MoneyFormat.kr(-8_905, exact: true), "-89,05 kr")
        XCTAssertEqual(MoneyFormat.kr(8_950, sign: true, exact: true), "+89,50 kr")
        XCTAssertEqual(MoneyFormat.kr(123_456_700, exact: true), "1 234 567 kr")
    }

    func testCompactTurnsMillionsIntoMn() {
        XCTAssertEqual(MoneyFormat.kr(297_000_000, compact: true), "2,97 mn kr")
        XCTAssertEqual(MoneyFormat.kr(300_000_000, compact: true), "3 mn kr")
        XCTAssertEqual(MoneyFormat.kr(-250_000_000, compact: true), "-2,5 mn kr")
        XCTAssertEqual(MoneyFormat.kr(99_999_900, compact: true), "999 999 kr")
    }

    func testQuantitiesAreMillionths() {
        XCTAssertEqual(MoneyFormat.quantity(12_500_000), "12,5")
        XCTAssertEqual(MoneyFormat.quantity(1_000_000), "1")
        XCTAssertEqual(MoneyFormat.quantity(1_234_000_000), "1 234")
        XCTAssertEqual(MoneyFormat.quantity(1), "0,000001")
    }

    func testPercentAgainstWhatWentIn() {
        XCTAssertEqual(MoneyFormat.percent(52, of: 1_000), "+5,2%")
        XCTAssertEqual(MoneyFormat.percent(-52, of: 1_000), "-5,2%")
        XCTAssertEqual(MoneyFormat.percent(0, of: 1_000), "0,0%")
        XCTAssertNil(MoneyFormat.percent(52, of: 0))
    }

    func testVersusUsual() {
        XCTAssertEqual(MoneyText.versusUsual(112, usual: 100), "12% more than usual")
        XCTAssertEqual(MoneyText.versusUsual(90, usual: 100), "10% less than usual")
        XCTAssertEqual(MoneyText.versusUsual(100, usual: 100), "Same as usual")
        XCTAssertNil(MoneyText.versusUsual(100, usual: 0))
    }
}

final class MonthKeyTests: XCTestCase {
    func testSteppingCrossesYears() {
        XCTAssertEqual(MonthKey(year: 2026, month: 12).adding(1), MonthKey(year: 2027, month: 1))
        XCTAssertEqual(MonthKey(year: 2026, month: 1).adding(-1), MonthKey(year: 2025, month: 12))
        XCTAssertEqual(MonthKey(year: 2026, month: 3).adding(-14), MonthKey(year: 2025, month: 1))
    }

    func testFirstAndLastDayForTheDateFilters() {
        XCTAssertEqual(MonthKey(year: 2026, month: 10).firstDay, "2026-10-01")
        XCTAssertEqual(MonthKey(year: 2026, month: 10).lastDay, "2026-10-31")
        XCTAssertEqual(MonthKey(year: 2026, month: 4).lastDay, "2026-04-30")
        XCTAssertEqual(MonthKey(year: 2026, month: 2).lastDay, "2026-02-28")
        XCTAssertEqual(MonthKey(year: 2028, month: 2).lastDay, "2028-02-29")
        XCTAssertEqual(MonthKey(year: 2100, month: 2).lastDay, "2100-02-28")
        XCTAssertEqual(MonthKey(year: 2000, month: 2).lastDay, "2000-02-29")
    }

    func testOrder() {
        XCTAssertLessThan(MonthKey(year: 2025, month: 12), MonthKey(year: 2026, month: 1))
        XCTAssertLessThan(MonthKey(year: 2026, month: 1), MonthKey(year: 2026, month: 2))
    }
}

final class MoneyAccountTests: XCTestCase {
    func testNetWorthStaysPerCurrencyAndAddsTheCompanyToYours() throws {
        let response = try overview(totals: [
            total("personal", "SEK", cash: 10_000, investments: 5_000, debt: 2_000),
            total("company", "SEK", cash: 40_000),
            total("personal", "EUR", cash: 300),
        ])

        let worth = NetWorth.perCurrency(response.totals)

        XCTAssertEqual(worth.map(\.currency), ["SEK", "EUR"])
        XCTAssertEqual(worth[0].net, 53_000)
        XCTAssertEqual(worth[0].owed, 2_000)
        XCTAssertEqual(worth[0].company?.cash, 40_000)
        XCTAssertEqual(worth[1].net, 300)
        XCTAssertNil(worth[1].company)
    }

    func testGroupTotalsCountHoldingsAndSkipWhatsOutOfNetWorth() throws {
        let response = try overview(accounts: [
            accountJSON(name: "Lönekonto", balance: 1_000),
            accountJSON(name: "ISK", subtype: "isk", balance: 200, holdings: 5_000),
            accountJSON(name: "Someone else's", inNetWorth: false, balance: 99_000),
            accountJSON(name: "Euro", currency: "EUR", balance: 700),
        ], totals: [])

        let totals = response.accounts.totalsByCurrency()

        XCTAssertEqual(totals.map(\.currency), ["SEK", "EUR"])
        XCTAssertEqual(totals.map(\.total), [6_200, 700])
    }

    func testKindsPutTheCompanyFirstThenWhatAnAccountIsFor() throws {
        let response = try overview(accounts: [
            accountJSON(name: "Company ISK", subtype: "isk", isBusiness: true, balance: 0),
            accountJSON(name: "ISK", subtype: "isk", balance: 0),
            accountJSON(name: "Card", subtype: "credit_card", balance: 0),
            accountJSON(name: "Buffer", subtype: "savings", balance: 0),
            accountJSON(name: "Everyday", balance: 0),
        ], totals: [])

        XCTAssertEqual(response.accounts.map(\.kind), [.company, .investments, .credit, .savings, .everyday])
    }

    func testAnAccountFilledFromAFileHasItsBanksLogo() throws {
        var account = try XCTUnwrap(overview(accounts: [accountJSON(name: "Buffer", balance: 0)], totals: []).accounts.first)
        XCTAssertEqual(account.sourceName, "Exempelbanken")

        account.source.kind = "manual"
        XCTAssertEqual(account.sourceName, "Buffer")
        account.source.importBank = "skandiabanken"
        XCTAssertEqual(account.sourceName, "Skandia")
    }

    func testKnownBrandsHaveAnIconInTheApp() {
        for (name, brand) in ["Avanza": "avanza", "Klarna pay later": "klarna", "Marginalen Bank": "marginalen", "MONTROSE": "montrose", "Skandia": "skandia"] {
            XCTAssertEqual(BankLogo.brand(of: name), brand)
            XCTAssertNotNil(UIImage(named: "Brands/\(brand)"), brand)
        }
        XCTAssertNil(BankLogo.brand(of: "Exempelbanken"))
        XCTAssertNil(BankLogo.brand(of: ""))
    }

    func testProblemsSayWhatsWrongInWords() throws {
        let response = try overview(accounts: [
            accountJSON(name: "Stale", balance: 0, issue: #"{"kind":"stale","day":null,"source_balance":null,"detail":null}"#),
            accountJSON(name: "Signed out", balance: 0, issue: #"{"kind":"sign_in","day":null,"source_balance":null,"detail":null}"#),
            accountJSON(name: "Fine", balance: 0),
        ], totals: [])

        XCTAssertEqual(response.accounts.map(\.problemTitle), ["Not updated in a while", "Exempelbanken needs you to sign in again", nil])
    }
}

@MainActor
final class TransactionsStoreTests: XCTestCase {
    override func setUp() {
        super.setUp()
        MockURLProtocol.reset()
    }

    private func makeStore() -> TransactionsStore {
        let client = makeTestClient(retryPolicy: RetryPolicy(maxAttempts: 1, baseDelay: 0, maxRetryAfter: 0))
        return TransactionsStore(services: AppServices(
            client: client,
            account: "alice",
            outbox: DeleteOutbox(client: client, account: "alice", fileURL: temporaryURL("deletes.json")),
            cache: ResponseCache(account: "alice", root: temporaryURL("cache"))
        ))
    }

    private func query(_ request: URLRequest) -> [String: [String]] {
        let items = URLComponents(url: request.url!, resolvingAgainstBaseURL: false)?.queryItems ?? []
        return Dictionary(grouping: items, by: \.name).mapValues { $0.compactMap(\.value) }
    }

    func testAMonthAskedForByItsFirstAndLastDay() async throws {
        MockURLProtocol.respond(with: [(200, [:], #"{"items":[\#(transactionJSON())],"pagination":{"total_count":1,"max_page":1}}"#)])
        let store = makeStore()
        let filter = TransactionFilter(month: MonthKey(year: 2024, month: 2), accountID: UUID(uuidString: accountID))

        await store.load(filter)

        let sent = query(try XCTUnwrap(MockURLProtocol.requests.last))
        XCTAssertEqual(sent["date_from"], ["2024-02-01"])
        XCTAssertEqual(sent["date_to"], ["2024-02-29"])
        XCTAssertEqual(sent["bank_account_id"], [accountID])
        XCTAssertNil(sent["search"])
        XCTAssertEqual(store.transactions.map(\.id.uuidString), [transactionID])
        XCTAssertTrue(store.hasLoaded(filter))
    }

    func testASearchLooksAcrossEveryMonth() async throws {
        MockURLProtocol.respond(with: [(200, [:], #"{"items":[],"pagination":{"total_count":0,"max_page":1}}"#)])
        let store = makeStore()

        await store.load(TransactionFilter(month: MonthKey(year: 2026, month: 10), search: "  cafe "))

        let sent = query(try XCTUnwrap(MockURLProtocol.requests.last))
        XCTAssertEqual(sent["search"], ["cafe"])
        XCTAssertNil(sent["date_from"])
        XCTAssertNil(sent["date_to"])
        XCTAssertNil(sent["bank_account_id"])
    }

    func testRetryAsksAgainForTheFilterThatFailed() async throws {
        MockURLProtocol.respond(with: [
            (503, [:], #"{"detail":"Down."}"#),
            (200, [:], #"{"items":[\#(transactionJSON())],"pagination":{"total_count":1,"max_page":1}}"#),
        ])
        let store = makeStore()
        let filter = TransactionFilter(month: MonthKey(year: 2025, month: 12), accountID: UUID(uuidString: accountID))

        await store.load(filter)

        XCTAssertEqual(store.failedFilter, filter)
        XCTAssertFalse(store.hasLoaded(filter))
        XCTAssertNotNil(store.loadError)

        await store.retry()

        XCTAssertEqual(MockURLProtocol.requests.count, 2)
        let first = query(MockURLProtocol.requests[0])
        let second = query(MockURLProtocol.requests[1])
        XCTAssertEqual(second["date_from"], ["2025-12-01"])
        XCTAssertEqual(second["date_to"], ["2025-12-31"])
        XCTAssertEqual(second["bank_account_id"], [accountID])
        XCTAssertEqual(first, second)
        XCTAssertTrue(store.hasLoaded(filter))
        XCTAssertNil(store.failedFilter)
    }

    func testFilingSendsOnlyTheCategory() async throws {
        let store = makeStore()
        MockURLProtocol.respond(with: [(200, [:], #"{"items":[\#(transactionJSON())],"pagination":{"total_count":1,"max_page":1}}"#)])
        await store.load(TransactionFilter(month: MonthKey(year: 2026, month: 10)))
        MockURLProtocol.respond(with: [(200, [:], transactionJSON(categoryID: categoryID))])
        let transaction = try XCTUnwrap(store.transactions.first)

        let saved = await store.setCategory(transaction, to: UUID(uuidString: categoryID))

        XCTAssertEqual(saved, 0)
        let request = try XCTUnwrap(MockURLProtocol.requests.last)
        XCTAssertEqual(request.httpMethod, "PATCH")
        XCTAssertEqual(request.url?.path, "/v1/transactions/\(transactionID)")
        let body = try XCTUnwrap(sentJSON(request))
        XCTAssertEqual(Set(body.keys), ["category_id"])
        XCTAssertEqual(body["category_id"] as? String, categoryID)
        XCTAssertEqual(store.transactions.first?.categoryId?.uuidString, categoryID)
    }

    func testClearingACategorySendsAnExplicitNull() async throws {
        let store = makeStore()
        MockURLProtocol.respond(with: [(200, [:], #"{"items":[\#(transactionJSON(categoryID: categoryID))],"pagination":{"total_count":1,"max_page":1}}"#)])
        await store.load(TransactionFilter(month: MonthKey(year: 2026, month: 10)))
        MockURLProtocol.respond(with: [(200, [:], transactionJSON())])
        let transaction = try XCTUnwrap(store.transactions.first)

        _ = await store.setCategory(transaction, to: nil)

        let body = try XCTUnwrap(sentJSON(try XCTUnwrap(MockURLProtocol.requests.last)))
        XCTAssertTrue(body["category_id"] is NSNull)
        XCTAssertNil(store.transactions.first?.categoryId)
    }

    func testAFailedFilingPutsTheCategoryBack() async throws {
        let store = makeStore()
        MockURLProtocol.respond(with: [(200, [:], #"{"items":[\#(transactionJSON())],"pagination":{"total_count":1,"max_page":1}}"#)])
        await store.load(TransactionFilter(month: MonthKey(year: 2026, month: 10)))
        MockURLProtocol.respond(with: [(422, [:], #"{"detail":"No such category."}"#)])
        let transaction = try XCTUnwrap(store.transactions.first)

        let saved = await store.setCategory(transaction, to: UUID(uuidString: categoryID))

        XCTAssertNil(saved)
        XCTAssertNil(store.transactions.first?.categoryId)
        XCTAssertEqual(store.errorMessage, "No such category.")
    }

    private func transaction(_ description: String = "KORTKOP CAFE EXEMPEL", _ change: (inout MoneyTransaction) -> Void = { _ in }) throws -> MoneyTransaction {
        var transaction = try JSONDecoder.api.decode(MoneyTransaction.self, from: Data(transactionJSON(id: UUID().uuidString).utf8))
        transaction.description = description
        change(&transaction)
        return transaction
    }

    func testFilingAlikeSendsTheBanksTextAndFilesThoseInTheList() async throws {
        let store = makeStore()
        let other = UUID().uuidString
        MockURLProtocol.respond(with: [(200, [:], #"{"items":[\#(transactionJSON()),\#(transactionJSON(id: other))],"pagination":{"total_count":2,"max_page":1}}"#)])
        await store.load(TransactionFilter(month: MonthKey(year: 2026, month: 10)))
        MockURLProtocol.respond(with: [(200, [:], #"{"updated":2}"#)])
        let category = try XCTUnwrap(UUID(uuidString: categoryID))

        let filed = await store.fileAll(like: try XCTUnwrap(store.transactions.first), under: category)

        XCTAssertTrue(filed)
        let request = try XCTUnwrap(MockURLProtocol.requests.last)
        XCTAssertEqual(request.url?.path, "/v1/transactions/categorize-by-description")
        XCTAssertEqual(try XCTUnwrap(sentJSON(request))["description"] as? String, "KORTKOP CAFE EXEMPEL")
        XCTAssertEqual(store.transactions.map(\.categoryId), [category, category])
    }

    func testADaysTotalLeavesOutMovesAndWhatsKeptOutOfReports() throws {
        let excluded = UUID()
        let day = TransactionDay(day: .now, transactions: [
            try transaction { $0.amount = 10_000 },
            try transaction { $0.amount = 4_000; $0.direction = .credit },
            try transaction { $0.amount = 500_000; $0.transferId = UUID() },
            try transaction { $0.amount = 70_000; $0.categoryId = excluded },
        ])

        XCTAssertEqual(day.totals(leavingOut: [excluded]).map(\.total), [-6_000])
    }

    func testADayWithOneAmountHasNoTotalAndCurrenciesArentAdded() throws {
        XCTAssertTrue(TransactionDay(day: .now, transactions: [try transaction()]).totals().isEmpty)

        let mixed = TransactionDay(day: .now, transactions: [try transaction(), try transaction { $0.currency = "EUR" }])
        XCTAssertEqual(mixed.totals().map(\.currency), ["EUR", "SEK"])
    }

    func testAShopsHistoryCountsOnlyThatShop() throws {
        let bought = try transaction("Example Market") { $0.amount = 10_000 }
        let found = [
            bought,
            try transaction("EXAMPLE MARKET") { $0.amount = 5_000 },
            try transaction("Example Market Online") { $0.amount = 900 },
            try transaction("Example Market") { $0.direction = .credit },
        ]

        let history = try XCTUnwrap(ShopHistory(of: bought, in: found))
        XCTAssertEqual(history.count, 2)
        XCTAssertEqual(history.total, 15_000)
        XCTAssertNil(ShopHistory(of: bought, in: [bought]), "The page already says what this one cost")
    }

    func testDaysKeepTheListsNewestFirstOrder() throws {
        let decoder = JSONDecoder.api
        let later = try decoder.decode(MoneyTransaction.self, from: Data(transactionJSON(id: UUID().uuidString).utf8))
        var earlier = try decoder.decode(MoneyTransaction.self, from: Data(transactionJSON(id: UUID().uuidString).utf8))
        earlier.transactionDate = try XCTUnwrap(DateParsing.dateOnly.date(from: "2026-10-12"))
        let sameDay = try decoder.decode(MoneyTransaction.self, from: Data(transactionJSON(id: UUID().uuidString).utf8))

        let days = TransactionDay.group([later, sameDay, earlier])

        XCTAssertEqual(days.map { $0.transactions.map(\.id) }, [[later.id, sameDay.id], [earlier.id]])
    }
}

final class CategoryIconTests: XCTestCase {
    func testReadFromTheNameInBothLanguages() {
        XCTAssertEqual(CategoryIcon.symbol(for: "Groceries"), "basket.fill")
        XCTAssertEqual(CategoryIcon.symbol(for: "Mat"), "fork.knife")
        XCTAssertEqual(CategoryIcon.symbol(for: "Kläder & skor"), "tshirt.fill")
        XCTAssertEqual(CategoryIcon.symbol(for: "Bilförsäkring"), "umbrella.fill")
        XCTAssertEqual(CategoryIcon.symbol(for: "El"), "bolt.fill")
    }

    func testTheFirstThatFitsIsTheRightOne() {
        let expected = [
            "Mat & dagligvaror": "basket.fill", "Restaurang & café": "fork.knife", "Hälsa & skönhet": "heart.fill",
            "Boende & räkningar": "house.fill", "Transport": "tram.fill", "Training": "dumbbell.fill", "Upplevelser": "ticket.fill",
            "Prenumerationer": "repeat", "Utlägg för företaget": "briefcase.fill", "Mellan egna konton": "arrow.left.arrow.right",
            "Kort- och fakturabetalningar": "creditcard.fill",
        ]
        for (name, symbol) in expected { XCTAssertEqual(CategoryIcon.symbol(for: name), symbol, name) }
    }

    func testAShopsNameCanSayWhatItIs() {
        XCTAssertEqual(CategoryIcon.symbol(for: "PAY*EXAMPLE PHARMACY"), "pills.fill")
        XCTAssertEqual(CategoryIcon.symbol(for: "EXAMPLE MINIMART"), "basket.fill")
        XCTAssertEqual(CategoryIcon.symbol(for: "Incoming transaction"), "arrow.down.left")
        XCTAssertNil(CategoryIcon.symbol(for: "EXAMPLE 1234"))
    }

    func testAShortWordInsideAnotherDoesntCount() {
        XCTAssertNil(CategoryIcon.symbol(for: "Elefanter"))
        XCTAssertNil(CategoryIcon.symbol(for: "Matematik"))
    }

    func testEveryIconExists() {
        for icon in CategoryIcon.known {
            XCTAssertNotNil(UIImage(systemName: icon.symbol), icon.symbol)
        }
    }

    func testAGroupIsAHeadingAndNotAChoice() throws {
        func category(_ name: String, in parent: UUID? = nil) throws -> MoneyCategory {
            let parent = parent.map { "\"\($0)\"" } ?? "null"
            return try JSONDecoder.api.decode(MoneyCategory.self, from: Data("""
            {"created_at":"2026-01-01T08:00:00Z","modified_at":null,"id":"\(UUID())","name":"\(name)","slug":"x","color":"#6B7280","excluded":false,"income":false,"parent_id":\(parent)}
            """.utf8))
        }
        let food = try category("Food")
        let sections = CategoryGroup.pickable([food, try category("Groceries", in: food.id), try category("Gifts")])

        XCTAssertEqual(sections.map(\.title), [nil, "Food"])
        XCTAssertEqual(sections.map { $0.categories.map(\.name) }, [["Gifts"], ["Groceries"]])
    }
}
