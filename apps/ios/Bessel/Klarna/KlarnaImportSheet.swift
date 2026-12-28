import SwiftUI
import WebKit

struct KlarnaImportSheet: View {
    @State private var klarna: KlarnaImport
    private let onImported: () -> Void

    @Environment(\.dismiss) private var dismiss

    init(logosSince: @escaping KlarnaImport.LogosSince, send: @escaping KlarnaImport.Send, onImported: @escaping () -> Void) {
        _klarna = State(initialValue: KlarnaImport(logosSince: logosSince, send: send))
        self.onImported = onImported
    }

    private var isDone: Bool {
        if case .done = klarna.phase { true } else { false }
    }

    var body: some View {
        NavigationStack {
            Group {
                if let webView = klarna.webView {
                    // Kept on screen, if covered, while it reads: iOS slows down a page nobody can see.
                    KlarnaPage(webView: webView)
                        .ignoresSafeArea(edges: .bottom)
                        .overlay {
                            if klarna.phase != .signingIn {
                                KlarnaImportProgress(phase: klarna.phase) {}
                                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                                    .background(Theme.background)
                            }
                        }
                } else {
                    KlarnaImportProgress(phase: klarna.phase) { Task { await klarna.sendAgain() } }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Theme.background)
            .navigationTitle("Klarna")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: isDone ? .confirmationAction : .cancellationAction) {
                    Button(isDone ? "Done" : "Cancel") { dismiss() }
                }
            }
        }
        .interactiveDismissDisabled(!isDone)
        .onAppear { klarna.start() }
        .onDisappear { klarna.close() }
        .onChange(of: isDone) { if isDone { onImported() } }
        .haptic(.success, trigger: isDone)
    }
}

/// Everything after the sign-in.
struct KlarnaImportProgress: View {
    let phase: KlarnaImport.Phase
    let onSendAgain: () -> Void

    var body: some View {
        switch phase {
        case .signingIn, .reading:
            ProgressView("Reading your purchases")
        case .sending:
            ProgressView("Adding them to Bessel")
        case let .done(result):
            KlarnaImportResult(result: result)
        case .unsent:
            VStack(spacing: 20) {
                EmptyState(emoji: "📡", title: "Bessel didn't get them", detail: "Your purchases are read. Try again and you won't need BankID.")
                Button("Try again", action: onSendAgain)
                    .font(.heading)
                    .buttonStyle(.borderedProminent)
            }
        case let .failed(reason):
            EmptyState(emoji: "🫧", title: "Nothing was imported", detail: reason)
        }
    }
}

private struct KlarnaImportResult: View {
    let result: API.KlarnaImportResponse

    private var title: String {
        switch result.created {
        case 0: "Nothing new to pay later"
        case 1: "1 new purchase"
        default: "\(result.created) new purchases"
        }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text(title)
                    .font(.lead)
                    .foregroundStyle(Theme.foreground)
                FactCard {
                    if let owed = result.owed {
                        FactRow(label: "Left to pay") { AmountText(minor: owed, currency: "SEK") }
                    }
                    if result.payments > 0 {
                        FactRow(label: "New payments") { Text(result.payments, format: .number) }
                    }
                    if result.updated > 0 {
                        FactRow(label: "Changed since last time") { Text(result.updated, format: .number) }
                    }
                }
                if let drift = result.drift, drift != 0 {
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 4) {
                            Text("Bessel and Klarna differ by")
                            AmountText(minor: abs(drift), currency: "SEK")
                        }
                        Text("A purchase or a payment is missing.")
                    }
                    .font(.note)
                    .foregroundStyle(Theme.warning)
                } else if result.drift != nil {
                    Text("The same as Klarna says.")
                        .font(.note)
                        .foregroundStyle(Theme.mutedForeground)
                }
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

private struct KlarnaPage: UIViewRepresentable {
    let webView: WKWebView

    func makeUIView(context _: Context) -> WKWebView { webView }
    func updateUIView(_: WKWebView, context _: Context) {}
}

struct KlarnaImportButton: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text("Import")
                .font(.label)
                .foregroundStyle(Theme.foreground)
                .padding(.horizontal, 14)
                .frame(height: 34)
                .background(Theme.fill, in: Capsule())
                .frame(minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Import from Klarna")
    }
}
