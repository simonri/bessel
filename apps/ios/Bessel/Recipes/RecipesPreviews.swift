#if DEBUG
import SwiftUI

#Preview("Empty") { PreviewPage { await PreviewPages(.empty).recipes() } }
#Preview("Error") { PreviewPage { await PreviewPages(.error).recipes() } }
#endif
