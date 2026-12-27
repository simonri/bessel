import SwiftUI

/// Counts which pages get opened, so what nobody uses can go. The web counts
/// its own (use-count-page-visits.ts).
enum PageVisits {
    /// Shorter than this is passing by, not using it.
    static let stays: Duration = .seconds(2)

    static func name(of tab: AppTab, health: HealthSection, more: MoreSection) -> String {
        switch tab {
        case .today, .tasks, .calendar: "ios-\(tab.rawValue)"
        case .health: "ios-\(health.rawValue)"
        case .more: "ios-\(more.rawValue)"
        }
    }

    /// Counts one stay, and again each new day it goes on. Runs until it's cancelled.
    static func count(_ page: String, client: APIClient, after stays: Duration = stays) async {
        while true {
            do { try await Task.sleep(for: stays) } catch { return }
            // Not worth bothering anyone with when it fails.
            try? await client.postNoContent("/v1/page-visits", body: API.NewVisit(page: page))
            let now = Date.now
            do { try await Task.sleep(for: .seconds(Clock.dayStarts(now, plus: 1).timeIntervalSince(now))) } catch { return }
        }
    }
}

extension View {
    /// Leaving the app ends the stay; pulling down Control Center doesn't.
    func countsVisits(to page: String, client: APIClient) -> some View {
        modifier(CountsVisits(page: page, client: client))
    }
}

private struct CountsVisits: ViewModifier {
    let page: String
    let client: APIClient

    @Environment(\.scenePhase) private var scenePhase

    func body(content: Content) -> some View {
        let shown = scenePhase == .background ? nil : page
        content.task(id: shown) {
            guard let shown else { return }
            await PageVisits.count(shown, client: client)
        }
    }
}
