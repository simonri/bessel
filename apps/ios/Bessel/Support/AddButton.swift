import SwiftUI

extension View {
    /// The round + in the page's corner. It lies over the page, so the page itself
    /// says with `endsAtItsContent(underAddButton:)` when it should step aside.
    func addButton(_ label: String, isShown: Bool, action: @escaping () -> Void) -> some View {
        overlayPreferenceValue(AddButtonIsAside.self, alignment: .bottomTrailing) { isAside in
            Group {
                if isShown && !isAside {
                    FloatingAddButton(label: label, action: action)
                        .padding(.trailing, 16)
                        .padding(.bottom, AddButtonScroll.fromBottom)
                        .transition(.scale.combined(with: .opacity))
                }
            }
            .animation(.snappy, value: isAside)
        }
    }

    /// On a scroll view or list: it ends where its content does, with the same
    /// little space under it on every page.
    @ViewBuilder
    func endsAtItsContent(underAddButton: Bool = false) -> some View {
        if underAddButton {
            modifier(StepsAsideWhileReading())
        } else {
            contentMargins(.bottom, Theme.pageBottom, for: .scrollContent)
        }
    }
}

private struct AddButtonIsAside: PreferenceKey {
    static let defaultValue = false

    static func reduce(value: inout Bool, nextValue: () -> Bool) {
        value = value || nextValue()
    }
}

/// When the + steps aside: on the way down the page, until it's scrolled up again.
struct AddButtonScroll: Equatable {
    static let fromBottom: CGFloat = 12
    /// Smaller movements are a finger resting, not reading on.
    private static let threshold: CGFloat = 12

    private(set) var isAside = false
    private var turnedAt: CGFloat = 0

    mutating func scroll(to offset: CGFloat, end: CGFloat) {
        guard end > 0 else {
            // The whole page fits and only gives a little. Pulled up it still moves the
            // button off the last row, and pulled down it brings it back.
            if abs(offset) > Self.threshold { isAside = offset > 0 }
            turnedAt = 0
            return
        }
        // Past either end the page only bounces.
        let y = min(max(offset, 0), end)
        turnedAt = isAside ? max(turnedAt, y) : min(turnedAt, y)
        if y == 0 || abs(y - turnedAt) > Self.threshold {
            isAside = y > turnedAt
            turnedAt = y
        }
    }
}

private struct StepsAsideWhileReading: ViewModifier {
    @State private var scroll = AddButtonScroll()
    @Environment(\.accessibilityVoiceOverEnabled) private var isSpoken

    private struct Position: Equatable {
        let offset: CGFloat
        /// How far it can be scrolled; below zero is what's left of the screen.
        let end: CGFloat
    }

    func body(content: Content) -> some View {
        if #available(iOS 18.0, *) {
            content
                .contentMargins(.bottom, Theme.pageBottom, for: .scrollContent)
                .onScrollGeometryChange(for: Position.self) { geometry in
                    Position(
                        offset: geometry.contentOffset.y + geometry.contentInsets.top,
                        end: geometry.contentSize.height + geometry.contentInsets.top + geometry.contentInsets.bottom - geometry.containerSize.height
                    )
                } action: { _, position in
                    scroll.scroll(to: position.offset, end: position.end)
                }
                .preference(key: AddButtonIsAside.self, value: scroll.isAside && !isSpoken)
        } else {
            // Room for the button, which stays put.
            content.contentMargins(.bottom, 80, for: .scrollContent)
        }
    }
}
