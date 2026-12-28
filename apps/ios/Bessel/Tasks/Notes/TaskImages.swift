import SwiftUI
import UIKit

/// The images of one task while it's open: fetched, added, and tidied up after.
@MainActor
@Observable
final class TaskImages {
    enum Shown {
        case image(UIImage)
        case failed
    }

    private(set) var shown: [String: Shown] = [:]
    /// Changes whenever there's something new to draw.
    private(set) var version = 0

    /// An upload is done: the image it had until now, and the one it has, or nil when it failed.
    @ObservationIgnored var onUploaded: (String, String?) -> Void = { _, _ in }

    @ObservationIgnored private let client: APIClient
    @ObservationIgnored private let taskID: UUID
    @ObservationIgnored private var loading: Set<String> = []
    @ObservationIgnored private var uploads: [Task<Void, Never>] = []
    @ObservationIgnored private var added: Set<String> = []
    @ObservationIgnored private var isClosed = false

    private static let largestFile = 15 * 1024 * 1024
    private static let largestSide: CGFloat = 2400

    init(client: APIClient, taskID: UUID) {
        self.client = client
        self.taskID = taskID
    }

    private var path: String { "/v1/tasks/\(taskID.uuidString.lowercased())/attachments" }

    func load(_ ids: Set<String>) {
        for id in ids where shown[id] == nil && !loading.contains(id) && UUID(uuidString: id) != nil {
            loading.insert(id)
            Task { await fetch(id) }
        }
    }

    private func fetch(_ id: String) async {
        defer { loading.remove(id) }
        do {
            let data = try await client.getData("\(path)/\(id)/file")
            let image = await Self.readable(data)
            set(id, image.map(Shown.image) ?? .failed)
        } catch where error.isCancellation {
        } catch {
            set(id, .failed)
        }
    }

    private func set(_ id: String, _ image: Shown?) {
        shown[id] = image
        version += 1
    }

    // MARK: - Adding

    /// Shows the image at once and sends it. `place` puts it in the notes, before it can have been
    /// sent. Nil when it isn't an image.
    @discardableResult
    func add(_ data: Data, place: (ImageMarker) -> Void = { _ in }) async -> ImageMarker? {
        guard let image = await Self.readable(data) else { return nil }
        let (file, type) = Self.fileToSend(data)
        guard let file, file.count <= Self.largestFile else { return nil }
        let marker = ImageMarker(id: ImageMarker.pendingID(), name: "image.\(type == "image/jpeg" ? "jpg" : String(type.dropFirst(6)))")
        set(marker.id, .image(image))
        place(marker)
        uploads.append(Task { await send(file, type, as: marker, image) })
        return marker
    }

    private func send(_ file: Data, _ type: String, as marker: ImageMarker, _ image: UIImage) async {
        let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        let url = folder.appending(path: marker.name)
        defer { try? FileManager.default.removeItem(at: folder) }
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try file.write(to: url)
            let saved: API.TaskAttachmentSchema = try await client.upload(path, file: url, contentType: type)
            let id = saved.id.uuidString.lowercased()
            added.insert(id)
            set(id, .image(image))
            onUploaded(marker.id, id)
            if isClosed { delete([id]) }
        } catch {
            onUploaded(marker.id, nil)
        }
    }

    /// Every upload is done, so the text has no image that isn't saved.
    func settled() async {
        while !uploads.isEmpty { await uploads.removeFirst().value }
    }

    // MARK: - Closing

    /// The notes are on their way, or may have arrived without an answer, so what they name must stay.
    @ObservationIgnored var mayBeSaved = false

    /// Deletes what the task no longer has: `before` are the images it had when it was opened
    /// and `kept` the ones in what was saved. Nothing saved means only what was added is gone.
    func close(before: Set<String>, kept: Set<String>?) {
        guard !isClosed, kept != nil || !mayBeSaved else { return }
        isClosed = kept == nil
        delete(kept.map { before.union(added).subtracting($0) } ?? added)
        added = []
    }

    private func delete(_ ids: Set<String>) {
        for id in ids where UUID(uuidString: id) != nil {
            Task { [client, path] in try? await client.deleteNoContent("\(path)/\(id)") }
        }
    }

    // MARK: - Files

    private nonisolated static func readable(_ data: Data) async -> UIImage? {
        guard let image = UIImage(data: data) else { return nil }
        let size = CGSize(width: image.size.width * image.scale, height: image.size.height * image.scale)
        guard max(size.width, size.height) > largestSide else { return image }
        let part = largestSide / max(size.width, size.height)
        return await image.byPreparingThumbnail(ofSize: CGSize(width: size.width * part, height: size.height * part)) ?? image
    }

    /// As it is when every browser can show it, and as a JPEG when not: photos on an iPhone are HEIC.
    nonisolated static func fileToSend(_ data: Data) -> (Data?, String) {
        if data.count <= largestFile {
            if data.starts(with: [0xFF, 0xD8, 0xFF]) { return (data, "image/jpeg") }
            if data.starts(with: [0x89, 0x50, 0x4E, 0x47]) { return (data, "image/png") }
            if data.starts(with: Data("GIF8".utf8)) { return (data, "image/gif") }
        }
        return (UIImage(data: data)?.jpegData(compressionQuality: 0.85), "image/jpeg")
    }
}
