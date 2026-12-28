import SwiftUI
import UIKit

/// Where the cursor last was in the written text, so an image goes there.
@MainActor
final class NotesCaret {
    var offset: Int?
}

/// A task's notes, edited where they're read: lists, headings and images look like
/// themselves all the time, and what's saved is still the plain text.
struct NotesEditor: UIViewRepresentable {
    @Binding var text: String
    let images: TaskImages
    /// Read by the page, so new images are drawn when they come.
    let version: Int
    let caret: NotesCaret
    let onOpenImage: (String) -> Void
    let onPasteImages: ([UIImage]) -> Void

    func makeUIView(context _: Context) -> NotesTextView { NotesTextView() }

    func updateUIView(_ view: NotesTextView, context: Context) {
        view.image = { images.shown[$0] }
        view.onChange = { text = $0 }
        view.onCaret = { caret.offset = $0 }
        view.onOpenImage = onOpenImage
        view.onPasteImages = onPasteImages
        view.show(text, caret: caret.offset, images: version, isDark: context.environment.colorScheme == .dark)
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: NotesTextView, context _: Context) -> CGSize? {
        guard let width = proposal.width, width > 0, width < .infinity else { return nil }
        return CGSize(width: width, height: ceil(uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height))
    }
}

/// One mark of the notes, taking one place in the text view.
final class NotesMark: NSTextAttachment {
    let mark: NotesText.Mark
    let source: String
    fileprivate var drawing: UIImage?
    fileprivate var isFailed = false

    init(_ mark: NotesText.Mark, source: String) {
        self.mark = mark
        self.source = source
        super.init(data: nil, ofType: nil)
        image = UIImage()
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) { fatalError() }

    static let indent: CGFloat = 22
    private static let smallestImage: CGFloat = 80

    override func image(forBounds _: CGRect, textContainer _: NSTextContainer?, characterIndex _: Int) -> UIImage? { drawing ?? image }

    override func attachmentBounds(
        for container: NSTextContainer?, proposedLineFragment line: CGRect, glyphPosition _: CGPoint, characterIndex _: Int
    ) -> CGRect {
        switch mark {
        case .hidden: return CGRect(x: 0, y: 0, width: 0.01, height: 0.01)
        case .quote: return CGRect(x: 0, y: -4, width: 12, height: 20)
        case let .bullet(level), let .checkbox(_, level):
            return CGRect(x: 0, y: -4, width: Self.indent * CGFloat(level + 1), height: 20)
        case let .image(marker):
            let room = max((container?.size.width ?? line.width) - 2 * (container?.lineFragmentPadding ?? 0), 1)
            guard let drawing else { return CGRect(x: 0, y: 0, width: min(room, 320), height: isFailed ? 44 : 160) }
            let width = min(max(marker.width ?? drawing.size.width, min(Self.smallestImage, drawing.size.width)), room)
            return CGRect(x: 0, y: 0, width: width, height: width * drawing.size.height / drawing.size.width)
        }
    }
}

final class NotesTextView: UITextView, UITextViewDelegate {
    var image: (String) -> TaskImages.Shown? = { _ in nil }
    var onChange: (String) -> Void = { _ in }
    var onCaret: (Int) -> Void = { _ in }
    var onOpenImage: (String) -> Void = { _ in }
    var onPasteImages: ([UIImage]) -> Void = { _ in }

    private(set) var source = ""
    private var notes = NotesText("")
    private var shownImages = -1
    private var isDark: Bool?
    private var buttons: [UIButton] = []
    /// Cut and rounded once, not for every letter written.
    private var drawings: [String: UIImage] = [:]
    private var isChanging = false
    private let placeholder = UILabel()

    init() {
        // The older layout: it can say where a mark is drawn, and how large it may be.
        let storage = NSTextStorage(), layout = NSLayoutManager(), container = NSTextContainer(size: .zero)
        container.widthTracksTextView = true
        container.lineFragmentPadding = 0
        layout.addTextContainer(container)
        storage.addLayoutManager(layout)
        super.init(frame: .zero, textContainer: container)
        delegate = self
        isScrollEnabled = false
        backgroundColor = .clear
        textContainerInset = .zero
        tintColor = UIColor(Theme.primary)
        // "--" and "- " have a meaning here.
        smartDashesType = .no
        adjustsFontForContentSizeCategory = false
        accessibilityLabel = "Notes"
        placeholder.text = "Notes"
        placeholder.font = Self.typeface([])
        placeholder.textColor = .placeholderText
        placeholder.isAccessibilityElement = false
        addSubview(placeholder)
        typingAttributes = Self.attributes([])
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) { fatalError() }

    // MARK: - Showing

    func show(_ text: String, caret: Int?, images version: Int, isDark: Bool) {
        let isNew = text != source || self.isDark == nil
        guard isNew || version != shownImages || isDark != self.isDark else { return }
        if version != shownImages { drawings = [:] }
        shownImages = version
        self.isDark = isDark
        // Nothing may be replaced under a letter that's still being composed.
        guard isNew || markedTextRange == nil else { return }
        replaceAll(with: text, caret: isNew ? caret : notes.sourceOffset(selectedRange.location))
    }

    private func replaceAll(with text: String, caret: Int?) {
        isChanging = true
        defer { isChanging = false }
        source = text
        notes = NotesText(text)
        textStorage.setAttributedString(rendered(notes))
        // Its steps are about text that isn't there any more.
        undoManager?.removeAllActions(withTarget: textStorage)
        undoManager?.removeAllActions()
        if isFirstResponder || caret != nil {
            selectedRange = NSRange(location: min(notes.place(caret ?? (text as NSString).length), textStorage.length), length: 0)
        }
        settle()
    }

    private func settle() {
        placeholder.isHidden = !source.isEmpty
        let line = notes.pieces.isEmpty ? [] : styleAtCaret()
        typingAttributes = Self.attributes(line)
        invalidateIntrinsicContentSize()
        setNeedsLayout()
    }

    private func styleAtCaret() -> NotesText.Style {
        var shown = 0
        for piece in notes.pieces {
            shown += piece.length
            if selectedRange.location <= shown, piece.mark == nil || shown > selectedRange.location - 1 {
                return piece.source.hasSuffix("\n") && selectedRange.location == shown ? [] : piece.mark == nil ? piece.style : piece.style.intersection([.heading, .quote])
            }
        }
        return []
    }

    private func rendered(_ notes: NotesText) -> NSAttributedString {
        let result = NSMutableAttributedString()
        for piece in notes.pieces {
            var attributes = Self.attributes(piece.style)
            guard let mark = piece.mark else {
                result.append(NSAttributedString(string: piece.source, attributes: attributes))
                continue
            }
            let attachment = NotesMark(mark, source: piece.source)
            draw(attachment)
            attributes[.attachment] = attachment
            result.append(NSAttributedString(string: "\u{FFFC}", attributes: attributes))
        }
        // The whole paragraph hangs by the mark it starts with.
        let text = result.string as NSString
        text.enumerateSubstrings(in: NSRange(location: 0, length: text.length), options: [.byParagraphs, .substringNotRequired]) { _, _, range, _ in
            guard range.length > 0, let first = result.attribute(.attachment, at: range.location, effectiveRange: nil) as? NotesMark else { return }
            result.addAttribute(.paragraphStyle, value: Self.paragraph(after: first.mark), range: range)
        }
        return result
    }

    private func draw(_ attachment: NotesMark) {
        switch attachment.mark {
        case .hidden: break
        case let .bullet(level): attachment.drawing = Self.symbol("circle.fill", 6, Theme.mutedForeground, level: level)
        case let .checkbox(isDone, level):
            attachment.drawing = Self.symbol(isDone ? "checkmark.circle.fill" : "circle", 17, isDone ? Theme.primary : Theme.mutedForeground, level: level)
        case .quote:
            attachment.drawing = UIGraphicsImageRenderer(size: CGSize(width: 12, height: 20)).image { _ in
                UIColor(Theme.border).setFill()
                UIBezierPath(rect: CGRect(x: 0, y: 0, width: 2, height: 20)).fill()
            }
        case let .image(marker):
            switch image(marker.id) {
            case let .image(found):
                let drawing = drawings[attachment.source] ?? found.cropped(marker.crop).rounded()
                drawings[attachment.source] = drawing
                attachment.drawing = drawing
            case .failed: attachment.isFailed = true; attachment.image = Self.note("Couldn't load \(marker.name)", height: 44)
            case nil: attachment.image = Self.note("", height: 160)
            }
        }
    }

    // MARK: - Looks

    private static func attributes(_ style: NotesText.Style) -> [NSAttributedString.Key: Any] {
        var attributes: [NSAttributedString.Key: Any] = [.font: typeface(style), .foregroundColor: UIColor(Theme.foreground), .paragraphStyle: paragraph(after: nil)]
        if style.contains(.quote) { attributes[.foregroundColor] = UIColor(Theme.mutedForeground) }
        if style.contains(.link) { attributes[.foregroundColor] = UIColor(Theme.info) }
        if style.contains(.struck) { attributes[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
        if style.contains(.code) { attributes[.backgroundColor] = UIColor(Theme.fill) }
        return attributes
    }

    private static func typeface(_ style: NotesText.Style) -> UIFont {
        let body = UIFont.preferredFont(forTextStyle: .body)
        if style.contains(.code) { return .monospacedSystemFont(ofSize: body.pointSize - 2, weight: .regular) }
        let isBold = !style.isDisjoint(with: [.bold, .heading])
        let font = UIFont.systemFont(ofSize: body.pointSize, weight: isBold ? .semibold : .regular)
        guard style.contains(.italic), let italic = font.fontDescriptor.withSymbolicTraits(font.fontDescriptor.symbolicTraits.union(.traitItalic)) else { return font }
        return UIFont(descriptor: italic, size: 0)
    }

    private static func paragraph(after mark: NotesText.Mark?) -> NSParagraphStyle {
        let style = NSMutableParagraphStyle()
        style.lineSpacing = 2
        style.paragraphSpacing = 4
        switch mark {
        case let .bullet(level), let .checkbox(_, level): style.headIndent = NotesMark.indent * CGFloat(level + 1)
        case .quote: style.headIndent = 12
        case .image: style.paragraphSpacing = 8
        default: break
        }
        return style
    }

    private static func symbol(_ name: String, _ size: CGFloat, _ color: Color, level: Int) -> UIImage {
        let whole = CGSize(width: NotesMark.indent * CGFloat(level + 1), height: 20)
        return UIGraphicsImageRenderer(size: whole).image { _ in
            let symbol = UIImage(systemName: name, withConfiguration: UIImage.SymbolConfiguration(pointSize: size))!
                .withTintColor(UIColor(color), renderingMode: .alwaysOriginal)
            let left = whole.width - NotesMark.indent
            symbol.draw(at: CGPoint(x: left + (size < 10 ? 4 : 0), y: (whole.height - symbol.size.height) / 2))
        }
    }

    private static func note(_ text: String, height: CGFloat) -> UIImage {
        let size = CGSize(width: 320, height: height)
        return UIGraphicsImageRenderer(size: size).image { _ in
            UIColor(Theme.fill).setFill()
            UIBezierPath(roundedRect: CGRect(origin: .zero, size: size), cornerRadius: 12).fill()
            let paragraph = NSMutableParagraphStyle()
            paragraph.lineBreakMode = .byTruncatingTail
            (text as NSString).draw(in: CGRect(x: 12, y: (height - 18) / 2, width: size.width - 24, height: 20), withAttributes: [
                .font: UIFont.preferredFont(forTextStyle: .footnote), .foregroundColor: UIColor(Theme.mutedForeground), .paragraphStyle: paragraph,
            ])
        }
    }

    // MARK: - Writing

    /// What's written in a part of what's shown.
    private func written(_ range: NSRange) -> String {
        var result = ""
        textStorage.enumerateAttribute(.attachment, in: range) { value, range, _ in
            // A run holds the same attachment once per place it takes.
            result += (value as? NotesMark)?.source ?? (value == nil ? (textStorage.string as NSString).substring(with: range) : "")
        }
        return result
    }

    func textViewDidChange(_: UITextView) {
        guard !isChanging, markedTextRange == nil else { return }
        let text = written(NSRange(location: 0, length: textStorage.length))
        let caret = (written(NSRange(location: 0, length: selectedRange.location)) as NSString).length
        let next = NotesText(text)
        let look = rendered(next)
        if look.string == textStorage.string {
            source = text
            notes = next
            isChanging = true
            textStorage.beginEditing()
            look.enumerateAttributes(in: NSRange(location: 0, length: look.length)) { attributes, range, _ in
                var attributes = attributes
                attributes[.attachment] = attributes[.attachment].flatMap { _ in textStorage.attribute(.attachment, at: range.location, effectiveRange: nil) }
                textStorage.setAttributes(attributes, range: range)
            }
            textStorage.endEditing()
            isChanging = false
            settle()
        } else {
            replaceAll(with: text, caret: caret)
        }
        onChange(source)
        onCaret(caret)
        keepCaretInView()
    }

    func textView(_: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
        guard text == "\n", markedTextRange == nil else { return true }
        let start = notes.sourceOffset(range.location), end = notes.sourceOffset(NSMaxRange(range))
        guard let next = NotesText.newLine(in: source, at: NSRange(location: start, length: end - start)) else { return true }
        replaceAll(with: next.text, caret: next.caret)
        onChange(source)
        onCaret(next.caret)
        keepCaretInView()
        return false
    }

    func textViewDidChangeSelection(_: UITextView) {
        guard !isChanging, isFirstResponder else { return }
        onCaret(notes.sourceOffset(selectedRange.location))
    }

    func textViewDidBeginEditing(_: UITextView) { keepCaretInView() }

    /// The form scrolls, not the text itself.
    private func keepCaretInView() {
        DispatchQueue.main.async { [weak self] in
            guard let self, isFirstResponder, let end = selectedTextRange?.end else { return }
            var outer = superview
            while let view = outer, !(view is UIScrollView) { outer = view.superview }
            guard let scroll = outer as? UIScrollView else { return }
            let caret = caretRect(for: end)
            guard caret.minY.isFinite else { return }
            scroll.scrollRectToVisible(convert(caret, to: scroll).insetBy(dx: 0, dy: -24), animated: false)
        }
    }

    // MARK: - Copy and paste

    override func copy(_: Any?) { UIPasteboard.general.string = written(selectedRange) }

    override func cut(_ sender: Any?) {
        copy(sender)
        guard let selectedTextRange else { return }
        replace(selectedTextRange, withText: "")
    }

    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
        if action == #selector(paste(_:)), UIPasteboard.general.hasImages { return true }
        return super.canPerformAction(action, withSender: sender)
    }

    override func paste(_ sender: Any?) {
        // A picture of the text it comes with, as from Word, isn't an image.
        if !UIPasteboard.general.hasStrings, let images = UIPasteboard.general.images, !images.isEmpty {
            onPasteImages(images)
        } else {
            super.paste(sender)
        }
    }

    // MARK: - What can be pressed

    override func layoutSubviews() {
        super.layoutSubviews()
        placeholder.frame = CGRect(origin: .zero, size: placeholder.intrinsicContentSize)
        buttons.forEach { $0.removeFromSuperview() }
        buttons = []
        layoutManager.ensureLayout(for: textContainer)
        textStorage.enumerateAttribute(.attachment, in: NSRange(location: 0, length: textStorage.length)) { value, range, _ in
            guard let mark = value as? NotesMark else { return }
            let glyphs = layoutManager.glyphRange(forCharacterRange: NSRange(location: range.location, length: 1), actualCharacterRange: nil)
            let place = layoutManager.boundingRect(forGlyphRange: glyphs, in: textContainer)
            switch mark.mark {
            case let .image(marker):
                addButton("Image \(marker.name)", at: place) { [weak self] in self?.onOpenImage(marker.id) }
            case let .checkbox(isDone, _):
                addButton(isDone ? "Done" : "Not done", at: place.insetBy(dx: 0, dy: -8)) { [weak self] in self?.toggle(at: range.location) }
            default: break
            }
        }
    }

    private func addButton(_ label: String, at place: CGRect, action: @escaping () -> Void) {
        let button = UIButton(frame: place, primaryAction: UIAction { _ in action() })
        button.accessibilityLabel = label
        addSubview(button)
        buttons.append(button)
    }

    private func toggle(at place: Int) {
        let caret = notes.sourceOffset(selectedRange.location)
        replaceAll(with: NotesText.toggled(source, at: notes.sourceOffset(place)), caret: isFirstResponder ? caret : nil)
        onChange(source)
    }
}

extension UIImage {
    func cropped(_ crop: ImageCrop?) -> UIImage {
        guard let crop else { return self }
        let part = CGSize(width: max(1, size.width * crop.width / 100), height: max(1, size.height * crop.height / 100))
        let format = UIGraphicsImageRendererFormat()
        format.scale = scale
        return UIGraphicsImageRenderer(size: part, format: format).image { _ in
            draw(at: CGPoint(x: -size.width * crop.x / 100, y: -size.height * crop.y / 100))
        }
    }

    fileprivate func rounded() -> UIImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = scale
        // As round on a wide image, which is drawn smaller, as on a narrow one.
        let radius = 12 * max(1, size.width / 330)
        return UIGraphicsImageRenderer(size: size, format: format).image { _ in
            UIBezierPath(roundedRect: CGRect(origin: .zero, size: size), cornerRadius: radius).addClip()
            draw(at: .zero)
        }
    }
}
