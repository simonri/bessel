import SwiftUI

/// The address book A to Z, with birthdays and other dates coming up on top. `header` sits above the search, pinned.
struct ContactsView<Header: View>: View {
    @Bindable var store: ContactsStore
    let isActive: Bool
    @ViewBuilder let header: Header

    @State private var search = ""

    /// Few enough to take in at once don't need a heading per letter.
    private let fewContacts = 12

    private var isByLetter: Bool { search.isEmpty && store.contacts.count > fewContacts }

    private var sections: [ContactSection] {
        guard !isByLetter else { return store.sections }
        let shown = store.sections.flatMap(\.contacts).filter { search.isEmpty || $0.matches(search) }
        return shown.isEmpty ? [] : [ContactSection(letter: search.isEmpty ? "Everyone" : "Matches", contacts: shown)]
    }

    var body: some View {
        ScrollViewReader { proxy in
            list
                .overlay(alignment: .trailing) {
                    if showsIndex {
                        LetterIndex(letters: sections.map(\.letter)) { letter in
                            proxy.scrollTo(letter, anchor: .top)
                        }
                        .padding(.trailing, 4)
                        // Clear of the pinned header above and the tab bar below.
                        .padding(.top, 120)
                        .padding(.bottom, 100)
                    }
                }
        }
    }

    private var showsIndex: Bool { isByLetter && sections.count > 1 }

    private var list: some View {
        List {
            if store.hasLoaded {
                if search.isEmpty {
                    comingUp
                }
                if sections.isEmpty {
                    Section {
                        emptyState
                            .padding(.vertical, 40)
                            .listRowBackground(Color.clear)
                    }
                }
                ForEach(sections) { section in
                    Section {
                        ForEach(section.contacts) { contact in
                            NavigationLink(value: MoreRoute.contact(contact.id)) {
                                ContactRow(name: contact.displayName, photoURL: contact.photoUrl, detail: contact.subtitle)
                            }
                            .listRowBackground(Theme.card)
                            .listRowSeparatorTint(Theme.border)
                        }
                    } header: {
                        SectionHeading(title: section.letter)
                    }
                    .id(section.letter)
                }
                if search.isEmpty, !store.contacts.isEmpty {
                    syncFooter
                }
            }
        }
        // The letters get a strip of their own beside the cards.
        .pageList(trailing: showsIndex ? 36 : 16)
        .refreshable { await store.refresh() }
        .contentMargins(.top, 0, for: .scrollContent)
        .scrollDismissesKeyboard(.immediately)
        .stickyHeader {
            VStack(alignment: .leading, spacing: 12) {
                header
                searchField
            }
        }
        .background(Theme.background)
        .overlay {
            if !store.hasLoaded { ProgressView() }
        }
        .navigationTitle("Contacts")
        .toolbarTitleDisplayMode(.inlineLarge)
        .alert("Something went wrong", isPresented: errorBinding) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(store.errorMessage ?? "")
        }
        .refreshWhileVisible(isActive) { await store.loadIfStale() }
        .loadErrorToast($store.loadError, isActive: isActive) { await store.load() }
    }

    // MARK: - Coming up

    @ViewBuilder
    private var comingUp: some View {
        if let dates = store.reminders?.dates, !dates.isEmpty {
            Section {
                ForEach(dates, id: \.self) { reminder in
                    NavigationLink(value: MoreRoute.contact(reminder.contact.id)) {
                        ContactRow(
                            name: reminder.contact.displayName,
                            photoURL: reminder.contact.photoUrl,
                            detail: ContactText.comingUp(reminder),
                            emoji: emoji(for: reminder)
                        )
                    }
                    .listRowBackground(Theme.card)
                    .listRowSeparatorTint(Theme.border)
                }
            } header: {
                SectionHeading(title: "Coming up", count: dates.count)
            }
        }
    }

    private func emoji(for reminder: ContactDateReminder) -> String {
        guard reminder.label == ContactText.birthdayLabel else { return "📅" }
        return Calendar.current.isDate(reminder.on, inSameDayAs: Clock.now) ? "🎉" : "🎂"
    }

    // MARK: - Header and footer

    /// In the page rather than `.searchable`, whose bar sits flush under the title.
    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .foregroundStyle(Theme.mutedForeground)
            TextField("Search", text: $search)
                .submitLabel(.search)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
            if !search.isEmpty {
                Button {
                    search = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .foregroundStyle(Theme.faintForeground)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear search")
            }
        }
        .padding(.horizontal, 14)
        .frame(minHeight: 44)
        .background(Theme.fill, in: Capsule())
    }

    /// When Google last sent the address book over, under the list.
    private var syncFooter: some View {
        Section {
        } footer: {
            VStack(spacing: 4) {
                Text("\(store.contacts.count == 1 ? "1 contact" : "\(store.contacts.count) contacts") from Google")
                if let error = store.syncError {
                    Text(error)
                        .foregroundStyle(Theme.dueOverdue)
                } else if let syncedAt = store.syncedAt {
                    Text("Synced \(syncedAt.formatted(.relative(presentation: .named)))")
                }
            }
            .font(.footnote)
            .foregroundStyle(Theme.faintForeground)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
        }
    }

    @ViewBuilder
    private var emptyState: some View {
        if !store.hasContent {
            EmptyState(emoji: "📡", title: "Couldn't load your contacts", detail: "Pull down to try again.")
        } else if store.contacts.isEmpty {
            EmptyState(emoji: "📇", title: "No contacts yet", detail: "Connect your Google account in Calendar and the people in it show up here.")
        } else {
            EmptyState(emoji: "🔍", title: "No matches", detail: "Try a name, a company, a tag or part of a number.")
        }
    }

    private var errorBinding: Binding<Bool> {
        Binding(
            get: { store.errorMessage != nil },
            set: { if !$0 { store.errorMessage = nil } }
        )
    }
}

/// A person in a list: their photo or initials, their name, and one line under it.
private struct ContactRow: View {
    let name: String
    let photoURL: String?
    let detail: String?
    var emoji: String?

    @Environment(\.dynamicTypeSize) private var textSize

    private var lines: Int { textSize.isAccessibilitySize ? 3 : 1 }

    var body: some View {
        HStack(spacing: 12) {
            ContactAvatar(name: name, photoURL: photoURL, size: 40)
            VStack(alignment: .leading, spacing: 2) {
                Text(name.isEmpty ? "No name" : name)
                    .font(.body.weight(.semibold))
                    .foregroundStyle(Theme.foreground)
                    .lineLimit(lines)
                if let detail, !detail.isEmpty {
                    Text(detail)
                        .font(.subheadline)
                        .foregroundStyle(Theme.mutedForeground)
                        .lineLimit(lines)
                }
            }
            Spacer(minLength: 0)
            if let emoji {
                Text(emoji)
                    .font(.system(size: 20))
            }
        }
        .padding(.vertical, 2)
        .contentShape(Rectangle())
    }
}

/// The contact's Google photo, or their initials on a pastel picked from the name.
struct ContactAvatar: View {
    let name: String
    let photoURL: String?
    let size: CGFloat

    private var hue: Double { PastelHue.forName(name) }

    var body: some View {
        initials
            .overlay {
                if let url = photoURL.flatMap(URL.init(string:)) {
                    AsyncImage(url: url) { phase in
                        if let image = phase.image {
                            image
                                .resizable()
                                .scaledToFill()
                        }
                    }
                }
            }
            .frame(width: size, height: size)
            .clipShape(Circle())
            .accessibilityHidden(true)
    }

    private var initials: some View {
        Text(ContactText.initials(name))
            .font(.system(size: size * 0.38, weight: .semibold, design: .rounded))
            .foregroundStyle(Theme.pastel(hue))
            .frame(width: size, height: size)
            .background(Theme.pastelWash(hue, strength: 1.4), in: Circle())
    }
}
