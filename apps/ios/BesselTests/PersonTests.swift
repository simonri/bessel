import XCTest
@testable import Bessel

let personID = "7C9E6679-7425-40DE-944B-E07FC1F90AE7"

private func eventJSON(_ title: String, on: String, to: String? = nil, precision: String = "day", approximate: Bool = false, sensitivity: String = "normal", people: [String] = [], reviewOn: String? = nil, outcome: String? = nil) -> String {
    func quoted(_ value: String?) -> String { value.map { "\"\($0)\"" } ?? "null" }
    return """
    {"id":"\(UUID().uuidString)","kind":"event","about":null,"category":"birth","precision":"\(precision)","approximate":\(approximate),
     "happened_on":"\(on)","ended_on":\(quoted(to)),"title":"\(title)","detail":null,"importance":3,"sensitivity":"\(sensitivity)",
     "people":[\(people.map { quoted($0) }.joined(separator: ","))],"review_on":\(quoted(reviewOn)),"outcome":\(quoted(outcome))}
    """
}

private func factJSON(_ attribute: String, status: String = "confirmed", mentioned: Bool = false) -> String {
    """
    {"id":"\(UUID().uuidString)","area":"people","attribute":"\(attribute)","statement":"About \(attribute)","kind":"stated","status":"\(status)",
     "importance":3,"sensitivity":"normal","confirmed_on":null,"mentioned":\(mentioned)}
    """
}

func dossierJSON() -> String {
    """
    {"known":true,"person":{"id":"\(personID)","name":"Anna","aliases":["Annie"],"relation":"Friend","contact_id":null,"birthday":"--05-03","lives_in":"Lund",
     "socials":[{"platform":"Instagram","handle":"anna.b","url":null,"note":"private"}]},"others":[],
     "facts":[\(factJSON("coffee")),\(factJSON("allergy", status: "hypothesis")),\(factJSON("Annie's cafe", mentioned: true))],
     "life":[\(eventJSON("Born in Lund", on: "1992-05-03"))],"timeline":[],"contact":null,"other_contacts":[],"moments":[]}
    """
}

final class PersonTests: XCTestCase {
    private func event(_ on: String, to: String? = nil, precision: String = "day", approximate: Bool = false, sensitivity: String = "normal", people: [String] = [], reviewOn: String? = nil, outcome: String? = nil) throws -> LifeEvent {
        let json = eventJSON("Lunch", on: on, to: to, precision: precision, approximate: approximate, sensitivity: sensitivity, people: people, reviewOn: reviewOn, outcome: outcome)
        return try JSONDecoder.api.decode(LifeEvent.self, from: Data(json.utf8))
    }

    func testDatesSayNoMoreThanIsKnown() throws {
        XCTAssertEqual(try event("2026-12-19").when, "19 Dec 2026")
        XCTAssertEqual(try event("2026-12-19", to: "2026-12-19").when, "19 Dec 2026")
        XCTAssertEqual(try event("2026-12-30", to: "2027-01-02").when, "30 Dec 2026 - 2 Jan 2027")
        XCTAssertEqual(try event("2022-06-01", to: "2024-02-29", precision: "month").when, "Jun 2022 - Feb 2024")
        XCTAssertEqual(try event("2009-01-01", precision: "year", approximate: true).when, "Around 2009")
        XCTAssertEqual(try event("2022-01-01", to: "2022-12-31", precision: "year").when, "2022")
        XCTAssertEqual(try event("2022-01-01", precision: "decade").when, "2022", "a precision this build doesn't know")
    }

    func testOnlyLaterDaysAreComingUp() throws {
        let today = try XCTUnwrap(DateParsing.dateOnly.date(from: "2026-12-22")).addingTimeInterval(20 * 3600)

        XCTAssertTrue(try event("2026-12-23").isComing(today: today))
        XCTAssertFalse(try event("2026-12-22").isComing(today: today))
    }

    func testAnEventSaysWhoWasThereHowSensitiveItIsAndHowItTurnedOut() throws {
        XCTAssertNil(try event("2026-12-19").footnote)
        XCTAssertEqual(try event("2026-12-19", sensitivity: "health", people: ["Elsa", "Johan"]).footnote, "Elsa, Johan - Health")
        XCTAssertEqual(try event("2026-12-19", reviewOn: "2027-03-01").lookingBack, "Look back 1 Mar 2027")
        XCTAssertEqual(try event("2026-12-19", reviewOn: "2027-03-01", outcome: "Well").lookingBack, "How it turned out: Well")
    }

    func testWhatIsKnownIsTheirCardThenTheFactsWithGuessesMarked() throws {
        let dossier = try JSONDecoder.api.decode(PersonDossier.self, from: Data(dossierJSON().utf8))

        let lines = PersonText.lines(dossier, contactHasBirthday: false)

        XCTAssertEqual(lines.map(\.label), ["In your life", "Also called", "Birthday", "Lives in", "Instagram", "coffee", "allergy"])
        XCTAssertTrue(lines[2].text.hasPrefix("3 May, "), lines[2].text)
        XCTAssertEqual(lines[4].text, "@anna.b - private")
        XCTAssertEqual(lines.filter(\.isGuess).map(\.label), ["allergy"])
        XCTAssertEqual(dossier.mentions.map(\.attribute), ["Annie's cafe"], "it may be about someone else, so it's kept apart")
        XCTAssertFalse(PersonText.lines(dossier, contactHasBirthday: true).map(\.label).contains("Birthday"), "Google's is already on the page")
    }

    func testABirthdayIsReadWithOrWithoutTheYear() {
        XCTAssertEqual(PersonText.birthday("1998-05-03"), ContactBirthday(month: 5, day: 3, year: 1998))
        XCTAssertEqual(PersonText.birthday("--05-03"), ContactBirthday(month: 5, day: 3, year: nil))
        XCTAssertNil(PersonText.birthday("3 maj"))
    }

    func testAccountsLinkToSitesWeKnowAndOnlyToTheWeb() {
        func link(_ platform: String, _ handle: String?, url: String? = nil) -> String? {
            PersonText.socialURL(API.SocialOutput(platform: platform, handle: handle, url: url, note: nil))?.absoluteString
        }

        XCTAssertEqual(link("Instagram", "anna.b"), "https://www.instagram.com/anna.b")
        XCTAssertEqual(link("X", "../evil"), "https://x.com/..%2Fevil")
        XCTAssertNil(link("Forum", "anna"))
        XCTAssertNil(link("Instagram", nil))
        XCTAssertEqual(link("Blog", nil, url: "https://example.com/anna"), "https://example.com/anna")
        XCTAssertNil(link("Blog", nil, url: "tel:112"))
    }
}
