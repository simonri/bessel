import SwiftUI

extension View {
    /// A sheet that opens halfway when what's in it fits there, and all the way when
    /// it would have to be scrolled. Once all the way up it has no halfway any more, so
    /// pulling it down closes it. Every sheet that can be halfway uses this one.
    func halfSheet() -> some View {
        modifier(HalfSheet())
    }
}

private struct HalfSheet: ViewModifier {
    @State private var detent: PresentationDetent = .medium

    func body(content: Content) -> some View {
        if #available(iOS 18.0, *) {
            content
                .onScrollGeometryChange(for: Bool.self) { geometry in
                    let visible = geometry.containerSize.height - geometry.contentInsets.top - geometry.contentInsets.bottom
                    return visible > 0 && geometry.contentSize.height > visible + 1
                } action: { _, isCut in
                    if isCut { detent = .large }
                }
                .presentationDetents(detent == .large ? [.large] : [.medium, .large], selection: $detent)
                .presentationDragIndicator(.hidden)
        } else {
            // Can't tell how much there is before iOS 18.
            content.presentationDetents([.large])
        }
    }
}
