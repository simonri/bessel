import Foundation

/// The time pages go by. Previews and snapshot tests stop it, so "Today" and
/// "in 3 days" read the same whenever they run.
enum Clock {
    #if DEBUG
    nonisolated(unsafe) static var stoppedAt: Date?
    #endif

    static var now: Date { at(.now) }

    static func at(_ date: Date) -> Date {
        #if DEBUG
        stoppedAt ?? date
        #else
        date
        #endif
    }
}
