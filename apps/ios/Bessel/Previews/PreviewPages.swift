#if DEBUG
import SwiftUI

/// The app's pages with their data loaded from `PreviewAPI`, the way the app
/// loads it. Previews and snapshot tests both show these.
@MainActor
struct PreviewPages {
    private let state: PreviewState
    private let auth = AuthSession()
    private let services: AppServices
    private let toasts = ToastCenter()

    init(_ state: PreviewState) {
        Clock.stoppedAt = PreviewAPI.now(state)
        self.state = state
        auth.useStaticToken("preview")
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [PreviewAPI.self]
        let session = URLSession(configuration: configuration)
        let client = APIClient(
            auth: auth, session: session, uploadSession: session, baseURL: PreviewAPI.baseURL(state),
            retryPolicy: RetryPolicy(maxAttempts: 1, baseDelay: 0, maxRetryAfter: 0)
        )
        let account = "preview-\(UUID().uuidString)"
        let folder = FileManager.default.temporaryDirectory.appending(path: account)
        services = AppServices(
            client: client,
            account: account,
            outbox: DeleteOutbox(client: client, account: account, fileURL: folder.appending(path: "outbox.json")),
            cache: ResponseCache(account: account, root: folder)
        )
    }

    func today() async -> some View {
        let store = TodayStore(services: services)
        let tasks = TasksStore(services: services)
        if state != .loading {
            await store.load()
            await tasks.load()
            showLoadError(store.loadError ?? tasks.loadError)
        }
        return shell(TodayView(auth: auth, services: services, tasks: tasks, isActive: false, store: store) { _ in })
    }

    /// What costs to miss, with the first line opened.
    func costs() async -> some View {
        let store = TodayStore(services: services)
        await store.load()
        return VStack {
            if let briefing = store.briefing() {
                CostsCard(briefing: briefing, opened: briefing.items.first?.id, opener: { _ in {} }, onSettle: { _, _ in })
            }
            Spacer()
        }
        .padding(16)
        .background(Theme.background)
    }

    func preparedWork() async -> some View {
        let store = TodayStore(services: services)
        await store.load()
        return shell(PreparedWorkSheet(work: store.prepared[0], store: store) {})
    }

    /// The one the preview data gives `index`: answered, not found, waiting, or dealt with.
    func lookup(_ index: Int) async -> some View {
        let store = TodayStore(services: services)
        await store.load()
        return shell(LookupSheet(lookup: store.lookups[index], store: store) {})
    }

    func earlierLookups() async -> some View {
        let store = TodayStore(services: services)
        return shell(EarlierLookupsSheet(store: store, found: try? await store.earlierLookups("")) {})
    }

    func tasks(_ mode: TasksStore.Mode = .today) async -> some View {
        let store = TasksStore(services: services)
        store.mode = mode
        await store.load()
        showLoadError(store.loadError)
        return shell(TasksView(auth: auth, store: store, isActive: false))
    }

    func recipes() async -> some View {
        let store = RecipesStore(services: services)
        await store.load()
        showLoadError(store.loadError)
        return shell(NavigationStack {
            RecipesView(store: store, isActive: false, path: .constant([])) {}
                .navigationTitle("Recipes")
                .toolbarTitleDisplayMode(.inlineLarge)
        })
    }

    func contacts() async -> some View {
        let store = ContactsStore(services: services)
        if state != .loading {
            await store.load()
            showLoadError(store.loadError)
        }
        return shell(NavigationStack { ContactsView(store: store, isActive: false) {} })
    }

    func contact(_ id: UUID = PreviewData.anna) async -> some View {
        let store = ContactsStore(services: services)
        await store.load()
        if state != .personLoading, let person = store.people[id] { await store.loadDossier(person.id) }
        return shell(NavigationStack { ContactDetailView(store: store, contactID: id) })
    }

    func recipe() async -> some View {
        let store = RecipesStore(services: services)
        await store.load()
        return shell(NavigationStack { RecipeDetailView(store: store, recipeID: store.recipes[0].id) })
    }

    func taskForm() async -> some View {
        let store = TasksStore(services: services)
        await store.load()
        return shell(TaskFormView(store: store, task: store.open[0]))
    }

    /// A task with everything its notes can have.
    func taskNotes() async -> some View {
        let store = TasksStore(services: services)
        await store.load()
        var task = store.open[0]
        task.description = PreviewData.taskNotes
        return shell(TaskFormView(store: store, task: task))
    }

    /// The whole app, as someone signed in sees it.
    func tabs() async -> some View {
        await TodayStore(services: services).load()
        await TasksStore(services: services).load()
        return MainTabView(auth: auth, timelineImporter: TimelineImporter(), services: services)
    }

    func settings() -> some View { shell(ProfileView(auth: auth)) }

    /// The More tab on one of its pages. Which one is a setting, so only one can be on screen at a time.
    func more(_ section: MoreSection, _ money: MoneyPage = .accounts) async -> some View {
        UserDefaults.standard.set(section.rawValue, forKey: "more.section")
        UserDefaults.standard.set(money.rawValue, forKey: "money.page")
        // The tab makes its own stores, which start from what these leave in the cache.
        switch section {
        case .recipes: await RecipesStore(services: services).load()
        case .places: await PlacesStore(services: services).load()
        case .contacts: await ContactsStore(services: services).load()
        case .money:
            let store = MoneyStore(services: services)
            await store.loadOverview()
            await store.loadSummary()
            await store.loadInvestments()
            await store.loadCategoriesIfStale()
            await TransactionsStore(services: services).load(TransactionFilter(month: .current))
        }
        return shell(MoreView(auth: auth, services: services, isActive: false))
    }

    /// The first transaction the preview data has.
    func transaction() async -> some View {
        let money = await moneyWithCategories()
        let store = TransactionsStore(services: services)
        await store.load(TransactionFilter(month: .current))
        return shell(TransactionDetailView(store: store, money: money, transactionID: store.transactions[0].id) { _ in })
    }

    func categories() async -> some View {
        let money = await moneyWithCategories()
        return shell(CategoryPicker(categories: money.categories, selected: money.categories[0].id) { _ in })
    }

    private func moneyWithCategories() async -> MoneyStore {
        let money = MoneyStore(services: services)
        await money.loadOverview()
        await money.loadCategoriesIfStale()
        return money
    }

    /// The Health tab on one of its halves, one at a time like `more`.
    func health(_ section: HealthSection) async -> some View {
        UserDefaults.standard.set(section.rawValue, forKey: "health.section")
        WorkoutSyncAnchor.lastSyncedAt = .now
        await HealthStore(client: services.client, cache: services.cache).load()
        await GymStore(services: services).load()
        return shell(HealthView(auth: auth, services: services, isActive: false))
    }

    func calendar() async -> some View {
        await CalendarStore(services: services).load()
        return shell(CalendarView(auth: auth, services: services, isActive: false))
    }

    /// What the tabs put around every page.
    private func shell(_ page: some View) -> some View {
        page
            .environment(toasts)
            .overlay(alignment: .bottom) { ToastOverlay(center: toasts).padding(.bottom, 134) }
    }

    private func showLoadError(_ message: String?) {
        guard let message else { return }
        toasts.showQuietly(message, actionTitle: "Retry") {}
    }
}

/// Loads a page before showing it, in dark mode like the snapshots.
struct PreviewPage<Page: View>: View {
    let load: () async -> Page

    @State private var page: Page?

    var body: some View {
        Group {
            if let page {
                page
            } else {
                Color.clear.task { page = await load() }
            }
        }
        .preferredColorScheme(.dark)
    }
}

/// Facts with their labels: short, too long for one line, and in a colour.
struct FactGallery: View {
    var body: some View {
        FactCard {
            FactRow(label: "Account") { Text("Everyday") }
            FactRow(label: "From the bank") { Text("EXAMPLE SUPERMARKET CENTRAL STATION LOWER LEVEL 0042") }
            FactRow(label: "Category") { Text("Groceries").foregroundStyle(Theme.positive) }
        }
        .padding(16)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Theme.background)
    }
}

/// The shared parts in each of their looks.
struct ComponentGallery: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            group("Text") {
                HStack(alignment: .top, spacing: 40) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Display").font(.display)
                        Text("Lead").font(.lead)
                        Text("Heading").font(.heading)
                    }
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Reading").font(.reading)
                        Text("Fact").font(.fact)
                        Text("Label").font(.label)
                        Text("Support").font(.support).foregroundStyle(Theme.mutedForeground)
                        Text("Note").font(.note).foregroundStyle(Theme.mutedForeground)
                    }
                }
                .foregroundStyle(Theme.foreground)
            }
            group("Chips") {
                ChipRow(spacing: 6) {
                    Chip(text: "Family", hue: PastelHue.forName("Family"))
                    Chip(text: "fri", hue: 32, systemImage: "calendar")
                    Chip(text: "Add a tag", hue: 235, systemImage: "plus", isSelected: false)
                }
                ChipRow {
                    FilterPill(title: "All", isSelected: true) {}
                    FilterPill(title: "Desserts", isSelected: false) {}
                    FilterPill(title: "A category with a long name", isSelected: false) {}
                }
            }
            group("Buttons") {
                HStack {
                    Button("Done") {}.buttonStyle(PillButtonStyle(isProminent: true))
                    Button("Not needed") {}.buttonStyle(PillButtonStyle())
                    Button("Skip") {}.buttonStyle(QuietButtonStyle())
                }
                HStack {
                    Button("Done") {}.buttonStyle(PillButtonStyle(isProminent: true))
                    Button("Not needed") {}.buttonStyle(PillButtonStyle())
                    Button("Skip") {}.buttonStyle(QuietButtonStyle())
                }
                .disabled(true)
                HStack(spacing: 16) {
                    FloatingAddButton(label: "New task") {}
                    CheckCircle(isChecked: false)
                    CheckCircle(isChecked: true)
                    CheckCircle(isChecked: true, tint: Theme.positive)
                }
            }
            group("Banks") {
                HStack {
                    ForEach(["Avanza", "Klarna pay later", "Marginalen Bank", "Montrose", "Skandia", "Example Bank"], id: \.self) {
                        BankLogo(name: $0, logo: nil)
                    }
                }
            }
            group("Headings and cards") {
                SectionHeading(title: "Coming up", count: 3)
                Text("Something in a card.")
                    .foregroundStyle(Theme.foreground)
                    .card()
            }
            EmptyState(emoji: "📇", title: "No contacts yet", detail: "Connect your Google account in Calendar and the people in it show up here.")
        }
        .padding(16)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Theme.background)
    }

    private func group(_ title: String, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title).font(.heading).foregroundStyle(Theme.foreground)
            content()
        }
    }
}
#endif
