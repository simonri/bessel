import Observation
import SwiftUI

/// A small pastel capsule: project, recipe type, place category.
struct Chip: View {
    let text: String
    let hue: Double
    var systemImage: String?
    var isSelected = true

    var body: some View {
        HStack(spacing: 4) {
            if let systemImage {
                Image(systemName: systemImage)
                    .font(.system(size: 10, weight: .semibold))
            }
            Text(text)
                .lineLimit(1)
        }
        .font(.note)
        .foregroundStyle(isSelected ? Theme.pastel(hue) : Theme.mutedForeground)
        .padding(.horizontal, 9)
        .padding(.vertical, 4)
        .background(isSelected ? Theme.pastelWash(hue) : Theme.fill, in: Capsule())
        .dynamicTypeSize(...Self.largestText)
    }

    /// Pills, chips and buttons stop growing here: past it a word like "Today" wraps a
    /// letter per line. The text they label still grows in full.
    static let largestText = DynamicTypeSize.xxLarge
}

/// A selectable filter pill for horizontal chip rows.
struct FilterPill: View {
    let title: String
    let isSelected: Bool
    /// For a row under another row of pills, so the first one leads.
    var isQuiet = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(.label)
                .lineLimit(1)
                .fixedSize()
                .foregroundStyle(textColor)
                .padding(.horizontal, isQuiet ? 12 : 14)
                .padding(.vertical, 7)
                .background(fill, in: Capsule())
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .dynamicTypeSize(...Chip.largestText)
        .accessibilityAddTraits(isSelected ? [.isSelected] : [])
    }

    private var textColor: Color {
        if isQuiet { return isSelected ? Theme.foreground : Theme.mutedForeground }
        return isSelected ? Theme.background : Theme.foreground
    }

    private var fill: Color {
        if isQuiet { return isSelected ? Theme.fill : .clear }
        return isSelected ? Theme.foreground : Theme.fill
    }
}

/// The round tick used for tasks and ingredients. Fills with the primary
/// colour and a soft spring when checked.
struct CheckCircle: View {
    let isChecked: Bool
    var tint: Color = Theme.primary
    var size: CGFloat = 22

    var body: some View {
        ZStack {
            Circle()
                .strokeBorder(isChecked ? tint : Theme.faintForeground, lineWidth: 1.5)
            Circle()
                .fill(tint)
                .scaleEffect(isChecked ? 1 : 0.2)
                .opacity(isChecked ? 1 : 0)
            Image(systemName: "checkmark")
                .font(.system(size: size * 0.45, weight: .bold))
                .foregroundStyle(.white)
                .scaleEffect(isChecked ? 1 : 0.4)
                .opacity(isChecked ? 1 : 0)
        }
        .frame(width: size, height: size)
        .animation(.spring(response: 0.3, dampingFraction: 0.6), value: isChecked)
    }
}

/// The round glass "+" in a page's bottom-right corner.
struct FloatingAddButton: View {
    let label: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: "plus")
                .font(.system(size: 22, weight: .semibold))
                .foregroundStyle(Theme.primary)
                .frame(width: 58, height: 58)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .liquidGlass(in: Circle(), interactive: true)
        .accessibilityLabel(label)
    }
}

/// A floating glass card for quickly adding something: a text field on top,
/// chips and a send button underneath. Sits just above the keyboard.
struct Composer<Accessories: View>: View {
    let placeholder: String
    @Binding var text: String
    var isFocused: FocusState<Bool>.Binding
    var isSending = false
    let onSubmit: () -> Void
    @ViewBuilder let accessories: Accessories

    private var canSend: Bool {
        !text.trimmingCharacters(in: .whitespaces).isEmpty && !isSending
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            // Wraps onto more lines instead of scrolling sideways; Return still
            // sends (a vertical field types a newline, so catch it).
            TextField(placeholder, text: $text, axis: .vertical)
                .font(.reading)
                .lineLimit(1...5)
                .focused(isFocused)
                .submitLabel(.done)
                .onChange(of: text) { _, new in
                    guard new.contains("\n") else { return }
                    text = new.replacingOccurrences(of: "\n", with: "")
                    onSubmit()
                }
            HStack(spacing: 8) {
                ChipRow(spacing: 6) {
                    accessories
                }
                Button(action: onSubmit) {
                    Group {
                        if isSending {
                            ProgressView().tint(.white)
                        } else {
                            Image(systemName: "arrow.up")
                                .font(.system(size: 16, weight: .bold))
                        }
                    }
                    .foregroundStyle(.white)
                    .frame(width: 40, height: 40)
                    .background(Theme.primary.opacity(canSend || isSending ? 1 : 0.4), in: Circle())
                }
                .buttonStyle(.plain)
                .disabled(!canSend)
                .accessibilityLabel("Add")
            }
        }
        .padding(.horizontal, 18)
        .padding(.top, 18)
        .padding(.bottom, 14)
        // Glossy, but with enough card under the glass that the list behind
        // doesn't show through the text being typed.
        .background(Theme.card.opacity(0.88), in: RoundedRectangle(cornerRadius: 30, style: .continuous))
        .liquidGlass(in: RoundedRectangle(cornerRadius: 30, style: .continuous))
        .onAppear { isFocused.wrappedValue = true }
    }
}

/// A fact with its label: "Account" to the left, "Everyday" to the right.
struct FactRow<Value: View>: View {
    let label: String
    @ViewBuilder let value: Value

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(label)
                .foregroundStyle(Theme.factLabel)
            Spacer(minLength: 8)
            value
                .foregroundStyle(Theme.foreground)
                .multilineTextAlignment(.trailing)
                .fixedSize(horizontal: false, vertical: true)
        }
        .font(.fact)
        .padding(.vertical, 6)
        .frame(minHeight: 48)
        .contentShape(Rectangle())
    }
}

/// Facts together on a card, told apart by the space between them.
struct FactCard<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 0) { content }
            .padding(.horizontal, 16)
            .padding(.vertical, 2)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.card, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
    }
}

/// A row of chips that scrolls sideways only. A horizontal ScrollView claims
/// far more height than its content, so the row is sized to its chips,
/// measured from an invisible copy.
struct ChipRow<Content: View>: View {
    var spacing: CGFloat = 8
    var inset: CGFloat = 0
    /// Runs this far past the page's side margins, out to the screen edge, so a
    /// chip that doesn't fit peeks in and says "there's more, scroll".
    var bleed: CGFloat = 0
    /// The id of the chosen chip, which is scrolled into view.
    var selection: AnyHashable?
    @ViewBuilder let content: () -> Content

    @State private var height: CGFloat?

    var body: some View {
        ScrollViewReader { reader in
            ScrollView(.horizontal) {
                row
            }
            .onAppear { reader.scrollTo(selection, anchor: .center) }
            .onChange(of: selection) { _, new in
                withAnimation(.snappy) { reader.scrollTo(new, anchor: .center) }
            }
        }
        .scrollIndicators(.hidden)
        .scrollBounceBehavior(.basedOnSize, axes: .vertical)
        // A page's content margins (room for the + button) are inherited by
        // every scroll view inside it; a chip row must not pick them up.
        .contentMargins(.all, 0, for: .scrollContent)
        .frame(height: height)
        .padding(.horizontal, -bleed)
        .background(alignment: .topLeading) {
            row
                .fixedSize()
                .background {
                    GeometryReader { proxy in
                        Color.clear
                            .onAppear { height = proxy.size.height }
                            .onChange(of: proxy.size.height) { _, new in height = new }
                    }
                }
                .opacity(0)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
    }

    private var row: some View {
        HStack(spacing: spacing) {
            content()
        }
        .padding(.horizontal, inset + bleed)
    }
}

/// A capsule button: the page's main action filled with coral, others soft.
struct PillButtonStyle: ButtonStyle {
    var isProminent = false

    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.label)
            .foregroundStyle(isProminent ? .white : Theme.foreground)
            .padding(.horizontal, 18)
            .padding(.vertical, 11)
            .background(isProminent ? Theme.primary : Theme.fill, in: Capsule())
            .contentShape(Capsule())
            .dynamicTypeSize(...Chip.largestText)
            .opacity(!isEnabled ? 0.45 : configuration.isPressed ? 0.7 : 1)
    }
}

/// Text to press, for what matters less than the buttons beside it.
struct QuietButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.label)
            .foregroundStyle(Theme.mutedForeground)
            .padding(.horizontal, 10)
            .padding(.vertical, 11)
            .contentShape(Rectangle())
            .dynamicTypeSize(...Chip.largestText)
            .opacity(!isEnabled ? 0.45 : configuration.isPressed ? 0.6 : 1)
    }
}

/// Friendly empty state: an emoji, a line, and an optional hint.
struct EmptyState: View {
    let emoji: String
    let title: String
    var detail: String?

    var body: some View {
        VStack(spacing: 8) {
            Text(emoji)
                .font(.system(size: 40))
            Text(title)
                .font(.heading)
                .foregroundStyle(Theme.foreground)
            if let detail {
                Text(detail)
                    .font(.support)
                    .foregroundStyle(Theme.mutedForeground)
            }
        }
        .multilineTextAlignment(.center)
        .padding(.horizontal, 40)
        .frame(maxWidth: .infinity)
    }
}

/// Sentence-case section heading with an optional count.
struct SectionHeading: View {
    let title: String
    var count: Int?
    var tint: Color = Theme.mutedForeground

    var body: some View {
        HStack(spacing: 6) {
            Text(title)
                .font(.label)
                .foregroundStyle(tint)
            if let count {
                Text("\(count)")
                    .font(.support)
                    .monospacedDigit()
                    .foregroundStyle(Theme.mutedForeground)
            }
        }
        .textCase(nil)
    }
}

extension View {
    /// A clear band under the status bar and toolbar buttons on pages without a
    /// title there, so text scrolling up doesn't run into them.
    @ViewBuilder
    func solidTopEdge() -> some View {
        if #available(iOS 26.0, *) {
            scrollEdgeEffectStyle(.hard, for: .top)
        } else {
            self
        }
    }

    /// Pins search and filters above a scroll view, so they stay put while
    /// the content scrolls underneath.
    /// A plain stack rather than a top safe-area inset, which iOS sizes
    /// wrongly here and lets the chips overlap.
    func stickyHeader(@ViewBuilder _ content: () -> some View) -> some View {
        VStack(spacing: 0) {
            content()
                .padding(.horizontal, 16)
                .padding(.top, Theme.pageTop)
                .padding(.bottom, 12)
                .frame(maxWidth: .infinity, alignment: .leading)
            self
        }
    }

    /// A page that is a list of cards. The system's own side margin grows with
    /// the screen, which would leave the cards narrower than what's pinned above.
    func pageList(trailing: CGFloat = 16, underAddButton: Bool = false) -> some View {
        listStyle(.insetGrouped)
            .listSectionSpacing(18)
            .scrollContentBackground(.hidden)
            .contentMargins(.leading, 16, for: .scrollContent)
            .contentMargins(.trailing, trailing, for: .scrollContent)
            .endsAtItsContent(underAddButton: underAddButton)
    }

    /// The system's Liquid Glass on iOS 26 (the same material as native
    /// floating bars and text boxes); a blur material before that.
    /// `interactive` makes it stretch under your finger: right for buttons,
    /// wrong for cards you type and swipe chips in.
    @ViewBuilder
    func liquidGlass(in shape: some Shape, interactive: Bool = false) -> some View {
        if #available(iOS 26.0, *) {
            glassEffect(interactive ? .regular.interactive() : .regular, in: shape)
        } else {
            background(.regularMaterial, in: shape)
        }
    }

    /// A rounded card on the page background.
    func card(padding: CGFloat = 16) -> some View {
        self
            .padding(padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.card, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
    }
}

/// A short message at the bottom of the screen, with an optional action like Undo.
@MainActor
@Observable
final class ToastCenter {
    struct Toast: Identifiable {
        let id = UUID()
        let message: String
        let actionTitle: String
        let action: (() -> Void)?
    }

    private(set) var current: Toast?
    private var dismissTask: Task<Void, Never>?

    func show(_ message: String, undo: (() -> Void)? = nil) {
        show(message, actionTitle: "Undo", action: undo)
    }

    /// For news nobody asked for, like a refresh that failed: never pushes
    /// aside a toast that's still offering Undo.
    func showQuietly(_ message: String, actionTitle: String, action: @escaping () -> Void) {
        guard current?.action == nil else { return }
        show(message, actionTitle: actionTitle, action: action)
    }

    private func show(_ message: String, actionTitle: String, action: (() -> Void)?) {
        dismissTask?.cancel()
        let toast = Toast(message: message, actionTitle: actionTitle, action: action)
        withAnimation(.snappy) { current = toast }
        dismissTask = Task {
            try? await Task.sleep(for: .seconds(4))
            guard !Task.isCancelled else { return }
            dismiss(toast.id)
        }
    }

    func dismiss(_ id: UUID? = nil) {
        guard id == nil || current?.id == id else { return }
        withAnimation(.snappy) { current = nil }
    }
}

struct ToastOverlay: View {
    let center: ToastCenter

    var body: some View {
        if let toast = center.current {
            HStack(spacing: 12) {
                Text(toast.message)
                    .font(.label)
                    .foregroundStyle(Theme.background)
                    .lineLimit(2)
                Spacer(minLength: 0)
                if let action = toast.action {
                    Button(toast.actionTitle) {
                        action()
                        center.dismiss(toast.id)
                    }
                    .font(.label)
                    .foregroundStyle(Theme.primary)
                }
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 14)
            .background(Theme.foreground, in: Capsule())
            .shadow(color: .black.opacity(0.15), radius: 16, y: 6)
            .padding(.horizontal, 16)
            .transition(.move(edge: .bottom).combined(with: .opacity))
            .id(toast.id)
        }
    }
}

/// Lays its parts out like words: side by side, and on a new line when the next doesn't fit.
struct FlowLayout: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        let frames = frames(of: subviews, within: width)
        return CGSize(width: proposal.width ?? frames.map(\.maxX).max() ?? 0, height: frames.map(\.maxY).max() ?? 0)
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        for (subview, frame) in zip(subviews, frames(of: subviews, within: bounds.width)) {
            subview.place(at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY), proposal: ProposedViewSize(frame.size))
        }
    }

    private func frames(of subviews: Subviews, within width: CGFloat) -> [CGRect] {
        var origin = CGPoint.zero
        var lineHeight: CGFloat = 0
        return subviews.map { subview in
            let size = subview.sizeThatFits(ProposedViewSize(width: width, height: nil))
            if origin.x > 0, origin.x + size.width > width {
                origin = CGPoint(x: 0, y: origin.y + lineHeight + spacing)
                lineHeight = 0
            }
            defer {
                origin.x += size.width + spacing
                lineHeight = max(lineHeight, size.height)
            }
            return CGRect(origin: origin, size: size)
        }
    }
}
