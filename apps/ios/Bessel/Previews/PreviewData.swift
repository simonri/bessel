#if DEBUG
import UIKit

/// Made-up people, tasks and events. The repo is public: nothing real goes here.
enum PreviewData {
    typealias JSON = [String: Any]

    /// Tuesday 22 December 2026, five past two in the afternoon.
    static let now = date(22, 14, 5)
    /// The same day, twenty past nine in the evening and twenty to two at night.
    static let evening = date(22, 21, 20)
    static let night = date(23, 1, 40)

    static let anna = UUID(uuidString: "00000000-0000-4000-8000-0000000000A1")!
    /// Part of your life, but nothing is known yet.
    static let elsa = UUID(uuidString: "00000000-0000-4000-8000-0000000000A2")!
    /// Only in the address book.
    static let johan = UUID(uuidString: "00000000-0000-4000-8000-0000000000A3")!

    private static let annaPerson = "00000000-0000-4000-8000-0000000000B1"
    private static let elsaPerson = "00000000-0000-4000-8000-0000000000B2"
    private static let calendar = "00000000-0000-4000-8000-0000000000C1"
    private static let focusTask = id(100)
    static let null: Any = NSNull()
    private static let longTitle = "Ask the housing association about the noise from the ventilation on the fourth floor before the winter holidays"
    private static let longName = "Maria-Alexandra Wallenstråle von Hammarskjöld-Lindqvist"

    static func answer(_ url: URL, method: String, state: PreviewState) -> PreviewAPI.Answer {
        guard method == "GET" else { return .json([:] as JSON) }
        let path = url.path().lowercased()
        switch state {
        case .loading: return .never
        case .error: return .failure
        case .personLoading where path.hasPrefix("/v1/memory/people/"): return .never
        case .personError where path.hasPrefix("/v1/memory/people/"): return .failure
        default: break
        }
        let long = state == .long
        let empty = [.empty, .firstDay].contains(state)
        let isQuiet = [.done, .eveningClear, .nightQuiet].contains(state)
        switch path {
        case _ where path.hasSuffix("/file"): return path.contains(id(951)) ? .failure : .file(picture)
        case "/v1/tasks":
            let asksForOpen = url.query()?.contains("status=todo") ?? false
            return .json(page(empty ? [] : asksForOpen ? tasks(state) : doneTasks(state)))
        case "/v1/projects": return .json([] as [JSON])
        case "/v1/focus": return .json(["focus": empty ? null : focus(state) as Any])
        case "/v1/briefing": return .json(["briefing": empty || isQuiet || state == .night ? null : briefing(long) as Any])
        case "/v1/prepared": return .json(["ready": empty || isQuiet ? [] : prepared(long, for: state == .asks ? focusTask : nil), "being_redone": long ? 2 : 0] as JSON)
        case "/v1/questions": return .json(["questions": empty || isQuiet ? [] : questions(long)])
        case "/v1/lookups": return .json(["open": empty || isQuiet || state == .nightOpen ? [] : lookups(long), "closed": empty ? 0 : 1] as JSON)
        case "/v1/lookups/closed": return .json(["items": empty ? [] : [closedLookup], "total_count": empty ? 0 : 1] as JSON)
        case "/v1/moods": return .json(["moods": state == .done ? [["id": id(400), "mood": "tired", "why": null, "at": iso(date(22, 13))] as JSON] : []])
        case "/v1/calendars/accounts": return .json(["accounts": state == .firstDay ? [] : [account]])
        case "/v1/calendars/events": return .json(["events": empty || state == .nightQuiet ? [] : events(long)])
        case "/v1/contacts": return .json(page(empty ? [] : contacts(long)))
        case "/v1/contacts/sources": return .json([] as [JSON])
        case "/v1/contacts/reminders": return .json(["dates": empty ? [] : reminders(long)])
        case "/v1/memory/people": return .json(["people": empty ? [] : people])
        case "/v1/memory/people/\(annaPerson.lowercased())": return .json(annaDossier(long))
        case "/v1/memory/people/\(elsaPerson.lowercased())": return .json(dossier(people[1]))
        default:
            if let answer = pagesAnswer(path, long: long, empty: empty) { return .json(answer) }
            if let contact = contacts(long).first(where: { path == "/v1/contacts/\(($0["id"] as! String).lowercased())" }) { return .json(contact) }
            return .failure
        }
    }

    // MARK: - Today

    private static func isFocusDone(_ state: PreviewState) -> Bool {
        [.done, .eveningClear, .night, .nightQuiet].contains(state)
    }

    private static func doneTasks(_ state: PreviewState) -> [JSON] {
        guard state == .night else { return [] }
        return [
            task(7, "Pay the electricity bill", due: 22, doneAt: date(22, 23, 10)),
            task(8, "Take out the recycling", due: 22, doneAt: date(22, 18)),
            task(9, "Something from the day before", due: 21, doneAt: date(22, 2)),
        ]
    }

    private static func tasks(_ state: PreviewState) -> [JSON] {
        guard ![.eveningClear, .nightQuiet].contains(state) else { return [task(6, "Book a haircut", due: 28)] }
        let long = state == .long
        var tasks = [
            task(1, "Pick up the parcel", due: 21, priority: 3),
            task(2, "Renew the travel card", due: 22),
            task(3, "Water the plants", due: 22, repeats: true),
            task(4, long ? longTitle : "Wrap the last presents", due: 22, project: long ? "The flat, the garden and everything around it" : "Family", priority: long ? 4 : 0, repeats: long),
            task(5, "Send the invoice for November", due: 22, project: "Work", priority: 2),
            task(6, "Book a haircut", due: 28),
        ]
        if !isFocusDone(state) { tasks.insert(task(0, long ? longTitle : "Call grandma about Christmas dinner", due: 22, project: "Family", id: focusTask), at: 0) }
        return tasks
    }

    static let taskNotes = """
    # Before Friday
    - Ask about the **red** one, and what it costs with everything that comes along with it
      - [x] Measure the wall
      - [ ] Call the shop
    > They close at four
    ![wall.png](attachment:\(id(950)))
    ![shelf.png|160|crop=0,0,50,100](attachment:\(id(950)))
    ![gone.png](attachment:\(id(951)))
    See [the drawing](https://example.com/drawing) and *not* the `old` one
    """

    static let picture = UIGraphicsImageRenderer(size: CGSize(width: 600, height: 300), format: { let format = UIGraphicsImageRendererFormat(); format.scale = 1; return format }()).pngData { context in
        UIColor.systemTeal.setFill()
        context.fill(CGRect(x: 0, y: 0, width: 600, height: 300))
        UIColor.systemPink.setFill()
        context.fill(CGRect(x: 60, y: 60, width: 180, height: 180))
    }

    private static func task(_ number: Int, _ title: String, due: Int, project: String? = nil, priority: Int = 0, repeats: Bool = false, id taskID: String? = nil, doneAt: Date? = nil) -> JSON {
        [
            "id": taskID ?? id(100 + number), "title": title, "description": null, "status": doneAt == nil ? "todo" : "done", "priority": priority,
            "position": number * 1000, "due_date": day(due), "project": orNull(project), "is_recurring": repeats,
            "rrule_frequency": orNull(repeats ? "daily" : nil), "rrule_interval": orNull(repeats ? 1 : nil),
            "created_at": iso(date(1)), "completed_at": orNull(doneAt.map(iso)), "attachments": [] as [JSON],
        ]
    }

    private static func focus(_ state: PreviewState) -> JSON {
        [
            "id": id(200), "day": day(22), "title": state == .long ? longTitle : state == .nightQuiet ? "Pay the electricity bill 612,50 kr (#20461, due 22 Dec)" : "Call grandma about Christmas dinner",
            "why": state == .long
                ? "She asked on Sunday and hasn't heard back. It takes ten minutes, it settles tomorrow for everyone, and you said last year that you wished you had called her earlier than the evening before."
                : "She asked on Sunday and hasn't heard back.",
            "task_id": focusTask, "done": isFocusDone(state), "state": isFocusDone(state) ? "done" : "open", "answer": null,
            "url": orNull(state == .normal ? "tel:+46701234567" : state == .long ? "https://customers.northern-lights-electricity.example.com/bills" : nil),
            "asks": orNull(state == .asks ? "What did she say about the time?" : nil),
        ]
    }

    private static func briefing(_ long: Bool) -> JSON {
        [
            "id": id(210), "day": day(22), "closing": "The rest is looked after. Next is the rent on Monday.",
            "items": [
                [
                    "id": id(211), "title": long ? longTitle : "Pay the electricity bill, 612 kr", "why": "A fee of 60 kr comes on top tomorrow.",
                    "task_id": id(105), "url": long ? "https://customers.northern-lights-electricity.example.com/bills" : "https://www.example.com", "moves_task": true,
                ] as JSON,
                [
                    "id": id(212), "title": "Answer Johan about Saturday", "why": long ? "He books the table tonight, and after that there is no room for you and the others from the second floor." : "He books the table tonight.",
                    "task_id": null, "url": null, "moves_task": false,
                ] as JSON,
            ],
        ]
    }

    private static func prepared(_ long: Bool, for taskID: String?) -> [JSON] {
        [
            [
                "id": id(300), "title": long ? longTitle : "Three times at the dentist", "why": "You have moved this one along since October",
                "next_step": "Book the dentist for 8 January at 08:20",
                "result": "**Best fit:** Friday 8 January at 08:20, before work.\n\nThe others:\n\n- Monday 11 January at 16:40\n- Wednesday 13 January at 12:10",
                "unsure": "The price is from last year.", "private": false, "task_id": orNull(taskID), "created_at": iso(date(22, 8)),
            ],
            [
                "id": id(301), "title": "A reply to Anna about the weekend", "why": "She wrote on Sunday", "next_step": "Reply to Anna", "result": "A draft.",
                "unsure": null, "private": true, "task_id": null, "created_at": iso(date(22, 8)),
            ],
        ]
    }

    private static func lookups(_ long: Bool) -> [JSON] {
        let answered = lookup(320, long ? longTitle : "When does the low price on the phone plan end?", state: "answered", new: true, [
            found("On 14 March. After that it costs 109 kr a month instead of 59.", at: date(22, 5), [
                "details": "The price was for six months:\n\n- **To 14 March:** 59 kr\n- **After that:** 109 kr\n\nThere is no notice period.",
                "sources": [
                    ["label": "The contract from 14 September, page 2", "url": null],
                    ["label": "northern-lights-mobile.example.com", "url": "https://www.example.com"],
                ] as [JSON],
                "unsure": "The price after that is from the list in September.",
                "reminder": ["title": "Change the phone plan", "due": day(29), "task_id": id(107)] as JSON,
            ]),
        ])
        let stuck = lookup(321, "Where is the warranty for the bicycle?", state: "stuck", new: true, tries: 3, [
            entry("missing", "Not in your mail or your documents. The receipt from the shop would say.", at: date(22, 5)),
        ])
        let waiting = lookup(322, "What did we pay for the summer house last year?", state: "waiting", [])
        let dealtWith = lookup(325, "The morning report is too long", state: "answered", new: true, [
            found("It's five lines from tomorrow.", at: date(22, 5), [
                "done": true, "tasks": [["task_id": id(108), "title": "Say if five lines is enough"]] as [JSON],
            ]),
        ])
        guard long else { return [answered, stuck, waiting, dealtWith] }
        return [answered, stuck, waiting, dealtWith, lookup(323, "When does the library card run out?", state: "waiting", tries: 1, [
            entry("missing", "Not in your mail.", at: date(22, 5)),
        ])]
    }

    private static var closedLookup: JSON {
        lookup(324, "How long is the passport valid?", state: "closed", [found("Until 3 May 2029.", at: date(9, 5), [:])])
    }

    private static func lookup(_ number: Int, _ question: String, state: String, new: Bool = false, tries: Int = 0, _ answers: [JSON]) -> JSON {
        [
            "id": id(number), "question": question, "state": state, "new": new, "turn": 1, "tries": tries,
            "entries": [entry("asked", question, at: date(21, 20))] + answers,
            "created_at": iso(date(21, 20)), "closed_at": orNull(state == "closed" ? iso(date(22, 9)) : nil),
        ]
    }

    private static func found(_ text: String, at: Date, _ more: JSON) -> JSON {
        entry("found", text, at: at).merging(more) { $1 }
    }

    private static func entry(_ kind: String, _ text: String, at: Date) -> JSON {
        ["kind": kind, "text": text, "details": null, "sources": [] as [JSON], "unsure": null, "next_step": null, "reminder": null, "at": iso(at)]
    }

    private static func questions(_ long: Bool) -> [JSON] {
        let question: JSON = [
            "id": id(310), "kind": "question",
            "text": long ? "You have cancelled the last two dinners the same day. Is Friday evening free for you, or have you promised it to someone else?" : "Is Friday evening free for you?",
            "why": "You have cancelled the last two dinners the same day.",
            "options": long ? ["Free for me, and I would like to keep it that way", "Dinner with the neighbours from the second floor", "Decide on the day"] : ["Free for me", "Dinner with Elsa"],
            "multiple": long, "asked_at": iso(date(22, 9)),
        ]
        guard long else { return [question] }
        return [question, question.merging(["id": id(311)]) { $1 }]
    }

    private static let account: JSON = [
        "id": id(320), "provider": "google", "email": "demo@example.com", "can_write": true, "can_read_people": false,
        "calendars": [["id": calendar, "name": "Home", "color": "#33b679", "hidden": false, "writable": true, "primary": true] as JSON],
    ]

    private static func events(_ long: Bool) -> [JSON] {
        [
            event(1, "Dad's birthday", allDay: true),
            event(2, "Team wrap-up", from: date(22, 13, 30), to: date(22, 14, 30)),
            event(3, long ? "Glögg at Elsa and Johan's, with everyone from the second floor and their children" : "Glögg at Elsa's", from: date(22, 17), to: date(22, 19)),
            event(4, long ? "The meeting about the ventilation with the housing association and everyone on the fourth floor" : "Catch-up with the team", from: date(23, 13), to: date(23, 14)),
        ]
    }

    private static func event(_ number: Int, _ title: String, allDay: Bool = false, from: Date? = nil, to: Date? = nil) -> JSON {
        [
            "id": id(330 + number), "calendar_id": calendar, "title": title, "all_day": allDay,
            "start_at": orNull(from.map(iso)), "end_at": orNull(to.map(iso)),
            "start_date": orNull(allDay ? day(22) : nil), "end_date": orNull(allDay ? day(23) : nil),
            "attendees": [] as [JSON], "busy": true, "recurring": false, "editable": true, "color_id": null,
        ]
    }

    // MARK: - Contacts

    private static func contacts(_ long: Bool) -> [JSON] {
        [
            contact(anna, long ? longName : "Anna Berg", long: long, full: true),
            contact(elsa, "Elsa Lund"),
            contact(johan, "Johan Ek", organization: "Example AB"),
        ]
    }

    private static func contact(_ contactID: UUID, _ name: String, organization: String? = nil, long: Bool = false, full: Bool = false) -> JSON {
        func method(_ label: String, _ value: String, _ display: String? = nil) -> JSON { ["label": label, "value": value, "display": display ?? value] }
        return [
            "created_at": iso(date(1)), "modified_at": null, "id": contactID.uuidString, "source_id": id(500), "display_name": name,
            "given_name": null, "family_name": null, "nickname": null, "photo_url": null, "external_url": null, "last_seen": null,
            "organization": orNull(full ? (long ? "The Swedish Society for Industrial Design and Applied Arts" : "Acme") : organization),
            "job_title": full ? (long ? "Senior Designer for Exhibitions and Public Spaces" : "Designer") : null as Any,
            "birthday": orNull(full ? ["month": 12, "day": 25, "year": 1990] : nil),
            "notes": orNull(full ? "Allergic to nuts." : nil),
            "phones": [method("mobile", "+46701234567", "070-123 45 67")],
            "emails": full ? [method("home", long ? "maria-alexandra.wallenstrale.von.hammarskjold@example.com" : "anna@example.com")] : [],
            "addresses": full && long ? [method("home", "Storgatan 1, 2 tr\n111 22 Stockholm\nSweden")] : [],
            "urls": [] as [JSON], "dates": [] as [JSON],
            "tags": full ? (long ? ["Climbing", "Friends from school", "Book club", "Neighbours", "Christmas cards"] : ["Climbing"]) : [],
        ]
    }

    private static func reminders(_ long: Bool) -> [JSON] {
        [["contact": ["id": anna.uuidString, "display_name": long ? longName : "Anna Berg", "photo_url": null] as JSON, "label": "Birthday", "on": day(25), "years": 36]]
    }

    private static let people: [JSON] = [
        ["id": annaPerson, "name": "Anna Berg", "aliases": ["Annie"], "relation": "Friend from school", "contact_id": anna.uuidString],
        ["id": elsaPerson, "name": "Elsa Lund", "aliases": [] as [String], "relation": null, "contact_id": elsa.uuidString],
    ]

    private static func dossier(_ person: JSON, card: JSON = [:], facts: [JSON] = [], life: [JSON] = [], timeline: [JSON] = []) -> JSON {
        let empty: JSON = ["birthday": null, "lives_in": null, "socials": [] as [JSON]]
        return [
            "known": true, "person": person.merging(empty) { $1 }.merging(card) { $1 }, "others": [] as [JSON], "facts": facts,
            "life": life, "timeline": timeline, "contact": null, "other_contacts": [] as [String], "moments": [] as [JSON],
        ]
    }

    private static func annaDossier(_ long: Bool) -> JSON {
        var timeline = [
            lifeEvent(1, "Ski trip to Åre", "2027-02-05", category: "travel", people: ["Johan Ek"]),
            lifeEvent(2, "Lunch by the canal", "2026-11-23"),
        ]
        if long {
            timeline += (3...9).map { lifeEvent($0, "Climbing at the new gym, and then dinner at her place with the others from the course", "2026-0\(12 - $0)-14", detail: "She told you about the new job, and that she's thinking of moving closer to the sea.") }
        }
        return dossier(
            people[0],
            card: ["lives_in": "Gothenburg", "socials": [["platform": "Instagram", "handle": "anna.example", "url": null, "note": null] as JSON]],
            facts: [
                fact(1, "Coffee", long ? "Drinks oat milk lattes, but never after three in the afternoon, since she then lies awake half the night" : "Oat milk lattes, never after three"),
                fact(2, "Climbing", "Climbs on Tuesdays", guess: true),
                fact(3, "Favourite café", "The one Anna showed you", mentioned: true),
            ],
            life: [
                lifeEvent(20, "Born in Lund", "1990-12-25", category: "birth"),
                lifeEvent(21, "Moved to Gothenburg", "2009-01-01", category: "move", precision: "year", approximate: true),
                lifeEvent(22, "Started at Acme", "2022-06-01", category: "work", precision: "month", importance: 4, detail: "Her first job as a designer."),
            ],
            timeline: timeline
        )
    }

    private static func lifeEvent(_ number: Int, _ title: String, _ on: String, category: String = "other", precision: String = "day", approximate: Bool = false, importance: Int = 3, detail: String? = nil, people: [String] = []) -> JSON {
        [
            "id": id(600 + number), "kind": "event", "about": null, "category": category, "precision": precision, "approximate": approximate,
            "happened_on": on, "ended_on": null, "title": title, "detail": orNull(detail), "importance": importance,
            "sensitivity": "normal", "people": people, "review_on": null, "outcome": null,
        ]
    }

    private static func fact(_ number: Int, _ attribute: String, _ statement: String, guess: Bool = false, mentioned: Bool = false) -> JSON {
        [
            "id": id(700 + number), "area": "people", "attribute": attribute, "statement": statement, "kind": "stated",
            "status": guess ? "hypothesis" : "confirmed", "importance": 3, "sensitivity": "normal", "confirmed_on": null, "mentioned": mentioned,
        ]
    }

    // MARK: - Building blocks

    static func orNull(_ value: Any?) -> Any { value ?? null }

    static func page(_ items: [JSON]) -> JSON {
        ["items": items, "pagination": ["total_count": items.count, "max_page": 1]]
    }

    static func id(_ number: Int) -> String { String(format: "00000000-0000-4000-8000-%012d", number) }
    private static func day(_ day: Int) -> String { String(format: "2026-12-%02d", day) }
    static func iso(_ date: Date) -> String { ISO8601DateFormatter().string(from: date) }

    static func date(_ day: Int, _ hour: Int = 9, _ minute: Int = 0) -> Date {
        Calendar.current.date(from: DateComponents(year: 2026, month: 12, day: day, hour: hour, minute: minute))!
    }
}
#endif
