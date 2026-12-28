import SwiftUI
import UIKit

/// Tapping the tab you're already on brings its page back to the top. It finds
/// what's scrolled on screen itself, so a new page has it without asking.
@MainActor
enum ScrollToTop {
    static func onScreen() {
        let windows = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }
        for window in windows { scroll(in: window) }
    }

    static func scroll(in root: UIView, animated: Bool = true) {
        guard let page = scrolledPage(in: root) else { return }
        // A flick still rolling would carry on past it.
        page.setContentOffset(page.contentOffset, animated: false)
        page.setContentOffset(CGPoint(x: page.contentOffset.x, y: top(of: page)), animated: animated)
    }

    /// The biggest one that's down from its top, so a list inside a page doesn't win over it.
    static func scrolledPage(in root: UIView) -> UIScrollView? {
        scrollViews(in: root)
            .filter { $0.contentOffset.y > top(of: $0) + 1 }
            .max { area($0) < area($1) }
    }

    private static func scrollViews(in view: UIView) -> [UIScrollView] {
        // The other tabs' pages stay around, hidden or out of the window.
        guard !view.isHidden, view.alpha > 0.01 else { return [] }
        let found = view.subviews.flatMap(scrollViews)
        guard let scrollView = view as? UIScrollView, !(view is UITextView), view.window != nil else { return found }
        return [scrollView] + found
    }

    private static func top(of view: UIScrollView) -> CGFloat { -view.adjustedContentInset.top }
    private static func area(_ view: UIScrollView) -> CGFloat { view.bounds.width * view.bounds.height }
}

extension Binding where Value: Equatable & Sendable {
    /// Calls `action` when what's already selected is selected again.
    @MainActor
    func onReselect(_ action: @escaping @MainActor () -> Void) -> Binding {
        Binding {
            wrappedValue
        } set: { new in
            if new == wrappedValue { action() } else { wrappedValue = new }
        }
    }
}
