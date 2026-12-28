import Foundation
import Observation
import SwiftUI

/// What Today shows besides tasks: the day's one thing, work to approve,
/// questions, how you feel and what's left on the calendar.
@MainActor
@Observable
final class TodayStore {
    private(set) var prepared: [PreparedWork] = []
    private(set) var beingRedone = 0
    private(set) var questions: [ClaudeQuestion] = []
    /// What you wondered: every question that isn't closed, new answers first.
    private(set) var lookups: [Lookup] = []
    private(set) var closedLookups = 0
    /// An answer you already have to something like what was just asked.
    var earlierLookup: Lookup?
    /// The ones whose events are shown.
    private(set) var calendars: [CalendarInfo] = []
    private(set) var hasLoaded = false
    /// Whether the last try to get today's events didn't go through.
    private(set) var agendaFailed = false
    /// The day everything here came over for, or nil when some of it didn't at the last try.
    private var completeDay: Date?
    /// A change that didn't go through; shown as an alert.
    var errorMessage: String?
    /// A refresh that didn't go through; shown quietly over what's already there.
    var loadError: String?

    private var focus: DayFocus?
    private var briefing: Briefing?
    private var moods: [MoodEntry] = []
    private var events: [CalendarEvent] = []
    /// The day the events are for: yesterday's say nothing about today.
    private var eventsDay: Date?
    private var skipped: Skipped?

    private let client: APIClient
    private let cache: ResponseCache
    @ObservationIgnored private var loads = LoadGeneration()

    private struct Snapshot: Codable {
        var focus: DayFocus?
        var briefing: Briefing?
        var prepared: [PreparedWork]
        var beingRedone: Int
        var questions: [ClaudeQuestion]
        var moods: [MoodEntry]
        var events: [CalendarEvent]
        var calendars: [CalendarInfo]
        /// Today and tomorrow, which `eventsDay` in an older cache was only half of.
        var agendaDay: Date?
        // Not in what an older version of the app left behind.
        var lookups: [Lookup]?
        var closedLookups: Int?
    }

    /// Tasks put off with "Something else", forgotten the next day.
    private struct Skipped: Codable {
        let day: String
        let ids: [UUID]
    }

    private static let cacheKey = "today.v1"
    private static let skippedKey = "today.skipped"
    /// A feeling fades: after this long the day counts as usual again.
    private static let moodLasts: TimeInterval = 6 * 60 * 60
    /// What Life takes as one event.
    static let longestEvent = 300

    init(services: AppServices) {
        client = services.client
        cache = services.cache
        skipped = cache.load(Skipped.self, key: Self.skippedKey)
        if let snapshot = cache.load(Snapshot.self, key: Self.cacheKey) {
            focus = snapshot.focus
            briefing = snapshot.briefing
            prepared = snapshot.prepared
            beingRedone = snapshot.beingRedone
            questions = snapshot.questions
            moods = snapshot.moods
            events = snapshot.events
            calendars = snapshot.calendars
            eventsDay = snapshot.agendaDay
            lookups = snapshot.lookups ?? []
            closedLookups = snapshot.closedLookups ?? 0
            hasLoaded = true
        }
    }

    // MARK: - Derived

    func plan(tasks: [TaskItem], now: Date = Clock.now) -> TodayPlan {
        let costly = Set(briefing(now: now)?.items.compactMap(\.taskId) ?? [])
        return TodayPlan(tasks: tasks, chosen: chosen(now), skipped: skippedIDs(now), elsewhere: costly, now: now)
    }

    /// What you said you feel right now, or nil for as usual.
    func mood(now: Date = Clock.now) -> MoodEntry? {
        moods.first.flatMap { now.timeIntervalSince($0.at) < Self.moodLasts ? $0 : nil }
    }

    /// What's left of today, all-day events first.
    func agenda(now: Date = Clock.now) -> [CalendarEvent] {
        let tomorrow = Clock.dayStarts(now, plus: 1)
        return shownEvents(allDayOn: Clock.wakingDay(now)) { $0.start < tomorrow && $0.end > now }
    }

    /// What's on the calendar once you've slept.
    func tomorrow(now: Date = Clock.now) -> [CalendarEvent] {
        let starts = Clock.dayStarts(now, plus: 1), ends = Clock.dayStarts(now, plus: 2)
        return shownEvents(allDayOn: Clock.wakingDay(starts)) { (starts..<ends).contains($0.start) }
    }

    private func shownEvents(allDayOn day: Date, timed isShown: (CalendarEvent) -> Bool) -> [CalendarEvent] {
        events
            .filter { $0.myResponse != "declined" && ($0.allDay ? $0.start <= day && $0.end > day : isShown($0)) }
            .sorted(by: CalendarEvent.displayOrder)
    }

    /// Yesterday's, from the cache, isn't today's.
    private func isToday(_ day: Date, _ now: Date) -> Bool {
        Calendar.current.isDate(day, inSameDayAs: Clock.wakingDay(now))
    }

    func knowsAgenda(now: Date = Clock.now) -> Bool {
        eventsDay.map { isToday($0, now) } ?? false
    }

    /// Whether all of it has loaded today.
    func isComplete(now: Date = Clock.now) -> Bool {
        completeDay.map { isToday($0, now) } ?? false
    }

    /// Whether it's true that nothing more needs you: only when everything is known.
    func isClear(_ plan: TodayPlan, tasks: TasksStore, now: Date = Clock.now) -> Bool {
        isComplete(now: now)
            && tasks.isUpToDate && tasks.queued.allSatisfy { !TodayPlan.isDue($0, now: now) }
            && plan.focus == nil && plan.rest.isEmpty
            && briefing(now: now) == nil && prepared.isEmpty && questions.isEmpty && !lookups.contains(where: \.new)
            && agenda(now: now).allSatisfy(\.allDay)
    }

    /// What costs to miss, as far as it's still open. Yesterday's says nothing about today.
    func briefing(now: Date = Clock.now) -> Briefing? {
        briefing.flatMap { isToday($0.day, now) && !$0.items.isEmpty ? $0 : nil }
    }

    private func chosen(_ now: Date) -> DayFocus? {
        focus.flatMap { isToday($0.day, now) ? $0 : nil }
    }

    private static func dayKey(_ now: Date) -> String {
        DateParsing.dateOnly.string(from: Clock.wakingDay(now))
    }

    private func skippedIDs(_ now: Date) -> [UUID] {
        skipped?.day == Self.dayKey(now) ? skipped?.ids ?? [] : []
    }

    // MARK: - Loading

    func loadIfStale() async {
        guard loads.isStale(maxAge: AppServices.freshFor) else { return }
        await load()
    }

    /// Each part lands on its own, so one that fails doesn't hide the others.
    func load(now: Date = Clock.now) async {
        let ticket = loads.begin()
        defer { hasLoaded = true }
        let day = [URLQueryItem(name: "day", value: Self.dayKey(now))]
        // Tomorrow's too, and all-day events begin at midnight.
        let eventsFrom = Calendar.current.startOfDay(for: Clock.wakingDay(now))
        let eventsTo = Clock.dayStarts(now, plus: 2)

        async let focusResult: Result<API.FocusResponse, Error> = fetch("/v1/focus", query: day)
        async let briefingResult: Result<API.BriefingResponse, Error> = fetch("/v1/briefing", query: day)
        async let preparedResult: Result<API.PreparedWorkResponse, Error> = fetch("/v1/prepared")
        async let questionsResult: Result<API.QuestionsResponse, Error> = fetch("/v1/questions")
        async let lookupsResult: Result<API.LookupsResponse, Error> = fetch("/v1/lookups")
        async let moodsResult: Result<API.MoodsResponse, Error> = fetch("/v1/moods", query: [URLQueryItem(name: "hours", value: "24")])
        async let accountsResult: Result<CalendarAccountListResponse, Error> = fetch("/v1/calendars/accounts")
        async let eventsResult: Result<CalendarEventListResponse, Error> = fetch("/v1/calendars/events", query: [
            URLQueryItem(name: "start_ts", value: String(Int(eventsFrom.timeIntervalSince1970))),
            URLQueryItem(name: "end_ts", value: String(Int(eventsTo.timeIntervalSince1970))),
        ])
        let results = await (focusResult, preparedResult, questionsResult, moodsResult, accountsResult, eventsResult, briefingResult, lookupsResult)
        guard loads.isCurrent(ticket) else { return }

        var failures: [Error] = []
        func value<T>(_ result: Result<T, Error>) -> T? {
            switch result {
            case .success(let value): return value
            case .failure(let error):
                failures.append(error)
                return nil
            }
        }
        withAnimation(.snappy) {
            if let response = value(results.0) { focus = response.focus }
            if let response = value(results.1) {
                prepared = response.ready
                beingRedone = response.beingRedone
            }
            if let response = value(results.2) { questions = response.questions }
            if let response = value(results.3) { moods = response.moods }
            if let response = value(results.6) { briefing = response.briefing }
            if let response = value(results.7) {
                lookups = response.open
                closedLookups = response.closed
            }
            let accounts = value(results.4)
            let shown = value(results.5)
            agendaFailed = accounts == nil || shown == nil
            if let accounts, let shown {
                // Not the ones you can't write to: holidays and week numbers.
                calendars = accounts.accounts.flatMap(\.calendars).filter { !$0.hidden && $0.writable }
                let ids = Set(calendars.map(\.id))
                events = shown.events.filter { ids.contains($0.calendarId) }
                eventsDay = eventsFrom
            }
        }
        completeDay = failures.isEmpty ? eventsFrom : nil
        save()
        if failures.isEmpty {
            loadError = nil
            loads.finish(ticket)
        } else if let error = failures.first(where: { !$0.isCancellation }) {
            loadError = error.userMessage
        }
    }

    private func fetch<T: Decodable>(_ path: String, query: [URLQueryItem] = []) async -> Result<T, Error> {
        do {
            return .success(try await client.get(path, query: query))
        } catch {
            return .failure(error)
        }
    }

    private func save() {
        cache.save(
            Snapshot(
                focus: focus, briefing: briefing, prepared: prepared, beingRedone: beingRedone, questions: questions,
                moods: moods, events: events, calendars: calendars, agendaDay: eventsDay,
                lookups: lookups, closedLookups: closedLookups
            ),
            as: Self.cacheKey
        )
    }

    /// Runs a change and keeps its result. Afterwards the screen is due a
    /// refresh: a load already on its way was dropped.
    @discardableResult
    private func change(_ operation: () async throws -> Void) async -> Bool {
        loads.invalidate()
        do {
            try await operation()
            save()
            return true
        } catch {
            if !error.isCancellation { errorMessage = error.userMessage }
            return false
        }
    }

    // MARK: - The one thing

    /// Claude's pick is done when its task is, and open again when that is undone.
    func finish(_ item: TodayPlan.Focus, tasks: TasksStore, toasts: ToastCenter) async {
        if let task = item.task {
            if item.chosen != nil {
                loads.invalidate()
                focus?.state = .done
            }
            await tasks.complete(task, toasts: toasts)
        } else if let chosen = item.chosen, await say(.done, about: chosen) {
            toasts.show("Done") { [weak self] in
                Task { await self?.say(.open, about: chosen) }
            }
        }
    }

    /// What it asked for, written: that was all there was to do. False when it didn't go through.
    func finish(_ item: TodayPlan.Focus, answer: String, tasks: TasksStore, toasts: ToastCenter) async -> Bool {
        guard let chosen = item.chosen, await say(.done, about: chosen, answer: answer) else { return false }
        let takeBack: () async -> Void = { [weak self] in await self?.say(.open, about: chosen) }
        if let task = item.task {
            await tasks.complete(task, toasts: toasts, onUndo: takeBack)
        } else {
            toasts.show("Saved") { Task { await takeBack() } }
        }
        return true
    }

    /// It didn't happen, and that's fine: tomorrow instead, or not at all.
    func settle(_ item: TodayPlan.Focus, as state: API.FocusState, tasks: TasksStore, toasts: ToastCenter) async {
        guard let chosen = item.chosen, await say(state, about: chosen) else { return }
        let message = switch state {
        case .moved: "Moved to tomorrow"
        default: item.task == nil ? "Let go" : "Let go. The task is still in your tasks"
        }
        toasts.show(message) { [weak self] in
            Task {
                guard let self, await self.say(.open, about: chosen), state == .moved else { return }
                await tasks.load()
            }
        }
        // Its task moved along when it was due.
        if state == .moved, item.task != nil { await tasks.load() }
    }

    @discardableResult
    private func say(_ state: API.FocusState, about chosen: DayFocus, answer: String? = nil) async -> Bool {
        await change {
            let update = API.FocusUpdate(state: state, answer: answer.map { .some($0) })
            let updated: DayFocus = try await client.patch("/v1/focus/\(chosen.id)", body: update)
            withAnimation(.snappy) { focus = updated }
        }
    }

    func skip(_ plan: TodayPlan, tasks: [TaskItem], now: Date = Clock.now) {
        let ids = TodayPlan.skipping(plan.skippable, after: skippedIDs(now), tasks: tasks, now: now)
        let value = Skipped(day: Self.dayKey(now), ids: ids)
        withAnimation(.snappy) { skipped = value }
        cache.save(value, as: Self.skippedKey)
    }

    // MARK: - Costs to miss

    func settle(_ item: BriefingItem, as state: API.ItemState, tasks: TasksStore, toasts: ToastCenter) async {
        guard let briefing, await send(state, for: item, in: briefing) else { return }
        withAnimation(.snappy) { self.briefing?.items.removeAll { $0.id == item.id } }
        save()
        toasts.show(item.outcome(state)) { [weak self] in
            Task {
                guard let self, await self.send(.open, for: item, in: briefing) else { return }
                await self.load()
                await tasks.load()
            }
        }
        if item.taskId != nil { await tasks.load() }
    }

    private func send(_ state: API.ItemState, for item: BriefingItem, in briefing: Briefing) async -> Bool {
        await change {
            try await client.patchNoContent("/v1/briefing/\(briefing.id)/items/\(item.id)", body: API.ItemUpdate(state: state))
        }
    }

    // MARK: - Prepared work

    /// What's done for the same task as the one thing, which is where it's shown.
    func prepared(for focus: TodayPlan.Focus?) -> [PreparedWork] {
        guard let taskID = focus?.chosen?.taskId ?? focus?.task?.id else { return [] }
        return prepared.filter { $0.taskId == taskID }
    }

    func approve(_ work: PreparedWork, toasts: ToastCenter) async -> Bool {
        await change {
            let approved: API.ApprovedWork = try await client.post("/v1/prepared/\(work.id)/approve")
            withAnimation(.snappy) { prepared.removeAll { $0.id == work.id } }
            toasts.show(approved.created ? "\u{201C}\(approved.taskTitle)\u{201D} is in your tasks" : "Added to \u{201C}\(approved.taskTitle)\u{201D}")
        }
    }

    func sendBack(_ work: PreparedWork, note: String, toasts: ToastCenter) async -> Bool {
        await decide(work, API.WorkDecision(status: "changes", note: note), message: "Sent back for a new version", toasts: toasts)
    }

    func discard(_ work: PreparedWork, toasts: ToastCenter) async -> Bool {
        await decide(work, API.WorkDecision(status: "discarded", note: .some(nil)), message: "Dropped", toasts: toasts)
    }

    private func decide(_ work: PreparedWork, _ decision: API.WorkDecision, message: String, toasts: ToastCenter) async -> Bool {
        let sentBack = decision.status == "changes"
        return await change {
            try await client.patchNoContent("/v1/prepared/\(work.id)", body: decision)
            withAnimation(.snappy) {
                prepared.removeAll { $0.id == work.id }
                if sentBack { beingRedone += 1 }
            }
            toasts.show(message) { [weak self] in
                Task { await self?.restore(work, sentBack: sentBack) }
            }
        }
    }

    private func restore(_ work: PreparedWork, sentBack: Bool) async {
        await change {
            try await client.patchNoContent("/v1/prepared/\(work.id)", body: API.WorkDecision(status: "ready", note: .some(nil)))
            withAnimation(.snappy) {
                prepared.insert(work, at: 0)
                if sentBack { beingRedone = max(beingRedone - 1, 0) }
            }
        }
    }

    // MARK: - Questions

    func answer(_ question: ClaudeQuestion, chosen: [String], note: String?, tasks: TasksStore, toasts: ToastCenter) async {
        let answered = await settle(question) {
            try await client.postNoContent("/v1/questions/\(question.id)/answer", body: API.Answer(chosen: chosen, note: note))
        }
        guard answered, note == nil, let step = chosen.first.flatMap(question.step(for:)) else { return }
        toasts.show(step.outcome) { [weak self] in
            Task { await self?.reopen(question, tasks: tasks) }
        }
        await tasks.load()
    }

    private func reopen(_ question: ClaudeQuestion, tasks: TasksStore) async {
        let reopened = await change {
            try await client.postNoContent("/v1/questions/\(question.id)/reopen")
            withAnimation(.snappy) { questions.insert(question, at: 0) }
        }
        if reopened { await tasks.load() }
    }

    func skip(_ question: ClaudeQuestion) async {
        await settle(question) {
            try await client.postNoContent("/v1/questions/\(question.id)/skip")
        }
    }

    @discardableResult
    private func settle(_ question: ClaudeQuestion, _ send: () async throws -> Void) async -> Bool {
        await change {
            try await send()
            withAnimation(.snappy) { questions.removeAll { $0.id == question.id } }
        }
    }

    // MARK: - On your mind

    func ask(_ text: String) async -> Bool {
        await change {
            let asked: API.LookupAsked = try await client.post("/v1/lookups", body: API.LookupCreate(text: text))
            withAnimation(.snappy) {
                lookups.append(asked.lookup)
                earlierLookup = asked.earlier
            }
        }
    }

    func addToLife(_ text: String, toasts: ToastCenter, now: Date = Clock.now) async -> Bool {
        await change {
            try await client.postNoContent("/v1/memory/events", body: API.NewEvent(happenedOn: Clock.wakingDay(now), title: text, sensitivity: .private))
            toasts.show("Added to your timeline as private")
        }
    }

    /// The answer was opened. It stays where it is until it's closed. If this doesn't go through it's still marked as
    /// new, and nothing gets in the way of reading it.
    func see(_ lookup: Lookup) async {
        guard lookup.new else { return }
        loads.invalidate()
        guard let seen: Lookup = try? await client.patch("/v1/lookups/\(lookup.id)", body: API.LookupUpdate(seen: true)) else { return }
        put(seen)
        save()
    }

    func close(_ lookup: Lookup, toasts: ToastCenter) async -> Bool {
        guard await update(lookup, API.LookupUpdate(closed: true)) else { return false }
        toasts.show("Moved to earlier questions") { [weak self] in
            Task { await self?.reopen(lookup) }
        }
        return true
    }

    @discardableResult
    func reopen(_ lookup: Lookup) async -> Bool {
        await update(lookup, API.LookupUpdate(closed: false))
    }

    /// Three more nights for one that wasn't found.
    func keepLooking(_ lookup: Lookup) async -> Bool {
        await update(lookup, API.LookupUpdate(again: true))
    }

    func followUp(_ lookup: Lookup, text: String, toasts: ToastCenter) async -> Bool {
        await change {
            let updated: Lookup = try await client.post("/v1/lookups/\(lookup.id)/follow-up", body: API.LookupCreate(text: text))
            put(updated)
            toasts.show("Claude looks it up tonight")
        }
    }

    func makeTask(_ lookup: Lookup, toasts: ToastCenter) async -> Bool {
        await change {
            let made: API.LookupTask = try await client.post("/v1/lookups/\(lookup.id)/task")
            withAnimation(.snappy) {
                lookups.removeAll { $0.id == lookup.id }
                closedLookups += 1
            }
            toasts.show("\u{201C}\(made.taskTitle)\u{201D} is in your tasks")
        }
    }

    func earlierLookups(_ search: String) async throws -> API.ClosedLookups {
        let search = search.trimmingCharacters(in: .whitespacesAndNewlines)
        return try await client.get("/v1/lookups/closed", query: search.isEmpty ? [] : [URLQueryItem(name: "search", value: search)])
    }

    @discardableResult
    private func update(_ lookup: Lookup, _ change: API.LookupUpdate) async -> Bool {
        await self.change {
            put(try await client.patch("/v1/lookups/\(lookup.id)", body: change))
        }
    }

    /// Where it belongs now: in the list until it's closed.
    private func put(_ lookup: Lookup) {
        withAnimation(.snappy) {
            let index = lookups.firstIndex { $0.id == lookup.id }
            switch (index, lookup.state == .closed) {
            case (let index?, false): lookups[index] = lookup
            case (let index?, true):
                lookups.remove(at: index)
                closedLookups += 1
            case (nil, false):
                lookups.insert(lookup, at: 0)
                closedLookups = max(closedLookups - 1, 0)
            case (nil, true): break
            }
        }
    }

    // MARK: - Mood

    func mark(_ mood: Mood) async {
        await change {
            let entry: MoodEntry = try await client.post("/v1/moods", body: API.NewMood(mood: mood))
            withAnimation(.snappy) { moods.insert(entry, at: 0) }
        }
    }

    func explain(_ entry: MoodEntry, why: String) async {
        await change {
            let updated: MoodEntry = try await client.patch("/v1/moods/\(entry.id)", body: API.MoodUpdate(why: why))
            withAnimation(.snappy) { moods = moods.map { $0.id == updated.id ? updated : $0 } }
        }
    }

    func takeBack(_ entry: MoodEntry) async {
        await change {
            try await client.deleteNoContent("/v1/moods/\(entry.id)")
            withAnimation(.snappy) { moods.removeAll { $0.id == entry.id } }
        }
    }
}
