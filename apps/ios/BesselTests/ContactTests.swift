import XCTest
@testable import Bessel

private let contactID = "3F2504E0-4F89-11D3-9A0C-0305E82C3301"

private func contactJSON(
    id: String = contactID,
    name: String = "Anna Berg",
    organization: String? = nil,
    jobTitle: String? = nil,
    phones: [String] = [],
    emails: [String] = [],
    tags: [String] = []
) -> String {
    func quoted(_ value: String?) -> String { value.map { "\"\($0)\"" } ?? "null" }
    func methods(_ values: [String]) -> String { "[" + values.map { #"{"label":"mobile","value":"\#($0)","display":"shown \#($0)"}"# }.joined(separator: ",") + "]" }
    return """
    {"created_at":"2026-10-01T08:00:00Z","modified_at":null,"id":"\(id)","source_id":"\(contactID)",
     "display_name":"\(name)","given_name":null,"family_name":null,"nickname":null,"organization":\(quoted(organization)),
     "job_title":\(quoted(jobTitle)),"birthday":null,"photo_url":null,"notes":null,"external_url":null,
     "phones":\(methods(phones)),"emails":\(methods(emails)),"addresses":[],"urls":[],"dates":[],
     "tags":[\(tags.map { "\"\($0)\"" }.joined(separator: ","))],"last_seen":null}
    """
}

private func contact(
    _ name: String = "Anna Berg",
    organization: String? = nil,
    jobTitle: String? = nil,
    phones: [String] = [],
    emails: [String] = [],
    tags: [String] = []
) throws -> ContactItem {
    let json = contactJSON(id: UUID().uuidString, name: name, organization: organization, jobTitle: jobTitle, phones: phones, emails: emails, tags: tags)
    return try JSONDecoder.api.decode(ContactItem.self, from: Data(json.utf8))
}

private func day(_ string: String) -> Date {
    DateParsing.dateOnly.date(from: string)!
}

private let british = Locale(identifier: "en_GB")

final class ContactListTests: XCTestCase {
    func testInitialsTakeTheFirstAndLastNames() {
        XCTAssertEqual(ContactText.initials("Anna Berg"), "AB")
        XCTAssertEqual(ContactText.initials("anna maria berg"), "AB")
        XCTAssertEqual(ContactText.initials("Anna"), "A")
        XCTAssertEqual(ContactText.initials("+46 70"), "#")
        XCTAssertEqual(ContactText.initials(" "), "#")
    }

    func testSectionsAreSortedTheSwedishWayWithEachLetterOnce() throws {
        let names = ["Oscar", "örjan", "Olle", "Émile", "Erik", "42 Pizza", "Zara", "Åsa", "anna"]

        let sections = ContactSection.group(try names.map { try contact($0) })

        XCTAssertEqual(sections.map(\.letter), ["A", "E", "O", "Z", "Å", "Ö", "#"])
        XCTAssertEqual(sections.map { $0.contacts.map(\.displayName) }, [["anna"], ["Émile", "Erik"], ["Olle", "Oscar"], ["Zara"], ["Åsa"], ["örjan"], ["42 Pizza"]])
    }

    func testTheRowShowsTheCompanyOrElseTheFirstNumber() throws {
        XCTAssertEqual(try contact(organization: "Acme", phones: ["070"]).subtitle, "Acme")
        XCTAssertEqual(try contact(organization: "", phones: ["+4670123"]).subtitle, "shown +4670123")
        XCTAssertNil(try contact().subtitle)
    }

    func testTheRoleReadsTitleAtCompany() throws {
        XCTAssertEqual(try contact(organization: "Acme", jobTitle: "Designer").role, "Designer at Acme")
        XCTAssertEqual(try contact(jobTitle: "Designer").role, "Designer")
        XCTAssertEqual(try contact(organization: "Acme").role, "Acme")
        XCTAssertNil(try contact(organization: "", jobTitle: "").role)
    }

    func testSearchFindsNamesCompaniesEmailsTagsAndNumbersHoweverTheyAreWritten() throws {
        let anna = try contact("Anna Berg", organization: "Acme", phones: ["+46 (0)70-123 45 67"], emails: ["anna@example.com"], tags: ["Climbing"])

        for query in ["", "berg", "ACME", "example.com", "climb", "070 123", "0701234567", "4670"] {
            XCTAssertTrue(anna.matches(query), query)
        }
        for query in ["bob", "07", "0709", "running"] {
            XCTAssertFalse(anna.matches(query), query)
        }
    }
}

final class ContactLinkTests: XCTestCase {
    func testPhoneLinksKeepOnlyWhatIsDialled() {
        XCTAssertEqual(ContactText.callURL("+46 (0)70 123")?.absoluteString, "tel:+4670123")
        XCTAssertEqual(ContactText.callURL("+46 (0)70-123.45 67")?.absoluteString, "tel:+46701234567")
        XCTAssertEqual(ContactText.callURL("(08) 123 45")?.absoluteString, "tel:0812345")
        XCTAssertEqual(ContactText.messageURL("070-123 45")?.absoluteString, "sms:07012345")
        XCTAssertNil(ContactText.callURL("ext"))
    }

    func testEmailMapsAndWebLinks() {
        XCTAssertEqual(ContactText.emailURL(" anna@example.com ")?.absoluteString, "mailto:anna@example.com")
        XCTAssertEqual(ContactText.mapsURL("Storgatan 1\n111 22 Stockholm")?.absoluteString, "maps://?q=Storgatan%201,%20111%2022%20Stockholm")
        XCTAssertEqual(ContactText.linkURL("example.com")?.absoluteString, "https://example.com")
        XCTAssertEqual(ContactText.linkURL("http://a.se")?.absoluteString, "http://a.se")
    }

    func testGoogleLabelsAreCapitalised() {
        XCTAssertEqual(ContactText.methodLabel("mobile"), "Mobile")
        XCTAssertNil(ContactText.methodLabel(" "))
        XCTAssertNil(ContactText.methodLabel(nil))
    }
}

final class ContactWordingTests: XCTestCase {
    private let today = day("2026-10-26")

    func testDatesOnTheListSayWhenTheyFall() {
        XCTAssertEqual(ContactText.dayLabel(today, today: today, locale: british), "Today")
        XCTAssertEqual(ContactText.dayLabel(day("2026-10-27"), today: today, locale: british), "Tomorrow")
        XCTAssertEqual(ContactText.dayLabel(day("2026-10-30"), today: today, locale: british), "Friday")
        XCTAssertNotEqual(ContactText.dayLabel(day("2026-11-02"), today: today, locale: british), "Monday", "a week off reads as a date")
        let later = ContactText.dayLabel(day("2026-11-07"), today: today, locale: british)
        XCTAssertTrue(later.hasPrefix("Sat") && later.contains("7") && later.hasSuffix("Nov"), later)
    }

    func testComingUpSaysTheAgeForBirthdaysAndTheYearsForOtherDates() {
        let anna = API.ContactReference(id: UUID(), displayName: "Anna Berg", photoUrl: nil)
        func line(_ label: String, _ on: String, _ years: Int?) -> String {
            ContactText.comingUp(ContactDateReminder(contact: anna, label: label, on: day(on), years: years), today: today, locale: british)
        }

        XCTAssertEqual(line("Birthday", "2026-10-30", 37), "Birthday, turns 37 - Friday")
        XCTAssertEqual(line("Anniversary", "2026-10-30", 12), "Anniversary, 12 years - Friday")
        XCTAssertEqual(line("Anniversary", "2026-10-26", 1), "Anniversary, 1 year - Today")
        XCTAssertEqual(line("Birthday", "2026-10-27", 1), "Birthday, turns 1 - Tomorrow")
        XCTAssertEqual(line("Birthday", "2026-10-30", nil), "Birthday - Friday")
    }

    func testABirthdaySaysTheDateHowSoonAndTheAgeTurned() {
        XCTAssertEqual(ContactText.birthday(ContactBirthday(month: 11, day: 7, year: 1990), today: today, locale: british), "7 November 1990, in 12 days, turns 36")
        XCTAssertEqual(ContactText.birthday(ContactBirthday(month: 10, day: 26, year: 1990), today: today, locale: british), "26 October 1990, today, turns 36")
        XCTAssertEqual(ContactText.birthday(ContactBirthday(month: 10, day: 27, year: nil), today: today, locale: british), "27 October, tomorrow")
        XCTAssertEqual(ContactText.birthday(ContactBirthday(month: 10, day: 25, year: 1990), today: today, locale: british), "25 October 1990, in 364 days, turns 37")
    }

    func testAnotherDateSaysHowManyYearsItWillHaveBeen() {
        XCTAssertEqual(ContactText.date(ContactDate(label: "Anniversary", month: 11, day: 25, year: 2014), today: today, locale: british), "25 November 2014, in 30 days, 12 years")
        XCTAssertEqual(ContactText.date(ContactDate(label: "Anniversary", month: 10, day: 27, year: 2025), today: today, locale: british), "27 October 2025, tomorrow, 1 year")
        XCTAssertEqual(ContactText.date(ContactDate(label: "Name day", month: 10, day: 26, year: nil), today: today, locale: british), "26 October, today")
    }

    func testALeapDayFallsOnThe28thInOtherYears() throws {
        XCTAssertEqual(DateParsing.dateOnly.string(from: try XCTUnwrap(ContactText.next(month: 2, day: 29, today: today))), "2027-02-28")
        XCTAssertEqual(DateParsing.dateOnly.string(from: try XCTUnwrap(ContactText.next(month: 2, day: 29, today: day("2027-03-01")))), "2028-02-29")
    }

    func testATagIsAddedOnceWhateverItsCase() {
        XCTAssertEqual(ContactTags.adding(" Climbing ", to: ["Work"]), ["Work", "Climbing"])
        XCTAssertNil(ContactTags.adding("work", to: ["Work"]))
        XCTAssertNil(ContactTags.adding("  ", to: []))
        XCTAssertEqual(ContactTags.adding(String(repeating: "a", count: 60), to: [])?.first?.count, 50)
        XCTAssertNil(ContactTags.adding("new", to: (1...20).map(String.init)))
    }

    func testRemindersSurviveTheCache() throws {
        let json = """
        {"dates":[{"contact":{"id":"\(contactID)","display_name":"Anna","photo_url":null},"label":"Birthday","on":"2026-11-07","years":36}]}
        """
        let reminders = try JSONDecoder.api.decode(ContactReminders.self, from: Data(json.utf8))
        let cache = ResponseCache(account: "alice", root: temporaryURL("cache"))

        cache.save(reminders, as: "reminders")
        let cached = try XCTUnwrap(cache.load(ContactReminders.self, key: "reminders"))

        XCTAssertEqual(cached, reminders)
        XCTAssertEqual(DateParsing.dateOnly.string(from: try XCTUnwrap(cached.dates.first).on), "2026-11-07")
    }
}

/// The JSON a request sent. URLSession hands a protocol the body as a stream.
private func sentJSON(_ request: URLRequest) -> [String: Any]? {
    var data = request.httpBody
    if data == nil, let stream = request.httpBodyStream {
        stream.open()
        defer { stream.close() }
        var buffer = [UInt8](repeating: 0, count: 4096)
        var read = Data()
        while stream.hasBytesAvailable {
            let count = stream.read(&buffer, maxLength: buffer.count)
            guard count > 0 else { break }
            read.append(buffer, count: count)
        }
        data = read
    }
    return data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
}

/// The changes a store sent: "PUT /v1/contacts/…/tags" and the JSON with it.
private final class SentChanges: @unchecked Sendable {
    var calls: [(route: String, body: [String: Any]?)] = []
    /// Paths that answer 500, like "/v1/contacts/reminders".
    var failing: Set<String> = []
    /// What the list reads from now on, when not the listing it started with.
    var listing: String?

    var dossierStatus = 200
    var dossier = "{}"

    var routes: [String] { calls.map(\.route) }

    func body(_ route: String) -> NSDictionary? {
        calls.last { $0.route == route }?.body as NSDictionary?
    }
}

@MainActor
final class ContactsStoreTests: XCTestCase {
    override func setUp() {
        super.setUp()
        MockURLProtocol.reset()
    }

    private let contactPath = "/v1/contacts/\(contactID)"
    private let sent = SentChanges()

    /// A store that's read the list once. `change` answers anything but a GET;
    /// nil falls back to an empty success.
    private func loadedStore(
        listing: String = contactJSON(tags: ["Work"]),
        reminders: String = #"{"dates":[]}"#,
        people: String = #"{"people":[]}"#,
        cache: ResponseCache = ResponseCache(account: "alice", root: temporaryURL("cache")),
        change: @escaping (URLRequest) -> (Int, String)? = { _ in nil }
    ) async -> ContactsStore {
        MockURLProtocol.responder = { [sent] request in
            let path = request.url?.path ?? ""
            let method = request.httpMethod ?? "GET"
            if method != "GET" {
                sent.calls.append(("\(method) \(path)", sentJSON(request)))
                let (status, body) = change(request) ?? (204, "")
                return (status, [:], Data(body.utf8))
            }
            if sent.failing.contains(path) { return (500, [:], Data(#"{"detail":"Down."}"#.utf8)) }
            if path.hasSuffix("/reminders") { return (200, [:], Data(reminders.utf8)) }
            if path == "/v1/memory/people" { return (200, [:], Data(people.utf8)) }
            if path.hasPrefix("/v1/memory/people/") { return (sent.dossierStatus, [:], Data(sent.dossier.utf8)) }
            if path.hasSuffix("/sources") { return (200, [:], Data("[]".utf8)) }
            if path == "/v1/contacts" {
                return (200, [:], Data(#"{"items":[\#(sent.listing ?? listing)],"pagination":{"total_count":1,"max_page":1}}"#.utf8))
            }
            return (200, [:], Data(listing.utf8))
        }
        let store = ContactsStore(client: makeTestClient(), cache: cache)
        await store.load()
        return store
    }

    func testLoadingReadsEveryContactAndTheNextTwoWeeks() async throws {
        let store = await loadedStore()

        XCTAssertEqual(store.contacts.map(\.displayName), ["Anna Berg"])
        XCTAssertEqual(store.sections.map(\.letter), ["A"])
        XCTAssertNotNil(store.reminders)
        let reminders = try XCTUnwrap(MockURLProtocol.requests.first { $0.url?.path == "/v1/contacts/reminders" })
        XCTAssertEqual(reminders.url?.query, "days=14")
    }

    func testAnAddressBookThatDidntLoadIsNotAnEmptyOne() async {
        let cache = ResponseCache(account: "alice", root: temporaryURL("cache"))
        sent.failing = ["/v1/contacts"]
        let failed = await loadedStore(cache: cache)
        XCTAssertTrue(failed.hasLoaded)
        XCTAssertFalse(failed.hasContent)

        sent.failing = []
        let loaded = await loadedStore(cache: cache)
        XCTAssertTrue(loaded.hasContent)
        sent.failing = ["/v1/contacts"]
        let offline = await loadedStore(cache: cache)
        XCTAssertTrue(offline.hasContent, "What was saved still counts")
    }

    func testFollowUpsAnOlderBuildKeptAreCleared() {
        let cache = ResponseCache(account: "alice", root: temporaryURL("cache"))
        cache.save(["Lunch with Anna"], as: "contacts.follow-ups.v1")

        _ = ContactsStore(client: makeTestClient(), cache: cache)

        XCTAssertNil(cache.load([String].self, key: "contacts.follow-ups.v1"))
    }

    func testRemindersThatDontLoadKeepTheCachedOnes() async throws {
        let cache = ResponseCache(account: "alice", root: temporaryURL("cache"))
        let birthday = #"{"dates":[{"contact":{"id":"\#(contactID)","display_name":"Anna","photo_url":null},"label":"Birthday","on":"2026-11-07","years":36}]}"#
        _ = await loadedStore(reminders: birthday, cache: cache)
        sent.failing = ["/v1/contacts/reminders"]
        sent.listing = contactJSON(name: "Anna Lind")

        let store = await loadedStore(cache: cache)

        XCTAssertEqual(store.contacts.map(\.displayName), ["Anna Lind"])
        XCTAssertEqual(store.reminders?.dates.map(\.label), ["Birthday"])
        XCTAssertNil(store.loadError)
    }

    func testContactsThatDontLoadStillSayWhy() async throws {
        let store = await loadedStore()
        sent.failing = ["/v1/contacts"]

        await store.load()

        XCTAssertEqual(store.contacts.map(\.displayName), ["Anna Berg"])
        XCTAssertNotNil(store.loadError)
    }

    func testContactsAreKeptInTheListsOrder() async {
        let listing = [contactJSON(id: UUID().uuidString, name: "Örjan"), contactJSON(id: UUID().uuidString, name: "anna")].joined(separator: ",")

        let store = await loadedStore(listing: listing)

        XCTAssertEqual(store.contacts.map(\.displayName), ["anna", "Örjan"])
        XCTAssertEqual(store.sections.map(\.letter), ["A", "Ö"])
    }

    // MARK: - People

    private static let people = #"{"people":[{"id":"\#(personID)","name":"Anna","aliases":[],"relation":"Friend","contact_id":"\#(contactID)"},{"id":"\#(UUID().uuidString)","name":"Maja","aliases":[],"relation":null,"contact_id":null}]}"#

    func testPeopleAreFoundByTheirContactAndKeptForNextTime() async throws {
        let cache = ResponseCache(account: "alice", root: temporaryURL("cache"))
        let contact = try XCTUnwrap(UUID(uuidString: contactID))
        let store = await loadedStore(people: Self.people, cache: cache)
        XCTAssertEqual(store.people.mapValues(\.name), [contact: "Anna"])
        sent.failing = ["/v1/memory/people"]

        let next = await loadedStore(cache: cache)

        XCTAssertEqual(next.people[contact]?.relation, "Friend")
        XCTAssertNil(next.loadError)
    }

    func testADossierThatDoesntLoadSaysWhyAndKeepsWhatWasShown() async throws {
        let store = await loadedStore(people: Self.people)
        let id = try XCTUnwrap(UUID(uuidString: personID))
        (sent.dossierStatus, sent.dossier) = (422, #"{"detail":"Down."}"#)
        await store.loadDossier(id)
        XCTAssertNil(store.dossiers[id])
        XCTAssertEqual(store.dossierErrors[id], "Down.")

        (sent.dossierStatus, sent.dossier) = (200, dossierJSON())
        await store.loadDossier(id)
        XCTAssertNil(store.dossierErrors[id])

        (sent.dossierStatus, sent.dossier) = (422, #"{"detail":"Down."}"#)
        await store.loadDossier(id)
        XCTAssertEqual(store.dossiers[id]?.life.map(\.title), ["Born in Lund"])
    }

    func testSomeoneRemovedElsewhereLosesTheirPart() async throws {
        let store = await loadedStore(people: Self.people)
        let id = try XCTUnwrap(UUID(uuidString: personID))
        sent.dossier = dossierJSON()
        await store.loadDossier(id)
        (sent.dossierStatus, sent.dossier) = (404, #"{"detail":"Person not found."}"#)

        await store.loadDossier(id)

        XCTAssertNil(store.dossiers[id])
        XCTAssertTrue(store.people.isEmpty)
        XCTAssertNil(store.dossierErrors[id])
    }

    // MARK: - Tags

    func testATagChangePutsTheTagsAndShowsWhatTheServerSaved() async throws {
        let store = await loadedStore { _ in (200, contactJSON(tags: ["Work", "Climbing"])) }

        await store.setTags(try XCTUnwrap(store.contacts.first), ["Work", "climbing"])

        XCTAssertEqual(sent.routes, ["PUT \(contactPath)/tags"])
        XCTAssertEqual(sent.body("PUT \(contactPath)/tags"), ["tags": ["Work", "climbing"]])
        XCTAssertEqual(store.contacts.first?.tags, ["Work", "Climbing"])
        XCTAssertNil(store.errorMessage)
    }

    func testATagChangeTheServerTurnsDownIsPutBack() async throws {
        let store = await loadedStore { _ in (422, #"{"detail":"Too many tags."}"#) }

        await store.setTags(try XCTUnwrap(store.contacts.first), ["Work", "Climbing"])

        XCTAssertEqual(store.contacts.first?.tags, ["Work"])
        XCTAssertEqual(store.sections.first?.contacts.first?.tags, ["Work"])
        XCTAssertEqual(store.errorMessage, "Too many tags.")
    }

    func testPullToRefreshAsksForASyncAndThenReadsTheList() async throws {
        let store = await loadedStore { _ in (202, "null") }
        store.syncWait = .zero
        MockURLProtocol.requests = []

        await store.refresh()

        let methods = MockURLProtocol.requests.map { "\($0.httpMethod ?? "") \($0.url?.path ?? "")" }
        XCTAssertEqual(methods.first, "POST /v1/contacts/sync")
        XCTAssertTrue(methods.dropFirst().contains("GET /v1/contacts"), "\(methods)")
        XCTAssertNil(store.loadError)
    }
}
