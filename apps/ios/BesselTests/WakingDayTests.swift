import XCTest
@testable import Bessel

final class WakingDayTests: XCTestCase {
    private func date(_ day: Int, _ hour: Int, _ minute: Int = 0) -> Date {
        Calendar.current.date(from: DateComponents(year: 2027, month: 1, day: day, hour: hour, minute: minute))!
    }

    func testTheDayTurnsOverAtFive() {
        XCTAssertEqual(Clock.wakingDay(date(5, 23, 59)), date(5, 12))
        XCTAssertEqual(Clock.wakingDay(date(6, 0)), date(5, 12))
        XCTAssertEqual(Clock.wakingDay(date(6, 4, 59)), date(5, 12))
        XCTAssertEqual(Clock.wakingDay(date(6, 5)), date(6, 12))
        XCTAssertEqual(Clock.wakingDay(Clock.wakingDay(date(6, 2))), date(5, 12), "Twice is the same as once")
        XCTAssertEqual(Clock.dayStarts(date(6, 2), plus: 1), date(6, 5))
    }

    func testItHoldsWhenTheClocksChange() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Europe/Stockholm")!
        for (month, day) in [(3, 28), (10, 31)] {
            func at(_ day: Int, _ hour: Int, _ minute: Int = 0) -> Date {
                calendar.date(from: DateComponents(year: 2027, month: month, day: day, hour: hour, minute: minute))!
            }
            XCTAssertEqual(Clock.wakingDay(at(day, 4, 30), calendar: calendar), at(day - 1, 12))
            XCTAssertEqual(Clock.wakingDay(at(day, 5, 30), calendar: calendar), at(day, 12))
        }
    }

    func testDueDatesGoByTheDayYouAreStillIn() {
        let late = date(6, 2)
        XCTAssertEqual(TaskItem.daysUntil(date(5, 0), now: late), 0, "Not overdue until you've slept")
        XCTAssertEqual(TaskItem.daysUntil(date(6, 0), now: late), 1)
        XCTAssertEqual(QuickTask.parse("Call mum today", projects: [], now: late).dueDate, date(5, 0))
        XCTAssertEqual(QuickTask.parse("Call mum tomorrow", projects: [], now: late).dueDate, date(6, 0))
        XCTAssertEqual(QuickTask.dueLabel(date(6, 0), now: late), "Tomorrow")
    }
}
