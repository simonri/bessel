import SwiftUI

/// Every text style in the app, named for the job it does, so the same kind of
/// text looks the same on every page. One typeface, the system's own, since the
/// titles, tabs and menus iOS draws are in it too. Regular to read, semibold (bold
/// when large) for what names something or can be pressed, medium for facts.
extension Font {
    /// 44: the amount a page is about.
    static var amount: Font {
        Font(UIFontMetrics(forTextStyle: .largeTitle).scaledFont(for: .systemFont(ofSize: 44, weight: .bold)))
    }
    /// 28: a page's own name, or its one number.
    static let display = Font.title.weight(.bold)
    /// 22: the one thing on a page or sheet that comes first.
    static let lead = Font.title2.weight(.bold)
    /// 22: a step while cooking, read from across the counter.
    static let fromAfar = Font.title2
    /// 17: what a card or a part of a page is about, and wide buttons.
    static let heading = Font.headline
    /// 17: rows in a list, and everything else that's read.
    static let reading = Font.body
    /// 15: a fact with its label, "Account - Everyday". Smaller than what's read, and
    /// medium so it isn't pale.
    static let fact = Font.subheadline.weight(.medium)
    /// 15: buttons, pills, and the heading over a card.
    static let label = Font.subheadline.weight(.semibold)
    /// 15: a sentence that explains what's above it.
    static let support = Font.subheadline
    /// 13: a fact under a row (when, where, how many), and hints.
    static let note = Font.footnote
    /// 11: only inside charts.
    static let fine = Font.caption2
    /// 11, whatever the text size: the calendar's grid has no room to grow.
    static let grid = Font.system(size: 11)
    /// The arrow at the end of a row.
    static let chevron = Font.footnote.weight(.semibold)
}
