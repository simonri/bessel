#if DEBUG
import SwiftUI

#Preview("Empty") { PreviewPage { await PreviewPages(.empty).tasks() } }
#Preview("Error") { PreviewPage { await PreviewPages(.error).tasks() } }
#Preview("Empty board") { PreviewPage { await PreviewPages(.empty).tasks(.board) } }
#Preview("Board error") { PreviewPage { await PreviewPages(.error).tasks(.board) } }
#Preview("Empty done") { PreviewPage { await PreviewPages(.empty).tasks(.done) } }
#Preview("Done error") { PreviewPage { await PreviewPages(.error).tasks(.done) } }
#endif
