import Foundation

/// What Today is for changes over the day: something to start with, how it
/// went, and what to put down before you sleep.
enum DayPart {
    case day, evening, night

    static let eveningStarts = 20

    init(_ date: Date, calendar: Calendar = .current) {
        switch calendar.component(.hour, from: date) {
        case ..<Clock.dayTurnsOver: self = .night
        case Self.eveningStarts...: self = .evening
        default: self = .day
        }
    }
}
