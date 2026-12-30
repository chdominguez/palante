import Foundation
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
    @Test func theHandFeelsEightSteps() {
        let steps = stride(from: 0.0, through: 300, by: 2).map { Reach.notch($0, width: 360, risky: true) }
        #expect(steps == steps.sorted())
        #expect(Set(steps) == Set(0...8))
        #expect(Reach.notch(268, width: 360, risky: true) == 7, "the last one is the answer")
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
