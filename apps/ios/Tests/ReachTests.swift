import SwiftUI
import Testing
@testable import Deck

@Suite struct ReachTests {
    @Test func aPushNeedsMoreOfARiskyLane() {
        let width: CGFloat = 360 // 300 points of way
        #expect(!Reach.pushed(180, width: width, risky: false))
        #expect(Reach.pushed(190, width: width, risky: false))
        #expect(!Reach.pushed(260, width: width, risky: true))
        #expect(Reach.pushed(275, width: width, risky: true))
        #expect(!Reach.pushed(-300, width: width, risky: false))
        #expect(!Reach.pushed(50, width: 0, risky: false))
    }
    @Test func aPullIsShort() {
        #expect(!Reach.pulled(-90))
        #expect(Reach.pulled(-97))
        #expect(!Reach.pulled(200))
    }
    @Test func theHandFeelsEveryStep() {
        for risky in [false, true] {
            let steps = stride(from: 0.0, through: 300, by: 0.5).map { Reach.notch($0, width: 360, risky: risky) }
            #expect(steps == steps.sorted())
            #expect(Set(steps) == Set(0...12))
        }
        #expect(Reach.notch(268, width: 360, risky: true) == 11, "the last one is the answer")
    }
    @Test func aQuickShortPushCounts() {
        func thrown(_ x: CGFloat, _ speed: CGFloat, down: CGFloat = 0, risky: Bool = false) -> Bool { Reach.thrown(x, speed: CGPoint(x: speed, y: down), width: 360, risky: risky) }
        #expect(thrown(90, 1000))
        #expect(!thrown(90, 400), "slow")
        #expect(!thrown(30, 3000), "a touch that slips")
        #expect(!thrown(90, 1000, down: 900), "it was for something else")
        #expect(!thrown(260, 5000, risky: true), "a risky one is never thrown")
        #expect(!thrown(-90, -1000))
    }
    @Test func theKnobFallsBehindAndNeverGoesBack() {
        for risky in [false, true] {
            let places = stride(from: 0.0, through: 300, by: 1).map { Reach.held($0, width: 360, risky: risky) }
            #expect(places == places.sorted())
            #expect(zip(places, stride(from: 0.0, through: 300, by: 1)).allSatisfy { $0 <= $1 })
        }
        #expect(Reach.held(-80, width: 360, risky: true) == -80)
    }
}

@MainActor @Suite struct HandTests {
    private let hand = Hand()
    private func drag(_ way: [CGFloat], risky: Bool = false, pulls: Bool = false) {
        hand.began()
        for x in way { hand.moved(x, width: 360, risky: risky, pulls: pulls) }
    }
    private func ends(_ speed: CGFloat = 0, cancelled: Bool = false) -> Bool { hand.ended(cancelled: cancelled, speed: CGPoint(x: speed, y: 0)) }

    @Test func aReadyLaneLetsGoALittleLater() {
        drag([10, 190])
        #expect(hand.ready)
        hand.moved(175, width: 360, risky: false, pulls: false)
        #expect(hand.ready, "it does not tremble at the point")
        hand.moved(160, width: 360, risky: false, pulls: false)
        #expect(!hand.ready && !ends())
    }
    @Test func aQuickOneIsSentAndOneThrownBackIsNot() {
        drag([10, 60, 95])
        #expect(!hand.ready && ends(1100))
        drag([10, 95])
        #expect(!ends(1100, cancelled: true))
        drag([10, 250])
        #expect(!ends(-900))
    }
    @Test func aRiskyOneIsHeldAtItsEnd() async {
        drag([10, 150, 300], risky: true)
        #expect(!hand.ready && hand.hold == 1, "it closes while it is held")
        #expect(!ends(3000) && hand.unsent, "however quick, going by is not enough")
        drag([10, 300, 200], risky: true)
        #expect(hand.hold == 0, "and opens when it leaves")
        drag([10, 150, 300], risky: true)
        try? await Task.sleep(for: .seconds(Hand.wait * 3))
        #expect(hand.ready && !ends(2500), "a stall is not a finger that waits")
        drag([10, 150, 300], risky: true)
        try? await Task.sleep(for: .seconds(Hand.wait * 3))
        #expect(hand.ready && ends() && !hand.unsent)
        drag([10, 150, 300], risky: true)
        #expect(hand.ended(cancelled: false, speed: .zero, rested: Hand.wait), "held, in an app that had no time to see it")
        drag([10, 150, 300], risky: true)
        #expect(!hand.ended(cancelled: true, speed: .zero, rested: 1))
        drag([10, 30], risky: true)
        #expect(!ends() && !hand.unsent, "a touch has nothing to say")
        drag([10, 300, 200], risky: true)
        try? await Task.sleep(for: .seconds(Hand.wait * 3))
        #expect(!hand.ready, "it has to stay there")
    }
    @Test func theKnobStartsWhereItWas() {
        drag([14])
        #expect(hand.push == 0)
        drag([14, 100])
        #expect(hand.push > 90)
        drag([-14, -120], pulls: true)
        #expect(hand.push == -120 && ends())
    }
}

@Suite struct ProseTests {
    @Test func chatMarkdown() {
        let blocks = Block.parse("## Done\nIt works\n- one\n2. two\n```\nlet x = 1\n\n```\n::chart{file=\"a.html\"}\n| a | b |\n|---|---|\n> quote\n```\nopen")
        #expect(blocks == [.title("Done"), .text("It works"), .item("one", mark: "•"), .item("two", mark: "2."), .code("let x = 1\n"), .row(["a", "b"]), .text("quote"), .code("open")])
    }
    @Test func onlyWebLinksWork() {
        func links(_ text: String) -> [URL] { Block.inline(text).runs.compactMap(\.link) }
        #expect(links("[a](https://example.com)").count == 1)
        #expect(links("[a](javascript:alert(1)) [b](tel:112) [c](file:///etc)").isEmpty)
        #expect(String(Block.inline("a **b** `c`").characters) == "a b c")
    }
}

@Suite struct LaneTests {
    private final class Count { var made = 0 }
    private struct Around: View {
        let hand: Hand, count: Count
        var body: some View {
            let _ = count.made += 1
            LaneView(label: "Blue") { .init(push: hand.push) }
        }
    }
    /// A card fits itself to the screen among several layouts, and all of them were made again at every step of a finger on a lane.
    @Test func aPushMakesOnlyTheLaneAgain() async throws {
        let hand = Hand(), count = Count(), scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: ViewThatFits(in: .vertical) { Around(hand: hand, count: count).frame(height: 5000); Around(hand: hand, count: count) })
        window.isHidden = false
        for _ in 0..<100 where count.made == 0 { try await Task.sleep(for: .milliseconds(20)) }
        try await Task.sleep(for: .milliseconds(300))
        let before = count.made
        #expect(before > 0)
        hand.began()
        for x in stride(from: 0.0, through: 200, by: 20) {
            hand.moved(x, width: 360, risky: false, pulls: true)
            window.layoutIfNeeded()
            try await Task.sleep(for: .milliseconds(20))
        }
        #expect(hand.push > 100 && count.made == before)
        window.isHidden = true
    }
}

@Suite struct EarTests {
    /// The same check as the web client: a hum in a quiet room is one phrase, with some room before it.
    @Test func phrasesAreCutByLoudness() {
        func frame(_ loud: Float) -> [Float] { (0..<Phrases.frame).map { loud * sin(Float($0) * 0.4) } }
        var phrases = Phrases(), events: [Phrases.Event] = []
        for _ in 0..<40 { if let e = phrases.feed(frame(0.002)) { events.append(e) } }
        #expect(events.isEmpty)
        for _ in 0..<20 { if let e = phrases.feed(frame(0.2)) { events.append(e) } }
        #expect(events == [.start])
        for _ in 0..<30 { if let e = phrases.feed(frame(0.002)) { events.append(e); break } }
        #expect(events == [.start, .end])
        // 12 before, counting the 4 that start it, 16 more and the pause.
        #expect(phrases.pcm.count == (12 + 16 + 24) * Phrases.frame * 2)
        for _ in 0..<40 { #expect(phrases.feed(frame(0.002)) == nil) }
    }
    @Test func aRoomThatNeverStopsIsNotAPerson() {
        func frame(_ loud: Float) -> [Float] { (0..<Phrases.frame).map { loud * sin(Float($0) * 0.4) } }
        var phrases = Phrases(), starts = 0
        for _ in 0..<20 { _ = phrases.feed(frame(0.001)) }
        for _ in 0..<3000 { if phrases.feed(frame(0.2)) == .start { starts += 1 } }
        #expect(starts == 1)
    }
}
