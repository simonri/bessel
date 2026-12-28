#if DEBUG
import SwiftUI

#Preview("Components") { ComponentGallery().preferredColorScheme(.dark) }
#Preview("Facts") { FactGallery().preferredColorScheme(.dark) }

#Preview("Composer") {
    @Previewable @State var text = ""
    @Previewable @FocusState var isFocused: Bool
    Composer(placeholder: "Task name", text: $text, isFocused: $isFocused, onSubmit: {}) {
        Chip(text: "No project", hue: 235, systemImage: "number", isSelected: false)
    }
    .padding()
}
#endif
