import Foundation

/// Where Klarna's sign-in may go: its own pages here, BankID in its app, nothing else.
enum KlarnaAddress: Equatable {
    case stay
    case bankID
    case stop

    static let signIn = URL(string: "https://app.klarna.com/login")!
    static let pages: Set<String> = ["app.klarna.com", "login.klarna.com"]

    static func decide(_ url: URL, isMainFrame: Bool) -> KlarnaAddress {
        let scheme = url.scheme?.lowercased()
        let host = url.host()?.lowercased()
        if scheme == "bankid" { return .bankID }
        guard url.user() == nil, url.port == nil || url.port == 443 else { return .stop }
        if scheme == "https", host == "app.bankid.com" { return .bankID }
        if isMainFrame {
            return scheme == "https" && host.map(pages.contains) == true ? .stay : .stop
        }
        return scheme == "https" || ["about:blank", "about:srcdoc"].contains(url.absoluteString) ? .stay : .stop
    }
}
