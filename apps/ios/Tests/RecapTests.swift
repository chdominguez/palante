import Foundation
import Testing
@testable import Deck

@MainActor @Suite struct RecapTests {
    /// Each one has its place inside the horn, from the tip to the mouth.
    @Test(arguments: [0, 1, 2, 7, 45, 365, 1284, 9999]) func theHornHoldsThemAll(_ count: Int) {
        let places = Horn.places(count, mouth: -23)
        #expect(places.count == count)
        #expect(places.allSatisfy { hypot($0.x, $0.y) + $0.size / 2 < 1.05 && $0.size > 0 })
        if count > 7 { #expect(places.first!.size < places.last!.size) }
    }

    @Test func theSampleAddsUp() {
        for year in [Recap.sample, .few] {
            #expect(year.accepted + year.denied + year.chosen + year.replied == year.decisions && year.flock?.count == year.decisions)
            #expect(year.flock?.filter { $0 == .deny }.count == year.denied)
        }
    }

    @Test func daysAreOfTheCalendar() {
        let parts = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: Recap.date("2026-12-31"))
        #expect(parts.year == 2026 && parts.month == 12 && parts.day == 31)
        #expect(Calendar(identifier: .gregorian).component(.month, from: Recap.date("2026-02")) == 2)
    }
}
