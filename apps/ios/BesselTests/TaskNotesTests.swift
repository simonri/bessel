import SwiftUI
import UIKit
import XCTest
@testable import Bessel

final class ImageMarkerTests: XCTestCase {
    func testMarkersAreReadAndWrittenLikeOnTheWeb() {
        let text = "a ![a|b.png|320|crop=10.5,0,50,25](attachment:a1) b"
        let marker = ImageMarker(id: "a1", name: "a|b.png", width: 320, crop: ImageCrop(x: 10.5, y: 0, width: 50, height: 25))
        XCTAssertEqual(ImageMarker.all(in: text).map(\.marker), [marker])
        XCTAssertEqual("a \(marker.text) b", text)
        let outside = ImageMarker.all(in: "![x|crop=80,0,50,50](attachment:a1)")[0].marker
        XCTAssertEqual(outside, ImageMarker(id: "a1", name: "x|crop=80,0,50,50"))
        XCTAssertEqual(ImageMarker.all(in: ImageMarker(id: "a", name: "shot [1].png").text).count, 1)
    }

    func testOneImageIsChangedAndAnotherTakenOut() {
        let text = "ett å ![a](attachment:1)\ntvå ![b](attachment:2) slut"
        let changed = ImageMarker.map(text) { marker in
            guard marker.id == "1" else { return nil }
            var marker = marker
            marker.id = "9"
            return marker
        }
        XCTAssertEqual(changed, "ett å ![a](attachment:9)\ntvå  slut")
    }

    func testAnImageGetsALineOfItsOwnAtTheCursor() {
        let image = ImageMarker(id: "1", name: "a")
        XCTAssertEqual(ImageMarker.insert(image, into: "one\ntwo", at: 3).text, "one\n![a](attachment:1)\n\ntwo")
        XCTAssertEqual(ImageMarker.insert(image, into: "one\n", at: nil).text, "one\n![a](attachment:1)\n")
        XCTAssertEqual(ImageMarker.insert(image, into: "", at: 40).text, "![a](attachment:1)\n")
    }

    func testACropStaysInsideTheImageAndNeverCloses() {
        let crop = ImageCrop(x: 20, y: 20, width: 40, height: 40)
        XCTAssertEqual(crop.dragged([.top, .left], by: -10, 5), ImageCrop(x: 10, y: 25, width: 50, height: 35))
        XCTAssertEqual(crop.dragged([], by: 500, -500), ImageCrop(x: 60, y: 0, width: 40, height: 40))
        XCTAssertEqual(crop.dragged([.bottom, .right], by: 500, 500), ImageCrop(x: 20, y: 20, width: 80, height: 80))
        XCTAssertEqual(crop.dragged(.left, by: 500, 0), ImageCrop(x: 55, y: 20, width: 5, height: 40))
        XCTAssertNil(ImageCrop.whole.meaningful)
    }
}

final class NotesTextTests: XCTestCase {
    private func marks(_ text: String) -> [NotesText.Mark] { NotesText(text).pieces.compactMap(\.mark) }
    private func style(of word: String, in text: String) -> NotesText.Style? { NotesText(text).pieces.first { $0.mark == nil && $0.source.contains(word) }?.style }

    func testWhatIsWrittenIsNeverChanged() {
        let texts = [
            "", "\n", "- a\n\n* b\r\n+ c", "  - [x] å 👩‍👩‍👧 \n\t- [ ] b", "**a *b* c** ~~d~~ _e_ `*f*`", "** a** * b *c", "```\n- **a**\n", "[a](b) [c](https://d.se/e_f_g) _h",
            "![a](attachment:1)![b|80](attachment:2)", "#a\n# b\n#### c", "> - a\n>b", "a_b_c 2*3*4 https://x.se/_a_/**b**", "1. a\n2) b", "**a [b** c](https://d.se)", PreviewNotes.text,
        ]
        for text in texts {
            let notes = NotesText(text)
            XCTAssertEqual(notes.source, text)
            for offset in 0...(text as NSString).length {
                let place = notes.place(offset)
                XCTAssertEqual(notes.place(notes.sourceOffset(place)), place, "\(offset) in \(text)")
            }
        }
    }

    func testListsAndHeadingsHaveTheirMarks() {
        XCTAssertEqual(marks("- a\n  * b\n- [x] c\n- [ ] d"), [.bullet(level: 0), .bullet(level: 1), .checkbox(isDone: true, level: 0), .checkbox(isDone: false, level: 0)])
        XCTAssertEqual(marks("-a\n-\n#a\n>a\n1. a"), [])
        XCTAssertEqual(style(of: "a", in: "# a"), .heading)
        XCTAssertEqual(style(of: "a", in: "> a"), .quote)
    }

    func testWordsLookTheWayTheyAreMarked() {
        XCTAssertEqual(style(of: "b", in: "a **b** c"), .bold)
        XCTAssertEqual(style(of: "c", in: "a **b** c"), [])
        XCTAssertEqual(style(of: "b", in: "**a *b* c**"), [.bold, .italic])
        XCTAssertEqual(style(of: "a", in: "~~a~~"), .struck)
        XCTAssertEqual(style(of: "a", in: "`**a**`"), .code)
        XCTAssertEqual(style(of: "b", in: "[b](https://a.se/x_y_z)"), .link)
        for plain in ["a_b_c", "2*3*4", "** a **", "https://x.se/_a_/b", "[a](b)", "**a"] { XCTAssertEqual(marks(plain), [], plain) }
    }

    func testReturnGoesOnWithAListAndEndsAnEmptyOne() {
        func newLine(_ text: String) -> String? {
            NotesText.newLine(in: text.replacing("|", with: ""), at: NSRange(location: (text as NSString).range(of: "|").location, length: 0))
                .map { result in (result.text as NSString).replacingCharacters(in: NSRange(location: result.caret, length: 0), with: "|") }
        }
        XCTAssertEqual(newLine("- a|b"), "- a\n- |b")
        XCTAssertEqual(newLine("  - [x] a|"), "  - [x] a\n  - [ ] |")
        XCTAssertEqual(newLine("9. a|"), "9. a\n10. |")
        XCTAssertEqual(newLine("- a\n- |\nb"), "- a\n|\nb")
        XCTAssertNil(newLine("a|"))
        XCTAssertNil(newLine("|- a"))
    }

    func testTickingChangesOnlyThatBox() {
        let text = "- [ ] a [ ]\n- [x] b"
        XCTAssertEqual(NotesText.toggled(text, at: 0), "- [x] a [ ]\n- [x] b")
        XCTAssertEqual(NotesText.toggled(text, at: 12), "- [ ] a [ ]\n- [ ] b")
    }
}

private enum PreviewNotes {
    static let text = "# A\n- b **c**\n![wall.png|160|crop=0,0,50,100](attachment:x)\n"
}

@MainActor
final class NotesTextViewTests: XCTestCase {
    private var window: UIWindow!
    private var view: NotesTextView!
    private var written = ""
    private var opened: [String] = []

    override func setUp() async throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        window = UIWindow(windowScene: scene)
        window.rootViewController = UIViewController()
        window.makeKeyAndVisible()
        view = NotesTextView()
        view.frame = CGRect(x: 0, y: 100, width: 320, height: 400)
        view.onChange = { [unowned self] in written = $0 }
        view.onOpenImage = { [unowned self] in opened.append($0) }
        window.rootViewController?.view.addSubview(view)
    }

    override func tearDown() async throws {
        window.isHidden = true
        window = nil
        view = nil
    }

    private func start(_ text: String) {
        view.show(text, caret: nil, images: 0, isDark: true)
        view.becomeFirstResponder()
        view.selectedRange = NSRange(location: view.textStorage.length, length: 0)
        view.layoutIfNeeded()
    }

    private func type(_ text: String) {
        for letter in text {
            if letter == "\n", view.delegate?.textView?(view, shouldChangeTextIn: view.selectedRange, replacementText: "\n") == false { continue }
            view.insertText(String(letter))
        }
    }

    private var marks: Int { view.text.count { $0 == "\u{FFFC}" } }

    func testADashAndASpaceIsABulletAndStaysOneWhileYouWrite() {
        start("")
        type("-")
        XCTAssertEqual(view.text, "-")
        type(" milk")
        XCTAssertEqual(view.text, "\u{FFFC}milk")
        XCTAssertEqual(written, "- milk")
        type("\neggs\n\nafter")
        XCTAssertEqual(written, "- milk\n- eggs\nafter")
        XCTAssertEqual(marks, 2)
    }

    func testDeletingTheBulletLeavesTheWords() {
        start("- milk")
        view.selectedRange = NSRange(location: 1, length: 0)
        view.deleteBackward()
        XCTAssertEqual(written, "milk")
    }

    func testBoldTurnsBoldWhenItIsClosedAndGoesOnPlain() throws {
        start("")
        type("a **b** c")
        XCTAssertEqual(written, "a **b** c")
        XCTAssertEqual(view.text, "a \u{FFFC}b\u{FFFC} c")
        let font = { try XCTUnwrap(self.view.textStorage.attribute(.font, at: $0, effectiveRange: nil) as? UIFont) }
        XCTAssertNotEqual(try font(3).fontName, try font(0).fontName)
        XCTAssertEqual(try font(6).fontName, try font(0).fontName)
    }

    func testWritingInTheMiddleKeepsTheCursorThere() {
        start("- one\n- **two** three")
        view.selectedRange = NSRange(location: 3, length: 0)
        type("XY")
        XCTAssertEqual(written, "- onXYe\n- **two** three")
        XCTAssertEqual(view.selectedRange.location, 5)
    }

    func testImagesAndCheckboxesCanBePressed() throws {
        view.image = { _ in .image(UIImage(data: PreviewData.picture)!) }
        start("- [ ] a\n![b](attachment:x)\n")
        let buttons = view.subviews.compactMap { $0 as? UIButton }
        XCTAssertEqual(buttons.map(\.accessibilityLabel), ["Not done", "Image b"])
        XCTAssertEqual(buttons[1].frame.width, 320, accuracy: 1)
        XCTAssertEqual(buttons[1].frame.height, 160, accuracy: 4)
        buttons[1].sendActions(for: .primaryActionTriggered)
        XCTAssertEqual(opened, ["x"])
        buttons[0].sendActions(for: .primaryActionTriggered)
        XCTAssertEqual(written, "- [x] a\n![b](attachment:x)\n")
    }

    func testTheNotesGrowInTheFormWhileYouWrite() async throws {
        window.rootViewController = UIHostingController(rootView: await PreviewPages(.normal).taskForm())
        window.layoutIfNeeded()
        try await Task.sleep(for: .milliseconds(300))
        func find(_ view: UIView) -> NotesTextView? { view as? NotesTextView ?? view.subviews.lazy.compactMap(find).first }
        let notes = try XCTUnwrap(find(try XCTUnwrap(window.rootViewController?.view)))
        let height = notes.frame.height
        notes.becomeFirstResponder()
        notes.insertText("- one")
        for line in ["two", "three", "four"] {
            _ = notes.delegate?.textView?(notes, shouldChangeTextIn: notes.selectedRange, replacementText: "\n")
            notes.insertText(line)
        }
        try await Task.sleep(for: .milliseconds(300))
        window.layoutIfNeeded()
        XCTAssertEqual(notes.source, "- one\n- two\n- three\n- four")
        XCTAssertGreaterThan(notes.frame.height, height + 40)
        XCTAssertGreaterThanOrEqual(notes.frame.height, notes.contentSize.height - 1)
    }

    func testCopyGivesWhatIsWritten() {
        start("- **a** b")
        view.selectAll(nil)
        view.copy(nil)
        XCTAssertEqual(UIPasteboard.general.string, "- **a** b")
    }
}

@MainActor
final class TaskImagesTests: XCTestCase {
    private let task = UUID()
    private let saved = UUID().uuidString.lowercased()

    override func setUp() { MockURLProtocol.reset() }

    private func respond(_ status: Int = 201) {
        let answer = #"{"id":"\#(saved)","created_at":"2026-01-01T00:00:00Z","modified_at":null,"task_id":"\#(task)","filename":"image.png","content_type":"image/png","size_bytes":1}"#
        MockURLProtocol.responder = { request in request.httpMethod == "POST" ? (status, [:], Data(answer.utf8)) : (204, [:], Data()) }
    }

    private func deleted() async throws -> [String] {
        try await Task.sleep(for: .milliseconds(100))
        return MockURLProtocol.requests.filter { $0.httpMethod == "DELETE" }.compactMap { $0.url?.lastPathComponent }.sorted()
    }

    func testAnImageIsShownAtOnceAndGetsItsIDWhenItIsSent() async throws {
        respond()
        let images = TaskImages(client: makeTestClient(), taskID: task)
        var uploaded: [String?] = []
        images.onUploaded = { uploaded += [$0, $1] }
        let added = await images.add(PreviewData.picture)
        let marker = try XCTUnwrap(added)
        XCTAssertTrue(marker.isPending)
        XCTAssertNotNil(images.shown[marker.id])
        await images.settled()
        XCTAssertEqual(uploaded, [marker.id, saved])
        XCTAssertEqual(MockURLProtocol.requests.first?.url?.path(), "/v1/tasks/\(task.uuidString.lowercased())/attachments")
    }

    func testSeveralImagesAllGetTheirIDsInTheNotes() async throws {
        respond()
        let images = TaskImages(client: makeTestClient(), taskID: task)
        var text = ""
        images.onUploaded = { pending, id in
            text = ImageMarker.map(text) { marker in
                var marker = marker
                if marker.id == pending { marker.id = id ?? "" }
                return marker
            }
        }
        for _ in 0..<3 {
            await images.add(PreviewData.picture) { text = ImageMarker.insert($0, into: text, at: nil).text }
            try await Task.sleep(for: .milliseconds(50))
        }
        await images.settled()
        XCTAssertEqual(ImageMarker.all(in: text).map(\.marker.id), [saved, saved, saved])
    }

    func testAFailedUploadIsSaid() async throws {
        respond(400)
        let images = TaskImages(client: makeTestClient(), taskID: task)
        var failed = false
        images.onUploaded = { failed = $1 == nil }
        _ = await images.add(PreviewData.picture)
        await images.settled()
        XCTAssertTrue(failed)
        let text = await images.add(Data("not an image".utf8))
        XCTAssertNil(text)
    }

    func testSavingDeletesOnlyWhatIsNoLongerThere() async throws {
        respond()
        let kept = UUID().uuidString.lowercased(), removed = UUID().uuidString.lowercased()
        let images = TaskImages(client: makeTestClient(), taskID: task)
        _ = await images.add(PreviewData.picture)
        await images.settled()
        images.close(before: [kept, removed], kept: [kept, saved])
        images.close(before: [], kept: nil)
        let gone = try await deleted()
        XCTAssertEqual(gone, [removed])
    }

    func testCancellingDeletesOnlyWhatWasAdded() async throws {
        respond()
        let images = TaskImages(client: makeTestClient(), taskID: task)
        _ = await images.add(PreviewData.picture)
        images.close(before: [], kept: nil)
        await images.settled()
        let gone = try await deleted()
        XCTAssertEqual(gone, [saved])
    }

    func testNothingIsDeletedWhileTheNotesMayHaveBeenSaved() async throws {
        respond()
        let images = TaskImages(client: makeTestClient(), taskID: task)
        _ = await images.add(PreviewData.picture)
        await images.settled()
        images.mayBeSaved = true
        images.close(before: [], kept: nil)
        let gone = try await deleted()
        XCTAssertEqual(gone, [])
    }

    func testAPhotoIsSentAsAnImageEveryBrowserCanShow() throws {
        let image = try XCTUnwrap(UIImage(data: PreviewData.picture))
        let (heic, type) = TaskImages.fileToSend(try XCTUnwrap(image.heicData()))
        XCTAssertEqual(type, "image/jpeg")
        XCTAssertEqual(heic?.starts(with: [0xFF, 0xD8, 0xFF]), true)
        XCTAssertEqual(TaskImages.fileToSend(PreviewData.picture).0, PreviewData.picture)
    }
}
