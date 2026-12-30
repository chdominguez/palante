import Foundation
import Testing
@testable import Deck

@Suite struct DeckModelTests {
    let service = SampleDeck(patience: .milliseconds(600))
    let model: DeckModel
    init() async {
        model = DeckModel(service)
        model.calm = true
        await model.refresh()
    }

    @Test func anAnswerCanBeUndoneAndComesBackOnScreen() async {
        #expect(model.shown?.id == "colour")
        await model.push(.option(1))
        #expect(model.shown?.id == "merge")
        #expect(model.toast?.step != nil)
        await model.back(model.toast?.step)
        #expect(model.shown?.id == "colour")
        #expect(service.log == ["colour = \(SampleDeck.colour.options[1].label)", "colour undone"])
        #expect(!model.canGoBack)
    }

    @Test func eachToastTakesBackItsOwnAnswer() async {
        await model.push(.option(0))
        let first = model.toast?.step
        await model.later()
        #expect(model.shown == nil)
        await model.back(first)
        #expect(model.shown?.id == "colour")
        await model.back()
        #expect(model.shown?.id == "merge")
        #expect(service.log.suffix(2) == ["colour undone", "merge back"])
    }

    @Test func aRemovedPhoneKeepsNothingOnScreen() async {
        service.broken = .unreachable
        await model.refresh()
        #expect(model.shown != nil, "a server that is away takes nothing")
        service.broken = .signIn
        await model.refresh()
        #expect(model.deck == nil && model.shown == nil && model.trouble == .signIn)
    }

    @Test func theUndoRunsOut() async {
        let short = DeckModel(SampleDeck(undoSeconds: 0.05))
        short.calm = true
        await short.refresh()
        await short.push(.option(0))
        try? await Task.sleep(for: .milliseconds(80))
        #expect(!short.canGoBack)
        await short.back()
        #expect(short.shown?.id == "merge")
    }

    @Test func askingSendsItAwayUntilTheReply() async {
        await model.later()
        await model.ask("why?")
        #expect(model.shown == nil && model.deck?.asked == 1)
        try? await Task.sleep(for: .milliseconds(700))
        await model.refresh()
        #expect(model.shown?.thread.last?.q == "why?")
    }

    @Test func ownWordsAreWrittenFirst() async {
        await model.push(.other)
        #expect(model.composer?.mode == .answer)
        model.composer?.text = "  "
        await model.submit()
        #expect(service.log.isEmpty)
        model.composer?.text = "purple"
        await model.submit()
        #expect(model.composer == nil && service.log == ["colour = purple"])
    }

    @Test func theFingerDecidesByDistance() async {
        await model.later() // merge: its first lane is risky
        func drag(_ x: CGFloat, _ lane: LaneID, cancelled: Bool = false) async {
            model.began(vertical: false, lane: lane)
            model.moved(CGSize(width: x, height: 0), width: 360)
            model.ended(cancelled: cancelled)
            try? await Task.sleep(for: .milliseconds(300))
        }
        let before = service.log.count
        await drag(240, .option(0))
        #expect(service.log.count == before, "a risky lane needs the whole way")
        await drag(300, .option(0), cancelled: true)
        #expect(service.log.count == before, "a touch the system took away is not an answer")
        await drag(-120, .option(0))
        #expect(model.composer?.mode == .ask && model.composer?.option == 0)
        model.closeComposer()
        await drag(300, .option(0))
        #expect(service.log.last == "merge = \(SampleDeck.merge.options[0].label)")
    }

    @Test func aCardStaysPutWhileTheFingerIsOnIt() async {
        model.began(vertical: false, lane: .option(0))
        try? await service.act("colour", .later)
        await model.refresh()
        #expect(model.shown?.id == "colour")
        model.ended(cancelled: true)
        await model.refresh()
        #expect(model.shown?.id == "merge")
    }

    @Test func aDeadServerKeepsTheCard() async {
        service.broken = .unreachable
        await model.push(.option(0))
        #expect(model.shown?.id == "colour" && model.sent == nil && model.trouble == .unreachable)
        service.broken = nil
        await model.refresh()
        #expect(model.trouble == nil)
    }
}

@Suite struct VoiceTests {
    let service = SampleDeck()
    let model: DeckModel
    init() async {
        model = DeckModel(service)
        model.calm = true
        await model.refresh()
    }
    private func hear(_ heard: Heard) async { await model.voice.obey(heard, on: model.shown) }

    @Test func aNamedLaneAnswers() async {
        await hear(Heard(do: .answer, option: 1, text: "blue"))
        #expect(service.log == ["colour = \(SampleDeck.colour.options[1].label)"])
        await hear(Heard(do: .back))
        #expect(model.shown?.id == "colour")
        await hear(Heard(do: .later))
        #expect(model.shown?.id == "merge")
    }
    @Test func otherWordsWaitUntilTheyAreSent() async {
        await hear(Heard(do: .draft, text: "when the docs"))
        await hear(Heard(do: .draft, text: "are done"))
        #expect(model.words == "when the docs are done" && service.log.isEmpty)
        await hear(Heard(do: .clear))
        #expect(model.words.isEmpty)
        await hear(Heard(do: .send))
        #expect(service.log.isEmpty)
        await hear(Heard(do: .draft, text: "purple"))
        await hear(Heard(do: .send))
        #expect(service.log == ["colour = purple"])
    }
    @Test func aPhraseBelongsToTheCardItBeganOn() async {
        let before = model.shown
        await model.later()
        await model.voice.obey(Heard(do: .answer, option: 0, text: "green"), on: before)
        #expect(service.log == ["colour later"])
    }
    @Test func aQuestionGoesToTheAgent() async {
        await hear(Heard(do: .ask, text: "why twice?"))
        #expect(service.log == ["colour ? why twice?"])
    }
    @Test func theComposerTakesTheWords() async {
        model.compose(.answer)
        await hear(Heard(do: .draft, text: "light"))
        await hear(Heard(do: .answer, option: 1, text: "blue"))
        #expect(model.composer?.text == "light blue" && service.log.isEmpty)
        await hear(Heard(do: .send))
        #expect(service.log == ["colour = light blue"])
    }
}

@Suite struct LessonTests {
    @Test func eachStepTakesOnlyItsGesture() async {
        let lesson = Lesson(), model = lesson.model
        model.calm = true
        await model.refresh()
        await model.later()
        #expect(lesson.step == .push && model.shown?.id == "colour")
        await model.push(.option(0))
        #expect(lesson.step == .undo)
        await model.back()
        #expect(lesson.step == .later)
        await model.push(.option(0))
        #expect(lesson.step == .later)
        await model.later()
        await model.back()
        #expect(lesson.step == .voice && model.shown?.id == "colour")
        model.voice.toggle()
        for _ in 0..<60 where lesson.step == .voice { try? await Task.sleep(for: .milliseconds(100)) }
        #expect(lesson.step == .details && model.shown?.id == "merge")
        model.openDetails()
        #expect(model.details != nil)
        model.details = nil
        model.closedDetails()
        model.pull(.option(0))
        #expect(model.composer?.text.isEmpty == false)
        await model.submit()
        #expect(lesson.step == .risky)
        for _ in 0..<40 where model.shown == nil { try? await Task.sleep(for: .milliseconds(100)); await model.refresh() }
        await model.push(.option(1))
        #expect(lesson.step == .risky)
        await model.push(.option(0))
        #expect(lesson.step == nil)
    }
}

@Suite struct AlertsTests {
    @Test func aReplyMakesACardNewAgain() {
        var card = SampleDeck.merge
        let seen: Set = [Alerts.key(card)]
        #expect(Alerts.fresh([card, SampleDeck.colour], seen: seen).map(\.id) == ["colour"])
        card.thread.append(Exchange(q: "why?", a: "because"))
        #expect(Alerts.fresh([card], seen: seen).count == 1)
    }
}
