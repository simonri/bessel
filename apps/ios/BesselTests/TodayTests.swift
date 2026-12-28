import SwiftUI
import XCTest
@testable import Bessel

/// Noon, so what's due and on the calendar is the same whatever the clock says.
private let now = Clock.wakingDay(.now)

private func task(
    _ title: String, status: String = "todo", due days: Int? = nil, priority: Int = 0, position: Double = 1000, recurring: Bool = false, id: UUID = UUID()
) -> TaskItem {
    let due = days.map { "\"\(DateParsing.dateOnly.string(from: Calendar.current.date(byAdding: .day, value: $0, to: now)!))\"" } ?? "null"
    let json = #"{"id":"\#(id)","title":"\#(title)","status":"\#(status)","priority":\#(priority),"position":\#(position),"due_date":\#(due),"is_recurring":\#(recurring),"created_at":"2026-10-27T08:00:00Z","attachments":[]}"#
    return try! JSONDecoder.api.decode(TaskItem.self, from: Data(json.utf8))
}

private func focus(_ title: String, taskID: UUID? = nil, done: Bool = false) -> DayFocus {
    DayFocus(id: UUID(), day: now, title: title, why: "It has waited long enough", taskId: taskID, done: done, state: done ? .done : .open)
}

final class TodayPlanTests: XCTestCase {
    func testWhatIsStartedComesFirstThenTheMostPressingOneDue() {
        let plan = TodayPlan(
            tasks: [
                task("Someday"), task("Next week", due: 5), task("Due today", due: 0), task("Urgent today", due: 0, priority: 4),
                task("From earlier", due: -2), task("In review", status: "in_review"), task("Doing", status: "in_progress"),
            ],
            chosen: nil, skipped: [], now: now
        )

        XCTAssertEqual(plan.focus?.title, "Doing")
        XCTAssertEqual(plan.rest.map(\.title), ["Urgent today", "From earlier", "Due today", "In review"])
    }

    func testARoutineWaitsForItsDay() {
        let plan = TodayPlan(
            tasks: [task("Water plants", due: 1, recurring: true), task("Vitamins", due: 0, recurring: true)],
            chosen: nil, skipped: [], now: now
        )

        XCTAssertEqual(plan.focus?.title, "Vitamins")
        XCTAssertTrue(plan.rest.isEmpty)
        XCTAssertTrue(plan.skippable.isEmpty, "Nothing else to offer")
    }

    func testWhatClaudeChoseGoesFirstAndIsNotListedTwice() {
        let call = task("Call mum")
        let plan = TodayPlan(tasks: [task("Due", due: 0), call], chosen: focus("Ring your mum", taskID: call.id), skipped: [], now: now)

        XCTAssertEqual(plan.focus?.title, "Ring your mum")
        XCTAssertEqual(plan.focus?.task?.id, call.id)
        XCTAssertEqual(plan.rest.map(\.title), ["Due"])
    }

    func testAReopenedTaskIsNotDoneWhateverTheFocusLastSaid() {
        let call = task("Call mum")
        XCTAssertNotNil(TodayPlan(tasks: [], chosen: focus("Call mum", taskID: call.id, done: true), skipped: [], now: now).finished)
        let reopened = TodayPlan(tasks: [call], chosen: focus("Call mum", taskID: call.id, done: true), skipped: [], now: now)
        XCTAssertNil(reopened.finished)
        XCTAssertEqual(reopened.focus?.title, "Call mum")
    }

    func testSkippingGoesOnceRoundAndStartsOver() {
        let tasks = [task("A", due: 0, position: 1), task("B", due: 0, position: 2)]
        let first = TodayPlan(tasks: tasks, chosen: nil, skipped: [], now: now)
        let once = TodayPlan.skipping(first.skippable, after: [], tasks: tasks, now: now)
        let second = TodayPlan(tasks: tasks, chosen: nil, skipped: once, now: now)
        let twice = TodayPlan.skipping(second.skippable, after: once, tasks: tasks, now: now)

        XCTAssertEqual(first.focus?.title, "A")
        XCTAssertEqual(second.focus?.title, "B")
        XCTAssertEqual(second.rest.map(\.title), ["A"])
        XCTAssertTrue(twice.isEmpty)
    }

    private func at(_ hour: Int) -> Date { Calendar.current.date(byAdding: .hour, value: hour - 12, to: now)! }

    func testTheEveningBeginsAtEightAndTheNightAtMidnight() {
        XCTAssertEqual([5, 19, 20, 23, 24, 28, 29].map { DayPart(at($0)) }, [.day, .day, .evening, .evening, .night, .night, .day])
    }

    func testTheEveningHandsOutNothingNew() {
        let tasks = [task("Doing", status: "in_progress"), task("Due", due: 0)]
        for hour in [20, 25] {
            let plan = TodayPlan(tasks: tasks, chosen: nil, skipped: [], now: at(hour))
            XCTAssertNil(plan.focus)
            XCTAssertEqual(plan.rest.map(\.title), ["Doing", "Due"], "Still counted")
        }
        let chosen = TodayPlan(tasks: tasks, chosen: focus("Ring your mum"), skipped: [], now: at(20))
        XCTAssertEqual(chosen.focus?.title, "Ring your mum")
        XCTAssertTrue(chosen.skippable.isEmpty)
    }

    func testWhatIsAlreadyOnThePageIsNotListedAgain() {
        let bill = task("Pay the bill", due: 0, priority: 1)
        let plan = TodayPlan(tasks: [bill, task("Due", due: 0)], chosen: focus("Rest"), skipped: [], elsewhere: [bill.id], now: now)
        XCTAssertEqual(plan.rest.map(\.title), ["Due"])
    }
}

@MainActor
final class TodayStoreTests: XCTestCase {
    private var answers: [String: (Int, String)] = [:]
    private var cacheRoot: URL!
    private let toasts = ToastCenter()

    private let workID = UUID()
    private let questionID = UUID()
    private let moodID = UUID()
    private let lookupID = UUID()
    private let calendarID = UUID()
    private let holidaysID = UUID()

    override func setUp() async throws {
        MockURLProtocol.reset()
        cacheRoot = temporaryURL("cache")
        answers = [
            "GET /v1/focus": (200, #"{"focus":null}"#),
            "GET /v1/briefing": (200, #"{"briefing":null}"#),
            "GET /v1/prepared": (200, #"{"ready":[{"id":"\#(workID)","title":"Dentist times","why":"You asked","next_step":"Book the dentist","result":"Two times","unsure":null,"private":false,"task_id":null,"created_at":"2026-12-22T08:00:00Z"}],"being_redone":0}"#),
            "GET /v1/questions": (200, #"{"questions":[{"id":"\#(questionID)","kind":"question","text":"Tea or coffee?","why":null,"options":["Tea","Coffee"],"multiple":false,"asked_at":"2026-12-22T08:00:00Z"}]}"#),
            "GET /v1/lookups": (200, #"{"open":[\#(lookupJSON())],"closed":2}"#),
            "GET /v1/moods": (200, #"{"moods":[]}"#),
            "GET /v1/calendars/accounts": (200, #"{"accounts":[]}"#),
            "GET /v1/calendars/events": (200, #"{"events":[]}"#),
        ]
        MockURLProtocol.responder = { [unowned self] request in
            let key = "\(request.httpMethod!) \(request.url!.path)"
            guard let (status, body) = answers[key] else { return (404, [:], Data(#"{"detail":"No answer for \#(key)"}"#.utf8)) }
            return (status, [:], Data(body.utf8))
        }
    }

    /// Another launch. The cache writes in the background, so what's on its way lands first.
    private func relaunch(after services: AppServices) -> TodayStore {
        _ = services.cache.load(Int.self, key: "anything")
        return TodayStore(services: makeServices())
    }

    private func makeServices() -> AppServices {
        let client = makeTestClient(retryPolicy: RetryPolicy(maxAttempts: 1, baseDelay: 0, maxRetryAfter: 0))
        return AppServices(
            client: client,
            account: "alice",
            outbox: DeleteOutbox(client: client, account: "alice", fileURL: temporaryURL("deletes.json")),
            cache: ResponseCache(account: "alice", root: cacheRoot)
        )
    }

    private func loaded() async -> TodayStore {
        let store = TodayStore(services: makeServices())
        await store.load(now: now)
        return store
    }

    private func sent(_ method: String) -> [String] {
        MockURLProtocol.requests.filter { $0.httpMethod == method }.map { $0.url!.path }
    }

    private func lookupJSON(state: String = "answered", new: Bool = true, question: String = "When does it end?") -> String {
        #"{"id":"\#(lookupID)","question":"\#(question)","state":"\#(state)","new":\#(new),"turn":1,"tries":0,"entries":[{"kind":"asked","text":"\#(question)","at":"2026-12-21T20:00:00Z"},{"kind":"found","text":"On 14 March","at":"2026-12-22T05:00:00Z"}],"created_at":"2026-12-21T20:00:00Z","closed_at":null}"#
    }

    /// What was last sent there. A true reads as "1".
    private func body(of path: String) -> [String: String] {
        let request = MockURLProtocol.requests.last { $0.url?.path == path && $0.httpMethod != "GET" }
        return request.flatMap(sentJSON)?.mapValues { "\($0)" } ?? [:]
    }

    private func focusJSON(_ id: UUID, title: String, taskID: UUID? = nil, done: Bool = false, state: String? = nil, asks: String? = nil) -> String {
        #"{"id":"\#(id)","day":"\#(DateParsing.dateOnly.string(from: now))","title":"\#(title)","why":null,"task_id":\#(taskID.map { "\"\($0)\"" } ?? "null"),"done":\#(done),"state":"\#(state ?? (done ? "done" : "open"))","asks":\#(asks.map { "\"\($0)\"" } ?? "null")}"#
    }

    func testOnePartFailingLeavesTheOthersAndSaysSo() async {
        answers["GET /v1/focus"] = (500, "{}")
        let store = await loaded()

        XCTAssertEqual(store.prepared.map(\.title), ["Dentist times"])
        XCTAssertEqual(store.questions.map(\.text), ["Tea or coffee?"])
        XCTAssertNotNil(store.loadError)
    }

    func testTasksThatDidntLoadAreNotNoTasks() async {
        answers["GET /v1/tasks"] = (500, "{}")
        let tasks = TasksStore(services: makeServices())
        await tasks.load()
        XCTAssertTrue(tasks.hasLoaded)
        XCTAssertFalse(tasks.hasContent)

        answers["GET /v1/tasks"] = (200, #"{"items":[],"pagination":{"total_count":0,"max_page":1}}"#)
        answers["GET /v1/projects"] = (200, "[]")
        await tasks.load()
        XCTAssertTrue(tasks.hasContent)
    }

    func testYesterdaysCalendarSaysNothingAboutToday() async {
        let services = makeServices()
        let store = TodayStore(services: services)
        await store.load(now: now)
        let tomorrow = Calendar.current.date(byAdding: .day, value: 1, to: now)!
        XCTAssertTrue(store.knowsAgenda(now: now))
        XCTAssertFalse(store.agendaFailed)

        answers["GET /v1/calendars/events"] = (500, "{}")
        let relaunched = relaunch(after: services)
        XCTAssertTrue(relaunched.knowsAgenda(now: now))
        await relaunched.load(now: tomorrow)
        XCTAssertFalse(relaunched.knowsAgenda(now: tomorrow))
        XCTAssertTrue(relaunched.agendaFailed)
    }

    func testItOpensOnWhatItShowedLast() async {
        let services = makeServices()
        await TodayStore(services: services).load(now: now)
        MockURLProtocol.responder = { _ in throw URLError(.notConnectedToInternet) }

        let relaunched = relaunch(after: services)

        XCTAssertTrue(relaunched.hasLoaded)
        XCTAssertEqual(relaunched.prepared.map(\.id), [workID])
        XCTAssertEqual(relaunched.questions.map(\.id), [questionID])
    }

    func testAFocusThatIsNoTaskIsFinishedAndUndone() async throws {
        let id = UUID()
        answers["GET /v1/focus"] = (200, #"{"focus":\#(focusJSON(id, title: "Rest"))}"#)
        answers["PATCH /v1/focus/\(id)"] = (200, focusJSON(id, title: "Rest", done: true))
        let services = makeServices()
        let store = TodayStore(services: services)
        await store.load(now: now)

        await store.finish(try XCTUnwrap(store.plan(tasks: [], now: now).focus), tasks: TasksStore(services: services), toasts: toasts)

        XCTAssertNil(store.plan(tasks: [], now: now).focus)
        XCTAssertEqual(store.plan(tasks: [], now: now).finished?.title, "Rest")

        answers["PATCH /v1/focus/\(id)"] = (200, focusJSON(id, title: "Rest"))
        toasts.current?.action?()
        for _ in 0..<100 where store.plan(tasks: [], now: now).focus == nil { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(store.plan(tasks: [], now: now).focus?.title, "Rest")
    }

    func testFinishingAChosenTaskCompletesTheTask() async throws {
        let taskID = UUID(), focusID = UUID()
        answers["GET /v1/focus"] = (200, #"{"focus":\#(focusJSON(focusID, title: "Call mum", taskID: taskID))}"#)
        answers["POST /v1/tasks/\(taskID)/complete"] = (200, #"{"completed_task":{"id":"\#(taskID)","title":"Call mum","status":"done","priority":0,"position":1,"is_recurring":false,"created_at":"2026-10-27T08:00:00Z","attachments":[]},"next_task":null}"#)
        let services = makeServices()
        let store = TodayStore(services: services)
        let tasks = TasksStore(services: services)
        await store.load(now: now)

        await store.finish(try XCTUnwrap(store.plan(tasks: [task("Call mum", id: taskID)], now: now).focus), tasks: tasks, toasts: toasts)

        XCTAssertEqual(sent("POST"), ["/v1/tasks/\(taskID)/complete"])
        XCTAssertTrue(sent("PATCH").isEmpty)
        XCTAssertEqual(store.plan(tasks: tasks.open, now: now).finished?.title, "Call mum")
    }

    func testWhatIsPutOffStaysSoAfterARelaunchButNotTomorrow() async {
        let tasks = [task("A", due: 0, position: 1), task("B", due: 0, position: 2)]
        let services = makeServices()
        let store = TodayStore(services: services)
        store.skip(store.plan(tasks: tasks, now: now), tasks: tasks, now: now)

        let relaunched = relaunch(after: services)
        XCTAssertEqual(relaunched.plan(tasks: tasks, now: now).focus?.title, "B")
        let tomorrow = Calendar.current.date(byAdding: .day, value: 1, to: now)!
        XCTAssertEqual(relaunched.plan(tasks: tasks, now: tomorrow).focus?.title, "A")
    }

    private let billID = UUID()

    private func briefingJSON(day: Date = now, items: [String]) -> String {
        #"{"briefing":{"id":"\#(questionID)","day":"\#(DateParsing.dateOnly.string(from: day))","items":[\#(items.joined(separator: ","))],"closing":"The rest is looked after."}}"#
    }

    private func itemJSON(_ id: UUID, _ title: String, taskID: UUID? = nil, url: String? = nil) -> String {
        #"{"id":"\#(id)","title":"\#(title)","why":"A fee","task_id":\#(taskID.map { "\"\($0)\"" } ?? "null"),"url":\#(url.map { "\"\($0)\"" } ?? "null"),"moves_task":\#(taskID != nil)}"#
    }

    func testWhatCostsToMissIsSettledAndUndone() async throws {
        let bill = itemJSON(billID, "Pay the bill", taskID: UUID())
        answers["GET /v1/briefing"] = (200, briefingJSON(items: [bill, itemJSON(UUID(), "Answer Johan")]))
        let path = "/v1/briefing/\(questionID)/items/\(billID)"
        answers["PATCH \(path)"] = (500, "{}")
        let store = await loaded()
        let item = try XCTUnwrap(store.briefing(now: now)?.items.first)
        let tasks = TasksStore(services: makeServices())

        await store.settle(item, as: .later, tasks: tasks, toasts: toasts)
        XCTAssertEqual(store.briefing(now: now)?.items.count, 2, "It didn't go through")
        XCTAssertNotNil(store.errorMessage)

        answers["PATCH \(path)"] = (204, "")
        await store.settle(item, as: .later, tasks: tasks, toasts: toasts)
        XCTAssertEqual(store.briefing(now: now)?.items.map(\.title), ["Answer Johan"])
        XCTAssertEqual(toasts.current?.message, "\u{201C}Pay the bill\u{201D} moved to tomorrow")
        XCTAssertFalse(sent("GET").filter { $0 == "/v1/tasks" }.isEmpty, "The task moved, so the list is asked for again")

        try XCTUnwrap(toasts.current?.action)()
        for _ in 0..<100 where store.briefing(now: now)?.items.count != 2 { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(store.briefing(now: now)?.items.count, 2)
        XCTAssertEqual(sent("PATCH"), [path, path, path])
    }

    func testWhatCostsToMissIsGoneTomorrowAndWhenAllIsSettled() async {
        answers["GET /v1/briefing"] = (200, briefingJSON(items: [itemJSON(billID, "Pay the bill")]))
        let tomorrow = Calendar.current.date(byAdding: .day, value: 1, to: now)!
        let services = makeServices()
        let store = TodayStore(services: services)
        await store.load(now: now)
        let relaunched = relaunch(after: services)
        XCTAssertEqual(relaunched.briefing(now: now)?.items.map(\.id), [billID])
        XCTAssertNil(relaunched.briefing(now: tomorrow))

        answers["GET /v1/briefing"] = (200, briefingJSON(items: []))
        await store.load(now: now)
        XCTAssertNil(store.briefing(now: now))
    }

    func testALinkSaysWhereItGoesAndIsOnlyAWebPage() throws {
        func item(_ url: String?) throws -> BriefingItem {
            try JSONDecoder.api.decode(BriefingItem.self, from: Data(itemJSON(UUID(), "Pay", url: url).utf8))
        }
        XCTAssertEqual(try item("https://www.example.com/pay").link?.host, "example.com")
        XCTAssertNil(try item("http://www.example.com/pay").link)
        XCTAssertNil(try item("bessel://example.com/pay").link)
        XCTAssertNil(try item(nil).link)
    }

    func testApprovingMovesItToTheTasks() async {
        answers["POST /v1/prepared/\(workID)/approve"] = (200, #"{"task_id":"\#(UUID())","task_title":"Book the dentist","created":true}"#)
        let store = await loaded()

        let approved = await store.approve(store.prepared[0], toasts: toasts)

        XCTAssertTrue(approved)
        XCTAssertTrue(store.prepared.isEmpty)
        XCTAssertEqual(toasts.current?.message, "\u{201C}Book the dentist\u{201D} is in your tasks")
    }

    func testSendingBackCanBeUndone() async throws {
        answers["PATCH /v1/prepared/\(workID)"] = (204, "")
        let store = await loaded()

        _ = await store.sendBack(store.prepared[0], note: "Mornings only", toasts: toasts)
        XCTAssertTrue(store.prepared.isEmpty)
        XCTAssertEqual(store.beingRedone, 1)

        toasts.current?.action?()
        for _ in 0..<100 where store.prepared.isEmpty { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(store.prepared.map(\.id), [workID])
        XCTAssertEqual(store.beingRedone, 0)
    }

    func testOpeningAnAnswerKeepsItUntilItIsClosed() async {
        answers["PATCH /v1/lookups/\(lookupID)"] = (200, lookupJSON(new: false))
        let store = await loaded()
        XCTAssertEqual(store.lookups[0].status, "On 14 March")

        await store.see(store.lookups[0])

        XCTAssertEqual(body(of: "/v1/lookups/\(lookupID)"), ["seen": "1"])
        XCTAssertEqual(store.lookups.map(\.new), [false])

        await store.see(store.lookups[0])
        XCTAssertEqual(sent("PATCH").count, 1)
    }

    func testAnAnswerCanBeReadWhenItCouldNotBeMarkedAsSeen() async {
        answers["PATCH /v1/lookups/\(lookupID)"] = (500, "{}")
        let store = await loaded()

        await store.see(store.lookups[0])

        XCTAssertNil(store.errorMessage)
        XCTAssertEqual(store.lookups.map(\.new), [true])
    }

    func testClosingAnAnswerCanBeUndone() async throws {
        answers["PATCH /v1/lookups/\(lookupID)"] = (200, lookupJSON(state: "closed", new: false))
        let store = await loaded()

        let closed = await store.close(store.lookups[0], toasts: toasts)
        XCTAssertTrue(closed)
        XCTAssertEqual(body(of: "/v1/lookups/\(lookupID)"), ["closed": "1"])
        XCTAssertTrue(store.lookups.isEmpty)
        XCTAssertEqual(store.closedLookups, 3)

        answers["PATCH /v1/lookups/\(lookupID)"] = (200, lookupJSON(new: false))
        toasts.current?.action?()
        for _ in 0..<100 where store.lookups.isEmpty { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(body(of: "/v1/lookups/\(lookupID)"), ["closed": "0"])
        XCTAssertEqual(store.lookups.map(\.id), [lookupID])
        XCTAssertEqual(store.closedLookups, 2)
    }

    func testAnAnswerThatCouldNotBeClosedStays() async {
        answers["PATCH /v1/lookups/\(lookupID)"] = (500, "{}")
        let store = await loaded()

        let closed = await store.close(store.lookups[0], toasts: toasts)

        XCTAssertFalse(closed)
        XCTAssertEqual(store.lookups.count, 1)
        XCTAssertNil(toasts.current)
        XCTAssertNotNil(store.errorMessage)
    }

    func testAskingShowsWhatWasAlreadyAnswered() async {
        let store = await loaded()
        let asked = lookupJSON(state: "waiting", new: false, question: "Until when?").replacingOccurrences(of: "\(lookupID)", with: "\(UUID())")
        answers["POST /v1/lookups"] = (201, #"{"lookup":\#(asked),"earlier":\#(lookupJSON())}"#)

        let sent = await store.ask("Until when?")

        XCTAssertTrue(sent)
        XCTAssertEqual(body(of: "/v1/lookups"), ["text": "Until when?"])
        XCTAssertEqual(store.lookups.map(\.question), ["When does it end?", "Until when?"])
        XCTAssertEqual(store.lookups[1].status, "Claude takes it tonight")
        XCTAssertEqual(store.earlierLookup?.id, lookupID)
    }

    func testAskingMorePutsItBackToBeLookedUp() async {
        answers["POST /v1/lookups/\(lookupID)/follow-up"] = (200, lookupJSON(state: "waiting", new: false))
        let store = await loaded()

        _ = await store.followUp(store.lookups[0], text: "And the price?", toasts: toasts)

        XCTAssertEqual(body(of: "/v1/lookups/\(lookupID)/follow-up"), ["text": "And the price?"])
        XCTAssertEqual(store.lookups.map(\.state), [.waiting])
        XCTAssertEqual(toasts.current?.message, "Claude takes it tonight")
    }

    func testAnAnswerBecomesATask() async {
        answers["POST /v1/lookups/\(lookupID)/task"] = (200, #"{"task_id":"\#(UUID())","task_title":"Change the plan"}"#)
        let store = await loaded()

        _ = await store.makeTask(store.lookups[0], toasts: toasts)

        XCTAssertTrue(store.lookups.isEmpty)
        XCTAssertEqual(store.closedLookups, 3)
        XCTAssertEqual(toasts.current?.message, "\u{201C}Change the plan\u{201D} is in your tasks")
    }

    func testAnswersAreThereAtTheNextLaunch() async {
        let services = makeServices()
        let store = TodayStore(services: services)
        await store.load(now: now)

        let next = relaunch(after: services)

        XCTAssertEqual(next.lookups.map(\.id), [lookupID])
        XCTAssertEqual(next.closedLookups, 2)
    }

    func testEachOneSaysWhatCameOfIt() async throws {
        func lookup(_ state: String, new: Bool = true, _ entry: String) async throws -> Lookup {
            let json = #"{"id":"\#(UUID())","question":"Q","state":"\#(state)","new":\#(new),"turn":1,"tries":0,"entries":[{"kind":"asked","text":"Q","at":"2026-12-21T20:00:00Z"},{\#(entry),"text":"A","at":"2026-12-22T05:00:00Z"}],"created_at":"2026-12-21T20:00:00Z","closed_at":null}"#
            answers["GET /v1/lookups"] = (200, #"{"open":[\#(json)],"closed":0}"#)
            cacheRoot = temporaryURL("cache")
            let store = await loaded()
            return try XCTUnwrap(store.lookups.first)
        }
        let found = try await lookup("answered", #""kind":"found""#)
        XCTAssertEqual(found.badge, "New answer")
        XCTAssertEqual(found.latestAnswer?.heading, "Found")

        let done = #""kind":"found","done":true,"tasks":[{"task_id":"\#(UUID())","title":"Call the shop"}]"#
        let dealtWith = try await lookup("answered", done)
        XCTAssertEqual(dealtWith.badge, "Dealt with")
        XCTAssertEqual(dealtWith.latestAnswer?.heading, "Dealt with")
        XCTAssertEqual(dealtWith.latestAnswer?.tasks.map(\.title), ["Call the shop"])
        let read = try await lookup("answered", new: false, done)
        XCTAssertNil(read.badge)

        let stuck = try await lookup("stuck", new: false, #""kind":"missing""#)
        XCTAssertEqual(stuck.badge, "Needs you")
        XCTAssertEqual(stuck.latestAnswer?.heading, "Couldn't find it")
    }

    func testAnAnswerIsTickedOffInTheListAndTheTickComesBackWhenItFails() async throws {
        answers["PATCH /v1/lookups/\(lookupID)"] = (500, "{}")
        let store = await loaded()
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: ForEach(store.lookups) { LookupRow(lookup: $0, store: store) {} }.environment(toasts))
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        func press() async throws {
            try await Task.sleep(for: .milliseconds(200))
            func find(_ element: NSObject) -> NSObject? {
                if element.accessibilityLabel == "Done with \u{201C}When does it end?\u{201D}" { return element }
                let inside = (element.accessibilityElements as? [NSObject] ?? []) + ((element as? UIView)?.subviews ?? [])
                return inside.lazy.compactMap(find).first
            }
            XCTAssertTrue(try XCTUnwrap(find(window)).accessibilityActivate())
            try await Task.sleep(for: .milliseconds(800))
        }

        try await press()
        XCTAssertEqual(store.lookups.count, 1)
        XCTAssertNotNil(store.errorMessage)

        answers["PATCH /v1/lookups/\(lookupID)"] = (200, lookupJSON(state: "closed", new: false))
        try await press()
        XCTAssertTrue(store.lookups.isEmpty)
        XCTAssertEqual(body(of: "/v1/lookups/\(lookupID)"), ["closed": "1"])
        XCTAssertEqual(toasts.current?.message, "Moved to earlier")
        XCTAssertNotNil(toasts.current?.action)
    }

    func testOnlyWebPagesAreLinks() {
        XCTAssertEqual(API.LookupSource(label: "A", url: "https://www.example.com").link?.host(), "www.example.com")
        XCTAssertNil(API.LookupSource(label: "A", url: "bessel://tasks").link)
        XCTAssertNil(API.LookupSource(label: "A", url: nil).link)
    }

    func testAnAnswerThatDoesNotGoThroughKeepsTheQuestion() async {
        answers["POST /v1/questions/\(questionID)/answer"] = (500, "{}")
        let store = await loaded()
        await store.answer(store.questions[0], chosen: ["Tea"], note: nil, tasks: TasksStore(services: makeServices()), toasts: toasts)
        XCTAssertEqual(store.questions.count, 1)
        XCTAssertNotNil(store.errorMessage)

        answers["POST /v1/questions/\(questionID)/answer"] = (204, "")
        await store.answer(store.questions[0], chosen: ["Tea"], note: nil, tasks: TasksStore(services: makeServices()), toasts: toasts)
        XCTAssertTrue(store.questions.isEmpty)
    }

    func testAnAnswerThatMovesATaskSaysSoAndIsUndone() async throws {
        answers["GET /v1/questions"] = (200, #"{"questions":[{"id":"\#(questionID)","kind":"question","text":"Film it?","why":null,"options":["Later","No"],"multiple":false,"asked_at":"2026-12-22T08:00:00Z","steps":[{"option":"Later","task_id":"\#(UUID())","task_title":"Film the video","do":"move","day":"2027-01-08"}]}]}"#)
        answers["POST /v1/questions/\(questionID)/answer"] = (204, "")
        answers["POST /v1/questions/\(questionID)/reopen"] = (204, "")
        let store = await loaded()
        let question = store.questions[0]
        XCTAssertEqual(question.step(for: "Later")?.promise, "Moves \u{201C}Film the video\u{201D} to 8 Jan")
        XCTAssertNil(question.step(for: "No"))

        await store.answer(question, chosen: ["Later"], note: nil, tasks: TasksStore(services: makeServices()), toasts: toasts)

        XCTAssertEqual(toasts.current?.message, "\u{201C}Film the video\u{201D} moved to 8 Jan")
        XCTAssertTrue(store.questions.isEmpty)
        try XCTUnwrap(toasts.current?.action)()
        for _ in 0..<100 where store.questions.isEmpty { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(store.questions.map(\.id), [questionID])
    }

    func testAFeelingFadesAfterSixHours() async {
        answers["POST /v1/moods"] = (200, #"{"id":"\#(moodID)","mood":"tired","why":null,"at":"\#(ISO8601DateFormatter().string(from: now))"}"#)
        let store = await loaded()
        await store.mark(.tired)

        XCTAssertEqual(store.mood(now: now)?.mood, .tired)
        XCTAssertNil(store.mood(now: now.addingTimeInterval(7 * 3600)))
    }

    func testTheAgendaLeavesOutWhatIsOverDeclinedOrOnlyToRead() async throws {
        let noon = Calendar.current.date(bySettingHour: 12, minute: 0, second: 0, of: now)!
        func event(_ title: String, from start: Double, to end: Double, calendar: UUID, response: String = "accepted") -> String {
            let iso = ISO8601DateFormatter()
            return #"{"id":"\#(UUID())","calendar_id":"\#(calendar)","title":"\#(title)","all_day":false,"start_at":"\#(iso.string(from: noon.addingTimeInterval(start * 3600)))","end_at":"\#(iso.string(from: noon.addingTimeInterval(end * 3600)))","my_response":"\#(response)","attendees":[],"editable":true,"busy":true,"recurring":false}"#
        }
        func calendar(_ id: UUID, writable: Bool) -> String {
            #"{"id":"\#(id)","name":"Home","color":"33b679","hidden":false,"writable":\#(writable),"primary":true}"#
        }
        answers["GET /v1/calendars/accounts"] = (200, #"{"accounts":[{"id":"\#(UUID())","provider":"google","email":"a@example.com","can_write":true,"status":"active","calendars":[\#(calendar(calendarID, writable: true)),\#(calendar(holidaysID, writable: false))]}]}"#)
        answers["GET /v1/calendars/events"] = (200, "{\"events\":[" + [
            event("Later", from: 3, to: 4, calendar: calendarID), event("On now", from: -1, to: 1, calendar: calendarID),
            event("Over", from: -3, to: -2, calendar: calendarID), event("Declined", from: 2, to: 3, calendar: calendarID, response: "declined"),
            event("Holiday", from: 1, to: 5, calendar: holidaysID),
        ].joined(separator: ",") + "]}")
        let store = await loaded()

        XCTAssertNil(store.loadError)
        XCTAssertEqual(store.calendars.map(\.id), [calendarID])
        XCTAssertEqual(store.agenda(now: noon).map(\.title), ["On now", "Later"])
    }

    /// Up late on `now`'s day: twenty to two the next morning.
    private var night: Date { Calendar.current.date(byAdding: .minute, value: 13 * 60 + 40, to: now)! }

    func testLateAtNightItIsStillTheDayBefore() async throws {
        let id = UUID()
        answers["GET /v1/focus"] = (200, #"{"focus":\#(focusJSON(id, title: "Rest"))}"#)
        answers["GET /v1/briefing"] = (200, briefingJSON(items: [itemJSON(billID, "Pay the bill")]))
        let store = TodayStore(services: makeServices())
        await store.load(now: night)

        for path in ["/v1/focus", "/v1/briefing"] {
            let query = MockURLProtocol.requests.first { $0.url?.path == path }?.url?.query()
            XCTAssertEqual(query, "day=\(DateParsing.dateOnly.string(from: now))")
        }
        XCTAssertEqual(store.plan(tasks: [], now: night).focus?.title, "Rest")
        XCTAssertNotNil(store.briefing(now: night))
        XCTAssertTrue(store.knowsAgenda(now: night))
        let morning = Clock.dayStarts(now, plus: 1)
        XCTAssertNil(store.plan(tasks: [], now: morning).focus)
        XCTAssertNil(store.briefing(now: morning))
        XCTAssertFalse(store.knowsAgenda(now: morning))
    }

    func testTheCalendarTurnsOverAtFive() async throws {
        func timed(_ title: String, _ hours: Double, _ length: Double = 1) -> String {
            let iso = ISO8601DateFormatter()
            let start = now.addingTimeInterval(hours * 3600)
            return #"{"id":"\#(UUID())","calendar_id":"\#(calendarID)","title":"\#(title)","all_day":false,"start_at":"\#(iso.string(from: start))","end_at":"\#(iso.string(from: start.addingTimeInterval(length * 3600)))","attendees":[],"editable":true,"busy":true,"recurring":false}"#
        }
        func allDay(_ title: String, _ days: Int) -> String {
            func day(_ days: Int) -> String { DateParsing.dateOnly.string(from: Calendar.current.date(byAdding: .day, value: days, to: now)!) }
            return #"{"id":"\#(UUID())","calendar_id":"\#(calendarID)","title":"\#(title)","all_day":true,"start_date":"\#(day(days))","end_date":"\#(day(days + 1))","attendees":[],"editable":true,"busy":true,"recurring":false}"#
        }
        answers["GET /v1/calendars/accounts"] = (200, #"{"accounts":[{"id":"\#(UUID())","provider":"google","email":"a@example.com","can_write":true,"status":"active","calendars":[{"id":"\#(calendarID)","name":"Home","color":"33b679","hidden":false,"writable":true,"primary":true}]}]}"#)
        answers["GET /v1/calendars/events"] = (200, "{\"events\":[" + [
            allDay("Today's", 0), allDay("Tomorrow's", 1), timed("Party", 9, 8), timed("Night bus", 16), timed("Early flight", 17.5), timed("Brunch", 23), timed("Next night", 40),
            timed("The day after", 47),
        ].joined(separator: ",") + "]}")
        let store = await loaded()

        XCTAssertEqual(store.agenda(now: now).map(\.title), ["Today's", "Party", "Night bus"])
        XCTAssertEqual(store.agenda(now: night).map(\.title), ["Today's", "Party", "Night bus"])
        XCTAssertEqual(store.tomorrow(now: night).map(\.title), ["Tomorrow's", "Early flight", "Brunch", "Next night"])
        XCTAssertEqual(store.tomorrow(now: now).map(\.title), store.tomorrow(now: night).map(\.title))
    }

    func testNothingMoreNeedsYouOnlyWhenThatIsKnownAndTrue() async throws {
        let evening = now.addingTimeInterval(9 * 3600)
        let quiet = answers.merging([
            "GET /v1/prepared": (200, #"{"ready":[],"being_redone":0}"#), "GET /v1/questions": (200, #"{"questions":[]}"#),
            "GET /v1/lookups": (200, #"{"open":[],"closed":0}"#), "GET /v1/projects": (200, "[]"),
            "GET /v1/tasks": (200, #"{"items":[],"pagination":{"total_count":0,"max_page":1}}"#),
        ]) { $1 }
        func isClear(_ changes: [String: (Int, String)] = [:], at time: Date) async -> Bool {
            answers = quiet.merging(changes) { $1 }
            cacheRoot = temporaryURL("cache")
            let services = makeServices()
            let store = TodayStore(services: services), tasks = TasksStore(services: services)
            await store.load(now: now)
            await tasks.load()
            return store.isClear(store.plan(tasks: tasks.open, now: time), tasks: tasks, now: time)
        }
        let due = #"{"items":[{"id":"\#(UUID())","title":"Due","status":"todo","priority":0,"position":1,"due_date":"\#(DateParsing.dateOnly.string(from: now))","is_recurring":false,"created_at":"2026-10-27T08:00:00Z","attachments":[]}],"pagination":{"total_count":1,"max_page":1}}"#

        let clear = await isClear(at: evening)
        XCTAssertTrue(clear)
        let nextDay = await isClear(at: Clock.dayStarts(now, plus: 1))
        XCTAssertFalse(nextDay, "What was known yesterday")
        for (path, answer) in [
            ("GET /v1/tasks", (500, "{}")), ("GET /v1/briefing", (500, "{}")), ("GET /v1/tasks", (200, due)),
            ("GET /v1/focus", (200, #"{"focus":\#(focusJSON(UUID(), title: "Rest"))}"#)),
            ("GET /v1/briefing", (200, briefingJSON(items: [itemJSON(billID, "Pay the bill")]))),
            ("GET /v1/lookups", (200, #"{"open":[\#(lookupJSON())],"closed":0}"#)),
        ] {
            let stillClear = await isClear([path: answer], at: evening)
            XCTAssertFalse(stillClear, "\(path) \(answer)")
        }
    }

    func testWhatGotDoneTodayIsFromFiveToFive() async {
        func done(_ title: String, _ hours: Double) -> String {
            let at = ISO8601DateFormatter().string(from: now.addingTimeInterval(hours * 3600))
            return #"{"id":"\#(UUID())","title":"\#(title)","status":"done","priority":0,"position":1,"is_recurring":false,"created_at":"2026-10-27T08:00:00Z","completed_at":"\#(at)","attachments":[]}"#
        }
        answers["GET /v1/projects"] = (200, "[]")
        answers["GET /v1/tasks"] = (200, #"{"items":[\#([done("At one", 13), done("At noon", 0), done("At four last night", -8)].joined(separator: ","))],"pagination":{"total_count":3,"max_page":1}}"#)
        let tasks = TasksStore(services: makeServices())
        await tasks.load()

        XCTAssertEqual(tasks.doneToday(now: night).map(\.title), ["At one", "At noon"])
    }

    // MARK: - How it went

    private let focusID = UUID()
    private let focusTaskID = UUID()
    private var focusPath: String { "/v1/focus/\(focusID)" }

    /// The store and the tasks with one thing chosen, and its task due today when it has one.
    private func chosen(withTask: Bool = false, asks: String? = nil) async throws -> (TodayStore, TasksStore, TodayPlan.Focus) {
        answers["GET /v1/focus"] = (200, #"{"focus":\#(focusJSON(focusID, title: "Call mum", taskID: withTask ? focusTaskID : nil, asks: asks))}"#)
        answers["GET /v1/projects"] = (200, "[]")
        answers["GET /v1/tasks"] = (200, #"{"items":[\#(withTask ? taskJSON() : "")],"pagination":{"total_count":0,"max_page":1}}"#)
        let services = makeServices()
        let store = TodayStore(services: services), tasks = TasksStore(services: services)
        await store.load(now: now)
        await tasks.load()
        return (store, tasks, try XCTUnwrap(store.plan(tasks: tasks.open, now: night).focus))
    }

    private func taskJSON(status: String = "todo") -> String {
        #"{"id":"\#(focusTaskID)","title":"Call mum","status":"\#(status)","priority":0,"position":1,"due_date":"\#(DateParsing.dateOnly.string(from: now))","is_recurring":false,"created_at":"2026-10-27T08:00:00Z","attachments":[]}"#
    }

    private func undo(until isDone: () -> Bool) async throws {
        try XCTUnwrap(toasts.current?.action)()
        for _ in 0..<100 where !isDone() { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertTrue(isDone())
    }

    func testItCanWaitForTomorrowAndItsTaskGoesAlong() async throws {
        let (store, tasks, focus) = try await chosen(withTask: true)
        answers["PATCH \(focusPath)"] = (200, focusJSON(focusID, title: "Call mum", taskID: focusTaskID, state: "moved"))
        MockURLProtocol.requests = []

        await store.settle(focus, as: .moved, tasks: tasks, toasts: toasts)

        XCTAssertEqual(body(of: focusPath), ["state": "moved"])
        XCTAssertEqual(toasts.current?.message, "Moved to tomorrow")
        XCTAssertNil(store.plan(tasks: tasks.open, now: night).focus)
        XCTAssertNil(store.plan(tasks: tasks.open, now: night).finished)
        XCTAssertTrue(sent("GET").contains("/v1/tasks"), "Its task moved too")

        answers["PATCH \(focusPath)"] = (200, focusJSON(focusID, title: "Call mum", taskID: focusTaskID))
        MockURLProtocol.requests = []
        try await undo { store.plan(tasks: tasks.open, now: night).focus != nil && sent("GET").contains("/v1/tasks") }
        XCTAssertEqual(body(of: focusPath), ["state": "open"])
    }

    func testLettingItGoSaysThatTheTaskStays() async throws {
        let (store, tasks, focus) = try await chosen(withTask: true)
        answers["PATCH \(focusPath)"] = (200, focusJSON(focusID, title: "Call mum", taskID: focusTaskID, state: "dropped"))

        await store.settle(focus, as: .dropped, tasks: tasks, toasts: toasts)

        XCTAssertEqual(body(of: focusPath), ["state": "dropped"])
        XCTAssertEqual(toasts.current?.message, "Let go. The task is still in your tasks")
        let plan = store.plan(tasks: tasks.open, now: night)
        XCTAssertNil(plan.focus)
        XCTAssertEqual(plan.rest.map(\.title), ["Call mum"])

        answers["PATCH \(focusPath)"] = (200, focusJSON(focusID, title: "Call mum", taskID: focusTaskID))
        try await undo { store.plan(tasks: tasks.open, now: night).focus != nil }
    }

    func testLettingGoOfWhatIsNoTaskPromisesNone() async throws {
        let (store, tasks, focus) = try await chosen()
        answers["PATCH \(focusPath)"] = (200, focusJSON(focusID, title: "Call mum", state: "dropped"))
        await store.settle(focus, as: .dropped, tasks: tasks, toasts: toasts)
        XCTAssertEqual(toasts.current?.message, "Let go")
    }

    func testAnOutcomeThatDoesNotGoThroughLeavesTheCard() async throws {
        let (store, tasks, focus) = try await chosen()
        answers["PATCH \(focusPath)"] = (500, "{}")

        await store.settle(focus, as: .moved, tasks: tasks, toasts: toasts)
        let saved = await store.finish(focus, answer: "At six", tasks: tasks, toasts: toasts)

        XCTAssertFalse(saved)
        XCTAssertNil(toasts.current)
        XCTAssertNotNil(store.errorMessage)
        XCTAssertNotNil(store.plan(tasks: [], now: night).focus)
    }

    func testWritingWhatItAskedForIsDoingIt() async throws {
        let (store, tasks, focus) = try await chosen(asks: "When?")
        XCTAssertEqual(focus.chosen?.asks, "When?")
        answers["PATCH \(focusPath)"] = (200, focusJSON(focusID, title: "Call mum", done: true))

        let saved = await store.finish(focus, answer: "At six", tasks: tasks, toasts: toasts)

        XCTAssertTrue(saved)
        XCTAssertEqual(body(of: focusPath), ["state": "done", "answer": "At six"])
        XCTAssertNotNil(store.plan(tasks: [], now: night).finished)

        answers["PATCH \(focusPath)"] = (200, focusJSON(focusID, title: "Call mum"))
        try await undo { store.plan(tasks: [], now: night).focus != nil }
        XCTAssertEqual(body(of: focusPath), ["state": "open"])
    }

    func testAnAnswerTicksOffItsTaskAndUndoTakesBackBoth() async throws {
        let (store, tasks, focus) = try await chosen(withTask: true, asks: "When?")
        answers["PATCH \(focusPath)"] = (200, focusJSON(focusID, title: "Call mum", taskID: focusTaskID, done: true))
        answers["POST /v1/tasks/\(focusTaskID)/complete"] = (200, #"{"completed_task":\#(taskJSON(status: "done")),"next_task":null}"#)
        answers["POST /v1/tasks/\(focusTaskID)/undo-complete"] = (200, taskJSON())

        _ = await store.finish(focus, answer: "At six", tasks: tasks, toasts: toasts)
        XCTAssertTrue(tasks.open.isEmpty)
        XCTAssertNotNil(store.plan(tasks: tasks.open, now: night).finished)

        answers["PATCH \(focusPath)"] = (200, focusJSON(focusID, title: "Call mum", taskID: focusTaskID))
        try await undo { !tasks.open.isEmpty }
        XCTAssertEqual(body(of: focusPath), ["state": "open"])
        XCTAssertNotNil(store.plan(tasks: tasks.open, now: night).focus)
    }

    func testWorkPreparedForItIsFoundFromIt() async throws {
        answers["GET /v1/prepared"]?.1.replace(#""task_id":null"#, with: #""task_id":"\#(focusTaskID)""#)
        let (store, _, focus) = try await chosen(withTask: true)
        XCTAssertEqual(store.prepared(for: focus).map(\.id), [workID])
        XCTAssertTrue(store.prepared(for: nil).isEmpty)
    }

    func testTheWayIsOnlyANumberOrAWebPage() {
        func label(_ url: String?) -> String? {
            var focus = focus("Call")
            focus.url = url
            return focus.way?.label
        }
        XCTAssertEqual(label("tel:+46701234567"), "Call")
        XCTAssertEqual(label("https://www.example.com/book"), "Open example.com")
        for url in ["tel:", "http://example.com", "sms:+46701234567", "bessel://tasks", nil] { XCTAssertNil(label(url)) }
    }

    func testWhatIsDoneLosesTheReferenceInBracketsAtItsEnd() {
        XCTAssertEqual(DoneToday.short("Pay the bill 612,50 kr (#20461, due 22 Dec)"), "Pay the bill 612,50 kr")
        for title in ["Call (again) about the bill", "(#20461)", "Water the plants"] { XCTAssertEqual(DoneToday.short(title), title) }
    }

    func testOnlySomeoneNewIsShownHowADayGoes() {
        let new = StartGuide(hasTask: false, hasCalendar: false)
        let hasTask = StartGuide(hasTask: true, hasCalendar: false)
        let finished = StartGuide(hasTask: true, hasCalendar: true)

        XCTAssertTrue(StartGuide.isShown(new, progress: .unseen, isKnown: true))
        XCTAssertFalse(StartGuide.isShown(new, progress: .unseen, isKnown: false), "Nothing loaded isn't nothing there")
        XCTAssertFalse(StartGuide.isShown(hasTask, progress: .unseen, isKnown: true), "Not new")

        XCTAssertTrue(StartGuide.isShown(hasTask, progress: .started, isKnown: true), "The calendar is left")
        XCTAssertFalse(StartGuide.isShown(finished, progress: .started, isKnown: true))
        XCTAssertFalse(StartGuide.isShown(new, progress: .closed, isKnown: true))
    }

    func testAFinishedTaskMeansNotNew() async throws {
        answers["GET /v1/projects"] = (200, "[]")
        answers["GET /v1/tasks"] = (200, #"{"items":[],"pagination":{"total_count":0,"max_page":1}}"#)
        let empty = TasksStore(services: makeServices())
        await empty.load()
        XCTAssertFalse(empty.hasAny)

        let (_, used, _) = try await chosen(withTask: true)
        answers["POST /v1/tasks/\(focusTaskID)/complete"] = (200, #"{"completed_task":\#(taskJSON(status: "done")),"next_task":null}"#)
        await used.complete(try XCTUnwrap(used.open.first), toasts: toasts)
        XCTAssertFalse(used.hasOpen)
        XCTAssertTrue(used.hasAny)
    }
}
