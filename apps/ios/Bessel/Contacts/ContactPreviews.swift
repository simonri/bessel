#if DEBUG
import SwiftUI

#Preview("List") { PreviewPage { await PreviewPages(.normal).contacts() } }
#Preview("List, empty") { PreviewPage { await PreviewPages(.empty).contacts() } }
#Preview("List, loading") { PreviewPage { await PreviewPages(.loading).contacts() } }
#Preview("List, error") { PreviewPage { await PreviewPages(.error).contacts() } }
#Preview("List, long text") { PreviewPage { await PreviewPages(.long).contacts() } }
#Preview("Person") { PreviewPage { await PreviewPages(.normal).contact() } }
#Preview("Person, nothing known") { PreviewPage { await PreviewPages(.normal).contact(PreviewData.elsa) } }
#Preview("Person, only a contact") { PreviewPage { await PreviewPages(.normal).contact(PreviewData.johan) } }
#Preview("Person, loading") { PreviewPage { await PreviewPages(.personLoading).contact() } }
#Preview("Person, error") { PreviewPage { await PreviewPages(.personError).contact() } }
#Preview("Person, long text") { PreviewPage { await PreviewPages(.long).contact() } }
#endif
