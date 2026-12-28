#if DEBUG
import Foundation

/// The states a page is shown in, by its previews and its snapshot tests.
enum PreviewState: String, CaseIterable {
    case normal
    case empty
    case loading
    case error
    /// Long names, titles and notes, and more of everything.
    case long
    /// Today with its one thing done and a tired day.
    case done
    /// Today with something to write, and work prepared for it.
    case asks
    /// The first day, before there's anything at all.
    case firstDay = "first-day"
    /// Today in the evening, and with nothing left to do.
    case evening
    case eveningClear = "evening-clear"
    /// Today after midnight, and with the one thing still open.
    case night
    case nightOpen = "night-open"
    /// And on most nights, when little happened and nothing is planned.
    case nightQuiet = "night-quiet"
    /// A contact whose own part is still loading, or didn't load.
    case personLoading = "person-loading"
    case personError = "person-error"
}

/// Answers the app's requests with made-up data, so a page runs its own code
/// without a server. The host says which state to answer in, so previews in
/// different states can run side by side.
final class PreviewAPI: URLProtocol {
    enum Answer {
        case json(Any)
        case file(Data)
        case failure
        case never
    }

    static func now(_ state: PreviewState) -> Date {
        switch state {
        case .evening, .eveningClear: PreviewData.evening
        case .night, .nightOpen, .nightQuiet: PreviewData.night
        default: PreviewData.now
        }
    }

    static func baseURL(_ state: PreviewState) -> URL {
        URL(string: "https://\(state.rawValue).preview.test")!
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        guard let url = request.url, let state = url.host()?.split(separator: ".").first.flatMap({ PreviewState(rawValue: String($0)) }) else { return }
        switch PreviewData.answer(url, method: request.httpMethod ?? "GET", state: state) {
        case let .json(body): respond(200, body)
        case let .file(data): respond(200, data: data)
        case .failure: respond(500, ["detail": "Bessel can't be reached right now."])
        case .never: break
        }
    }

    override func stopLoading() {}

    private func respond(_ status: Int, _ body: Any) {
        guard let data = try? JSONSerialization.data(withJSONObject: body) else { return }
        respond(status, data: data)
    }

    private func respond(_ status: Int, data: Data) {
        guard let url = request.url,
              let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: nil)
        else { return }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: data)
        client?.urlProtocolDidFinishLoading(self)
    }
}
#endif
