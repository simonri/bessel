import Foundation

/// What Klarna's page answered, as it came. The server makes sense of it, so that the
/// phone, the desktop app and the web never read the same purchase differently.
struct KlarnaAnswers: Equatable {
    /// The same each time these are sent, so that an import whose answer got lost isn't run twice.
    let id = UUID().uuidString
    var purchases: [Data] = []
    var active = Data()
    var completed = Data()
    /// The newer list of the same purchases: the one with the shops' logos.
    var newestPurchases: [Data] = []

    struct Unreadable: Error {}

    /// Asks Klarna's page for one of its lists, from `next` on.
    typealias Ask = (_ what: String, _ next: Any) async throws -> Data

    /// Throws when anything but the logos can't be read: half of the purchases is worse than none.
    /// `logosSince` is the day the server lacks logos from, or nil when it has them all.
    static func read(logosSince: () async -> Date?, ask: Ask) async throws -> KlarnaAnswers {
        var found = KlarnaAnswers()
        var token: Int? = 0
        while let page = token {
            guard found.purchases.count < maxPages else { throw Unreadable() }
            let answer = try await ask("purchases", page)
            token = try nextPurchases(after: answer)
            found.purchases.append(answer)
        }
        found.active = try await ask("active", "")
        found.completed = try await ask("completed", "")
        guard object(found.active) != nil, object(found.completed) != nil else { throw Unreadable() }
        if let since = await logosSince() {
            found.newestPurchases = (try? await newestPurchases(since: DateParsing.dateOnly.string(from: since), ask: ask)) ?? []
        }
        return found
    }

    /// The most the server takes of either list.
    private static let maxPages = 50

    private static func newestPurchases(since: String, ask: Ask) async throws -> [Data] {
        var pages: [Data] = []
        var cursor: String? = ""
        while let next = cursor, pages.count < maxPages {
            let page = try await ask("newestPurchases", next)
            cursor = try nextNewestPurchases(after: page, since: since)
            pages.append(page)
        }
        return pages
    }

    /// Where a page of purchases says the next one starts, or nil after the last.
    static func nextPurchases(after page: Data) throws -> Int? {
        guard let answer = object(page), answer["errors"] == nil,
              let list = (answer["data"] as? [String: Any])?["transactionsList"] as? [String: Any], list["items"] is [Any]
        else { throw Unreadable() }
        guard let token = list["paginationToken"], !(token is NSNull) else { return nil }
        guard let next = token as? Int else { throw Unreadable() }
        return next
    }

    /// Newest first, so a page ending before `since` (YYYY-MM-DD) is the last one needed.
    static func nextNewestPurchases(after page: Data, since: String) throws -> String? {
        guard let answer = object(page), let items = answer["items"] as? [[String: Any]] else { throw Unreadable() }
        guard let last = items.last, let cursor = answer["cursor"] as? String, !cursor.isEmpty else { return nil }
        let day = (last["groupHeader"] as? [String: Any])?["headerKey"] as? String
        if let day, DateParsing.dateOnly.date(from: day) != nil, day < since { return nil }
        return cursor
    }

    /// Klarna's own JSON put in place untouched: decoding it on the way could change a number.
    func body(bankAccountID: UUID) -> Data {
        func list(_ pages: [Data]) -> Data { Data("[".utf8) + Data(pages.joined(separator: Data(",".utf8))) + Data("]".utf8) }
        return Data(#"{"bank_account_id":"\#(bankAccountID.uuidString.lowercased())","purchases":"#.utf8) + list(purchases)
            + Data(#","active":"#.utf8) + active
            + Data(#","completed":"#.utf8) + completed
            + Data(#","newest_purchases":"#.utf8) + list(newestPurchases) + Data("}".utf8)
    }

    private static func object(_ data: Data) -> [String: Any]? {
        try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    }
}
