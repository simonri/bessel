import SwiftUI
import WebKit

/// One import from Klarna: the user signs in on Klarna's own page, the page reads their
/// purchases, and everything about the sign-in is gone before they're sent to Bessel.
@MainActor
@Observable
final class KlarnaImport: NSObject {
    typealias Send = (KlarnaAnswers) async throws -> API.KlarnaImportResponse
    typealias LogosSince = () async -> Date?

    enum Phase: Equatable {
        case signingIn, reading, sending
        case done(API.KlarnaImportResponse)
        /// Read, but not received: it can be sent again without another sign-in.
        case unsent
        case failed(String)
    }

    private(set) var phase: Phase = .signingIn
    private(set) var webView: WKWebView?

    @ObservationIgnored private let logosSince: LogosSince
    @ObservationIgnored private let send: Send
    @ObservationIgnored private var answers = KlarnaAnswers()
    @ObservationIgnored private var timeout: Task<Void, Never>?
    @ObservationIgnored private var hasNewToken = false
    @ObservationIgnored private var retries = 3

    private static let limit: Duration = .seconds(600)
    private static let changed = "Klarna has changed how it lists purchases, and Bessel can't read it until it's been updated."

    init(logosSince: @escaping LogosSince, send: @escaping Send) {
        self.logosSince = logosSince
        self.send = send
    }

    func start() {
        guard webView == nil, phase == .signingIn else { return }
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.userContentController.addUserScript(
            WKUserScript(source: KlarnaScript.source, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .page)
        )
        configuration.userContentController.add(self, contentWorld: .page, name: KlarnaScript.signedIn)
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        self.webView = webView
        webView.load(URLRequest(url: KlarnaAddress.signIn))
        timeout = Task { [weak self] in
            try? await Task.sleep(for: Self.limit, clock: .continuous)
            guard !Task.isCancelled else { return }
            self?.fail("The sign-in took too long, so it was closed.")
        }
    }

    /// Forgets the sign-in, however far it got.
    func close() {
        timeout?.cancel()
        guard let webView else { return }
        self.webView = nil
        webView.stopLoading()
        webView.navigationDelegate = nil
        webView.uiDelegate = nil
        let controller = webView.configuration.userContentController
        controller.removeAllUserScripts()
        controller.removeAllScriptMessageHandlers()
        let store = webView.configuration.websiteDataStore
        Task { await store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast) }
    }

    func deliver(_ answers: KlarnaAnswers) async {
        self.answers = answers
        await sendAgain()
    }

    func sendAgain() async {
        guard phase != .sending else { return }
        phase = .sending
        do {
            phase = .done(try await send(answers))
            answers = KlarnaAnswers()
        } catch let error as APIError where error.statusCode == 400 || error.statusCode == 422 {
            answers = KlarnaAnswers()
            phase = .failed(Self.changed)
        } catch {
            phase = .unsent
        }
    }

    private func fail(_ reason: String) {
        close()
        phase = .failed(reason)
    }

    private func read() async {
        guard let webView, phase == .signingIn else { return }
        phase = .reading
        hasNewToken = false
        do {
            let found = try await KlarnaAnswers.read(logosSince: logosSince) { try await self.answer($0, next: $1, from: webView) }
            // Closed by hand in the meantime.
            guard self.webView != nil else { return }
            close()
            await deliver(found)
        } catch is KlarnaAnswers.Unreadable {
            guard self.webView != nil else { return }
            fail(Self.changed)
        } catch let Refused.status(status) where status == 401 || status == 403 {
            // Asked with a token from before the sign-in: the page's next one tries again.
            guard self.webView != nil else { return }
            phase = .signingIn
            if hasNewToken { await read() }
        } catch {
            // The page went on to another one in the middle of it.
            guard self.webView != nil else { return }
            guard retries > 0 else { return fail("Klarna's purchases couldn't be read.") }
            retries -= 1
            phase = .signingIn
            try? await Task.sleep(for: .seconds(2))
            await read()
        }
    }

    private enum Refused: Error { case status(Int) }

    private func answer(_ what: String, next: Any, from webView: WKWebView) async throws -> Data {
        let result = try await webView.callAsyncJavaScript(
            "return await window.besselRead(what, next)", arguments: ["what": what, "next": next], in: nil, contentWorld: .page
        ) as? [String: Any]
        guard let status = (result?["status"] as? NSNumber)?.intValue, status == 200, let body = result?["body"] as? String
        else { throw Refused.status((result?["status"] as? NSNumber)?.intValue ?? 0) }
        return Data(body.utf8)
    }

    /// Whether the page may go there; BankID's links are opened on the way.
    private func allows(_ url: URL, isMainFrame: Bool) -> Bool {
        switch KlarnaAddress.decide(url, isMainFrame: isMainFrame) {
        case .stay:
            return true
        case .bankID:
            // Its web address may only open the app: never a page in Safari.
            UIApplication.shared.open(url, options: url.scheme == "https" ? [.universalLinksOnly: true] : [:])
            return false
        case .stop:
            return false
        }
    }
}

extension KlarnaImport: WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    func webView(_: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        // A new window has no frame yet: `createWebViewWith` decides.
        guard let url = action.request.url, let frame = action.targetFrame else { return .allow }
        return allows(url, isMainFrame: frame.isMainFrame) ? .allow : .cancel
    }

    func webView(
        _ webView: WKWebView, createWebViewWith _: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures _: WKWindowFeatures
    ) -> WKWebView? {
        if let url = action.request.url, allows(url, isMainFrame: true) { webView.load(action.request) }
        return nil
    }

    func webViewWebContentProcessDidTerminate(_: WKWebView) {
        fail("Klarna's page was closed while you were away.")
    }

    func userContentController(_: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.host == KlarnaAddress.signIn.host() else { return }
        hasNewToken = true
        guard phase == .signingIn else { return }
        Task { await read() }
    }
}
