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

    /// Before this hour it's still the day before: you're up late, not early.
    /// The same as the web (lib/local-day.ts) and the API (mcp/dates.py).
    static let dayTurnsOver = 5

    /// Noon of the day you're still in. Noon, so taking the day of a day changes nothing.
    static func wakingDay(_ date: Date = now, calendar: Calendar = .current) -> Date {
        let isNight = calendar.component(.hour, from: date) < dayTurnsOver
        let day = isNight ? calendar.date(byAdding: .day, value: -1, to: date)! : date
        return calendar.date(bySettingHour: 12, minute: 0, second: 0, of: day)!
    }

    /// When the day you're in, or one `days` from it, begins: at five.
    static func dayStarts(_ date: Date, plus days: Int = 0, calendar: Calendar = .current) -> Date {
        let day = calendar.date(byAdding: .day, value: days, to: wakingDay(date, calendar: calendar))!
        return calendar.date(bySettingHour: dayTurnsOver, minute: 0, second: 0, of: day)!
    }
}
