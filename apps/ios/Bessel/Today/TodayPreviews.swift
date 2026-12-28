#if DEBUG
import SwiftUI

#Preview("Normal") { PreviewPage { await PreviewPages(.normal).today() } }
#Preview("Empty") { PreviewPage { await PreviewPages(.empty).today() } }
#Preview("Loading") { PreviewPage { await PreviewPages(.loading).today() } }
#Preview("Error") { PreviewPage { await PreviewPages(.error).today() } }
#Preview("Long text") { PreviewPage { await PreviewPages(.long).today() } }
#Preview("Done and tired") { PreviewPage { await PreviewPages(.done).today() } }
#Preview("Something to write") { PreviewPage { await PreviewPages(.asks).today() } }
#Preview("First day") { PreviewPage { await PreviewPages(.firstDay).today() } }
#Preview("Evening") { PreviewPage { await PreviewPages(.evening).today() } }
#Preview("Evening, all done") { PreviewPage { await PreviewPages(.eveningClear).today() } }
#Preview("After midnight") { PreviewPage { await PreviewPages(.night).today() } }
#Preview("After midnight, still open") { PreviewPage { await PreviewPages(.nightOpen).today() } }
#Preview("After midnight, a quiet day") { PreviewPage { await PreviewPages(.nightQuiet).today() } }
#Preview("Costs to miss, opened") { PreviewPage { await PreviewPages(.normal).costs() } }
#Preview("Prepared work") { PreviewPage { await PreviewPages(.normal).preparedWork() } }
#Preview("An answer") { PreviewPage { await PreviewPages(.normal).lookup(0) } }
#Preview("Needs you") { PreviewPage { await PreviewPages(.normal).lookup(1) } }
#Preview("Dealt with") { PreviewPage { await PreviewPages(.normal).lookup(3) } }
#Preview("Earlier") { PreviewPage { await PreviewPages(.normal).earlierLookups() } }
#endif
