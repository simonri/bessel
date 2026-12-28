import SwiftUI

/// Claude's own to-do list: a question, something to do or a complaint, taken in the night. Each one says
/// what came of it, and stays until it's ticked off.
struct LookupsSection: View {
    let title: String
    let store: TodayStore
    /// The ones that aren't elsewhere on the page.
    let lookups: [Lookup]
    let onOpen: (Lookup) -> Void
    /// Nil where they would only be in the way.
    let onEarlier: (() -> Void)?

    @State private var text = ""
    @State private var isSending = false
    @State private var showsAll = false
    @FocusState private var isFocused: Bool

    private static let placeholder = "A question, something to do, or what annoys you"
    private static let shownAtFirst = 3
    private var trimmed: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// New answers are never behind "Show all".
    private var shown: [Lookup] {
        showsAll ? lookups : Array(lookups.prefix(max(Self.shownAtFirst, lookups.count(where: \.new))))
    }

    var body: some View {
        TodaySection(title) {
            VStack(alignment: .leading, spacing: 12) {
                ZStack(alignment: .topLeading) {
                    // A field cuts its own placeholder after one line.
                    if text.isEmpty {
                        Text(Self.placeholder)
                            .foregroundStyle(Color(uiColor: .placeholderText))
                            .accessibilityHidden(true)
                    }
                    TextField("", text: $text, axis: .vertical)
                        .lineLimit(1...5)
                        .focused($isFocused)
                        .accessibilityLabel(Self.placeholder)
                }
                if !trimmed.isEmpty {
                    Button("Hand over") { send { await store.ask(trimmed) } }
                        .buttonStyle(PillButtonStyle(isProminent: true))
                }
            }
            .card()
            // The card is the field, so all of it is.
            .contentShape(Rectangle())
            .onTapGesture { isFocused = true }
            .disabled(isSending)
            if store.earlierLookup != nil || !shown.isEmpty {
                VStack(alignment: .leading, spacing: 0) {
                    if let earlier = store.earlierLookup {
                        Button {
                            store.earlierLookup = nil
                            onOpen(earlier)
                        } label: {
                            ReadyRow(title: "You left something like this before", detail: earlier.question)
                        }
                        if !shown.isEmpty { Divider().overlay(Theme.border) }
                    }
                    ForEach(shown) { lookup in
                        LookupRow(lookup: lookup, store: store) { onOpen(lookup) }
                        if lookup.id != shown.last?.id { Divider().overlay(Theme.border) }
                    }
                }
                .buttonStyle(.plain)
                .padding(.vertical, -8)
                .card()
                .disabled(isSending)
            }
            if shown.count < lookups.count {
                Button("Show all \(lookups.count)") { withAnimation(.snappy) { showsAll = true } }
                    .buttonStyle(QuietButtonStyle())
                    .padding(.leading, -6)
            }
            if onEarlier != nil, store.hasLookups, store.lookups.isEmpty {
                Text("Claude takes it tonight and answers here. Like \u{201C}When does my phone plan\u{2019}s low price end?\u{201D} or \u{201C}The morning report is too long.\u{201D}")
                    .font(.note)
                    .foregroundStyle(Theme.mutedForeground)
                    .padding(.horizontal, 4)
            }
            if let onEarlier, store.closedLookups > 0 {
                Button("Earlier", action: onEarlier)
                    .buttonStyle(QuietButtonStyle())
                    .padding(.leading, -6)
            }
        }
    }

    /// Keeps what was written until it went through.
    private func send(_ action: @escaping () async -> Bool) {
        guard !isSending else { return }
        isSending = true
        Task {
            if await action() {
                text = ""
                isFocused = false
            }
            isSending = false
            await store.loadIfStale()
        }
    }
}

/// Something to open and read, with a line on what's in it.
struct ReadyRow: View {
    let title: String
    let detail: String
    var badge: String?

    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                if let badge {
                    Text(badge)
                        .font(.label)
                        .foregroundStyle(Theme.primary)
                }
                Text(title)
                    .font(.reading)
                    .foregroundStyle(Theme.foreground)
                Text(detail)
                    .font(.note)
                    .foregroundStyle(Theme.mutedForeground)
                    .lineLimit(2)
            }
            .multilineTextAlignment(.leading)
            Spacer(minLength: 0)
            Image(systemName: "chevron.right")
                .font(.chevron)
                .foregroundStyle(Theme.faintForeground)
        }
        .padding(.vertical, 12)
        .contentShape(Rectangle())
    }
}

/// One thing left for Claude: ticked off where it is, or opened to read. What's still waiting has nothing to tick.
struct LookupRow: View {
    let lookup: Lookup
    let store: TodayStore
    let onOpen: () -> Void

    @State private var isTicked = false
    @Environment(ToastCenter.self) private var toasts

    var body: some View {
        HStack(spacing: 12) {
            if lookup.state == .waiting {
                CheckCircle(isChecked: false)
                    .hidden()
                    .overlay {
                        Image(systemName: "moon")
                            .font(.system(size: 17))
                            .foregroundStyle(Theme.faintForeground)
                    }
                    .accessibilityHidden(true)
            } else {
                Button(action: tick) {
                    CheckCircle(isChecked: isTicked)
                        .contentShape(Rectangle().inset(by: -10))
                }
                .haptic(.success, trigger: isTicked) { _, new in new }
                .accessibilityLabel("Done with \u{201C}\(lookup.question)\u{201D}")
            }
            Button(action: onOpen) {
                ReadyRow(title: lookup.question, detail: lookup.status, badge: lookup.badge)
            }
        }
        .buttonStyle(.plain)
    }

    /// It fills first, and then the row goes.
    private func tick() {
        guard !isTicked else { return }
        isTicked = true
        Task {
            try? await Task.sleep(for: .milliseconds(450))
            if await !store.close(lookup, toasts: toasts) { isTicked = false }
        }
    }
}

/// One thing left for Claude with everything said about it. It only goes away when it's closed here.
struct LookupSheet: View {
    let lookup: Lookup
    let store: TodayStore
    let onTask: () -> Void

    @State private var more = ""
    @State private var isSending = false
    @Environment(\.dismiss) private var dismiss
    @Environment(ToastCenter.self) private var toasts

    private static let day: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_GB")
        formatter.dateFormat = "d MMM"
        return formatter
    }()

    private var trimmed: String { more.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(lookup.question)
                            .font(.lead)
                            .foregroundStyle(Theme.foreground)
                        Text(subtitle)
                            .font(.support)
                            .foregroundStyle(Theme.mutedForeground)
                    }
                    ForEach(Array(lookup.entries.dropFirst().enumerated()), id: \.offset) { _, entry in
                        if entry.kind == .asked {
                            Text(entry.text)
                                .foregroundStyle(Theme.foreground)
                                .padding(.horizontal, 14)
                                .padding(.vertical, 10)
                                .background(Theme.fill, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                                .frame(maxWidth: .infinity, alignment: .trailing)
                        } else {
                            answer(entry)
                        }
                    }
                }
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Theme.background)
            .safeAreaInset(edge: .bottom) { actions }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button { dismiss() } label: { Image(systemName: "xmark") }
                        .accessibilityLabel("Close")
                }
            }
            .navigationBarTitleDisplayMode(.inline)
        }
        .disabled(isSending)
        .task { await store.see(lookup) }
        .alert("Something went wrong", isPresented: Binding(
            get: { store.errorMessage != nil },
            set: { if !$0 { store.errorMessage = nil } }
        )) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(store.errorMessage ?? "")
        }
    }

    private var subtitle: String {
        switch lookup.state {
        case .waiting: "Claude takes it tonight."
        case .stuck: "Looked for three nights in a row. Say where it might be, or let it go."
        default: "Left \(Self.day.string(from: lookup.createdAt))"
        }
    }

    private func answer(_ entry: API.LookupEntry) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text("\(entry.heading) \(Self.day.string(from: entry.at))")
                    .font(.note)
                    .foregroundStyle(Theme.mutedForeground)
                Text(entry.text)
                    .font(.reading)
                    .textSelection(.enabled)
            }
            if let details = entry.details, !details.isEmpty {
                MarkdownText(details).textSelection(.enabled)
            }
            ForEach(entry.tasks, id: \.taskId) { task in
                Label("In your tasks: \(task.title)", systemImage: "checkmark.circle")
                    .font(.support)
            }
            if let reminder = entry.reminder {
                Label("In your tasks for \(Self.day.string(from: reminder.due)): \(reminder.title)", systemImage: "bell")
                    .font(.support)
            }
            if let unsure = entry.unsure, !unsure.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Not certain").font(.label)
                    Text(unsure).font(.support)
                }
                .foregroundStyle(Theme.pastel(75))
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.pastelWash(75), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
            if !entry.sources.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(entry.sources, id: \.self) { source in
                        if let url = source.link {
                            Link(source.label, destination: url).tint(Theme.primary)
                        } else {
                            Text(source.label)
                        }
                    }
                }
                .font(.note)
                .foregroundStyle(Theme.mutedForeground)
            }
        }
        .foregroundStyle(Theme.foreground)
        .card()
    }

    private var actions: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                TextField(lookup.state == .stuck ? "It might be in…" : "Not quite? Say so, or ask more", text: $more, axis: .vertical)
                    .lineLimit(1...4)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
                    .background(Theme.fill, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                if !trimmed.isEmpty {
                    Button("Hand over") { send { await store.followUp(lookup, text: trimmed, toasts: toasts) } }
                        .buttonStyle(PillButtonStyle(isProminent: true))
                }
            }
            if trimmed.isEmpty {
                if lookup.state == .closed {
                    Button { send { await store.reopen(lookup) } } label: {
                        Text("Put back on Today").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(PillButtonStyle())
                } else {
                    Button { send { await store.close(lookup, toasts: toasts) } } label: {
                        Text(lookup.state == .answered ? "Done with this" : "Let it go").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(PillButtonStyle(isProminent: true))
                    HStack(spacing: 8) {
                        Button {
                            send {
                                guard await store.makeTask(lookup, toasts: toasts) else { return false }
                                onTask()
                                return true
                            }
                        } label: {
                            Text("Make it a task").frame(maxWidth: .infinity)
                        }
                        if lookup.state == .stuck {
                            Button { send { await store.keepLooking(lookup) } } label: {
                                Text("Keep looking").frame(maxWidth: .infinity)
                            }
                        }
                    }
                    .buttonStyle(PillButtonStyle())
                }
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.card)
    }

    /// Closes when it went through; otherwise the sheet stays, to try again.
    private func send(_ action: @escaping () async -> Bool) {
        isSending = true
        Task {
            if await action() { dismiss() }
            isSending = false
            await store.loadIfStale()
        }
    }
}

/// Everything that was closed, with its answer, found by any word in it.
struct EarlierLookupsSheet: View {
    let store: TodayStore
    let onTask: () -> Void

    @State private var search = ""
    @State private var found: API.ClosedLookups?
    @State private var failed = false
    @State private var opened: Lookup?
    @Environment(\.dismiss) private var dismiss

    init(store: TodayStore, found: API.ClosedLookups? = nil, onTask: @escaping () -> Void) {
        self.store = store
        self.onTask = onTask
        _found = State(initialValue: found)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    TextField("Search what you left and the answers", text: $search)
                        .autocorrectionDisabled()
                        .padding(.horizontal, 14)
                        .padding(.vertical, 12)
                        .background(Theme.fill, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    if let found, !found.items.isEmpty {
                        VStack(spacing: 0) {
                            ForEach(found.items) { lookup in
                                Button { opened = lookup } label: {
                                    ReadyRow(title: lookup.question, detail: lookup.latestAnswer?.text ?? "Never answered")
                                }
                                .buttonStyle(.plain)
                                if lookup.id != found.items.last?.id { Divider().overlay(Theme.border) }
                            }
                        }
                        .padding(.vertical, -8)
                        .card()
                        if found.totalCount > found.items.count {
                            note("\(found.totalCount - found.items.count) more. Search to find them.")
                        }
                    } else if failed {
                        note("Couldn't load them.")
                    } else if found != nil {
                        note(search.isEmpty ? "Nothing here yet." : "Nothing with those words.")
                    }
                }
                .padding(16)
            }
            .background(Theme.background)
            .navigationTitle("Earlier")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button { dismiss() } label: { Image(systemName: "xmark") }
                        .accessibilityLabel("Close")
                }
            }
        }
        .task(id: search) {
            if found != nil { try? await Task.sleep(for: .milliseconds(300)) }
            guard !Task.isCancelled else { return }
            await load()
        }
        .sheet(item: $opened, onDismiss: { Task { await load() } }) { lookup in
            LookupSheet(lookup: lookup, store: store, onTask: onTask)
        }
    }

    private func load() async {
        do {
            found = try await store.earlierLookups(search)
            failed = false
        } catch {
            if !error.isCancellation { failed = true }
        }
    }

    private func note(_ text: String) -> some View {
        Text(text)
            .font(.note)
            .foregroundStyle(Theme.mutedForeground)
            .padding(.horizontal, 4)
    }
}
