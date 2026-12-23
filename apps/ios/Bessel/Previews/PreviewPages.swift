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
        Clock.stoppedAt = PreviewData.now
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

    func preparedWork() async -> some View {
        let store = TodayStore(services: services)
        await store.load()
        return shell(PreparedWorkSheet(work: store.prepared[0], store: store) {})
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

/// Loads a page before showing it.
struct PreviewPage<Page: View>: View {
    let load: () async -> Page

    @State private var page: Page?

    var body: some View {
        if let page {
            page
        } else {
            Color.clear.task { page = await load() }
        }
    }
}

/// The shared parts in each of their looks.
struct ComponentGallery: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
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
            Text(title).font(.headline).foregroundStyle(Theme.foreground)
            content()
        }
    }
}
#endif
