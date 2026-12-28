import SwiftUI

enum AppTab: String, CaseIterable, Identifiable {
    case today
    case tasks
    case calendar
    case health
    case more

    var id: String { rawValue }

    var title: String {
        switch self {
        case .today: "Today"
        case .tasks: "Tasks"
        case .calendar: "Calendar"
        case .health: "Health"
        case .more: "More"
        }
    }

    var icon: String {
        switch self {
        case .today: "sun.max"
        case .tasks: "checkmark.circle"
        case .calendar: "calendar"
        case .health: "heart"
        case .more: "ellipsis.circle"
        }
    }
}

struct MainTabView: View {
    let auth: AuthSession
    let timelineImporter: TimelineImporter

    @State private var services: AppServices
    @State private var selection: AppTab = .today
    @State private var tasks: TasksStore
    @State private var toasts = ToastCenter()
    @AppStorage("more.section") private var moreSection: MoreSection = .recipes
    @AppStorage("health.section") private var healthSection: HealthSection = .health
    @Environment(\.scenePhase) private var scenePhase

    init(auth: AuthSession, timelineImporter: TimelineImporter, services: AppServices? = nil) {
        self.auth = auth
        self.timelineImporter = timelineImporter
        let services = services ?? AppServices(auth: auth)
        _services = State(initialValue: services)
        _tasks = State(initialValue: TasksStore(services: services))
    }

    private var page: String { PageVisits.name(of: selection, health: healthSection, more: moreSection) }

    var body: some View {
        TabView(selection: $selection.onReselect { ScrollToTop.onScreen() }) {
            TodayView(auth: auth, services: services, tasks: tasks, isActive: selection == .today) { selection = $0 }
                .tabItem { Label(AppTab.today.title, systemImage: AppTab.today.icon) }
                .tag(AppTab.today)
                .floatingTabBar()
            TasksView(auth: auth, store: tasks, isActive: selection == .tasks)
                .tabItem { Label(AppTab.tasks.title, systemImage: AppTab.tasks.icon) }
                .tag(AppTab.tasks)
                .floatingTabBar()
            CalendarView(auth: auth, services: services, isActive: selection == .calendar)
                .tabItem { Label(AppTab.calendar.title, systemImage: AppTab.calendar.icon) }
                .tag(AppTab.calendar)
                .floatingTabBar()
            HealthView(auth: auth, services: services, isActive: selection == .health)
                .tabItem { Label(AppTab.health.title, systemImage: AppTab.health.icon) }
                .tag(AppTab.health)
                .floatingTabBar()
            MoreView(auth: auth, services: services, isActive: selection == .more)
                .tabItem { Label(AppTab.more.title, systemImage: AppTab.more.icon) }
                .tag(AppTab.more)
                .floatingTabBar()
        }
        .environment(toasts)
        .overlay(alignment: .bottom) {
            // Above the floating + button, which it would otherwise cover.
            ToastOverlay(center: toasts)
                .padding(.bottom, 134)
        }
        .haptic(.selection, trigger: selection)
        .onChange(of: selection) {
            // An open composer on the tab you left shouldn't keep the keyboard up.
            UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        }
        .onAppear(perform: applyLaunchTab)
        .countsVisits(to: page, client: services.client)
        .task { await services.outbox.retry() }
        .task { timelineImporter.resumeLeftover() }
        .sheet(isPresented: Binding(
            get: { timelineImporter.file != nil },
            set: { if !$0 { timelineImporter.close() } }
        )) {
            TimelineImportSheet(importer: timelineImporter, client: services.client)
        }
        .onChange(of: scenePhase) { _, phase in
            switch phase {
            // Deletes waiting out Undo go now, while there's still time to send them.
            case .background:
                services.outbox.flushInBackground()
                HealthBackgroundSync.schedule()
            case .active: Task { await services.outbox.retry() }
            default: break
            }
        }
    }

    private func applyLaunchTab() {
        #if DEBUG
        if let raw = ProcessInfo.processInfo.environment["BESSEL_TAB"], let tab = AppTab(rawValue: raw) {
            selection = tab
        }
        #endif
    }
}

private extension View {
    /// Content runs all the way under the floating glass tab bar, with no
    /// solid bar background or darkening edge effect behind it.
    @ViewBuilder
    func floatingTabBar() -> some View {
        if #available(iOS 26.0, *) {
            toolbarBackgroundVisibility(.hidden, for: .tabBar)
                .scrollEdgeEffectHidden(true, for: .bottom)
        } else {
            toolbarBackground(.hidden, for: .tabBar)
        }
    }
}

/// The avatar as its own toolbar item. On iOS 26 it stands alone instead of
/// sitting inside the bar's glass bubble (a circle in a circle).
struct ProfileToolbarItem: ToolbarContent {
    let auth: AuthSession

    var body: some ToolbarContent {
        if #available(iOS 26.0, *) {
            ToolbarItem(placement: .topBarTrailing) {
                ProfileButton(auth: auth)
            }
            .sharedBackgroundVisibility(.hidden)
        } else {
            ToolbarItem(placement: .topBarTrailing) {
                ProfileButton(auth: auth)
            }
        }
    }
}

/// The round avatar in each tab's navigation bar; opens your profile.
struct ProfileButton: View {
    let auth: AuthSession

    @State private var showingProfile = false

    var body: some View {
        Button {
            showingProfile = true
        } label: {
            Text(initial)
                .font(.label)
                .foregroundStyle(Theme.pastel(PastelHue.forName(auth.userEmail ?? "")))
                .frame(width: 32, height: 32)
                .background(Theme.pastelWash(PastelHue.forName(auth.userEmail ?? ""), strength: 1.4), in: Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Profile")
        .sheet(isPresented: $showingProfile) {
            ProfileView(auth: auth)
        }
    }

    private var initial: String {
        auth.userEmail?.first.map { String($0).uppercased() } ?? "B"
    }
}
