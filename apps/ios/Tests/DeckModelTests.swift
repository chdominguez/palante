import AVKit
import Foundation
import SwiftUI
import Testing
import UserNotifications
import WebKit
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

    @Test func aNoticePutAwayLeavesItsAnswerToTakeBack() async {
        await model.push(.option(0))
        model.hideToast()
        #expect(model.toast == nil && model.canGoBack)
        await model.back()
        #expect(model.shown?.id == "colour")
        // The tutorial asks for a tap on it.
        model.gate = { _ in true }
        await model.push(.option(0))
        model.hideToast()
        #expect(model.toast?.step != nil)
    }

    /// To make a card takes longer than a frame, and that was felt when the one before it left.
    @Test func aCardIsNotMadeWhileAnotherLeaves() async {
        let cards = ["one", "two", "three", "four"].map { id in
            var card = SampleDeck.colour
            (card.id, card.notice) = (id, id)
            return card
        }
        let model = DeckModel(SampleDeck(cards))
        model.calm = true
        await model.refresh()
        for _ in 0..<100 where model.cards.count < 3 { try? await Task.sleep(for: .milliseconds(20)) }
        #expect(model.cards.map(\.id) == ["one", "two", "three"])
        await model.push(.option(0))
        #expect(model.shown?.id == "two" && !model.cards.contains { $0.id == "four" })
        for _ in 0..<100 where !model.cards.contains(where: { $0.id == "four" }) { try? await Task.sleep(for: .milliseconds(20)) }
        #expect(model.cards.contains { $0.id == "four" }, "it is ready before the next swipe")
        // Back, they are made already.
        await model.back()
        #expect(model.shown?.id == "one" && model.cards.contains { $0.id == "three" })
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
        func drag(_ x: CGFloat, _ lane: LaneID, held: Bool = true, speed: CGFloat = 0, cancelled: Bool = false) async {
            model.began(vertical: false, lane: lane)
            model.moved(CGSize(width: x, height: 0), width: 360)
            if held { try? await Task.sleep(for: .seconds(Hand.wait * 3)) }
            model.ended(cancelled: cancelled, speed: CGPoint(x: speed, y: 0))
            try? await Task.sleep(for: .milliseconds(300))
        }
        let before = service.log.count
        await drag(240, .option(0))
        #expect(service.log.count == before, "a risky lane needs the whole way")
        await drag(300, .option(0), held: false, speed: 4000)
        #expect(service.log.count == before && model.push == 0, "and a moment there")
        #expect(model.returned == .option(0), "and it says that nothing was sent")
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

@Suite(.serialized) struct EnclosureTests {
    let service = SampleDeck(undoSeconds: 0.05)
    let model: DeckModel
    init() async {
        model = DeckModel(service)
        model.calm = true
        NewAgent.draft = ""
        await model.refresh()
    }

    @Test func aScreenshotLetGoOverTheCardGoesWithTheAnswer() async {
        #expect(model.take([SampleDeck.screenshot()]))
        #expect(model.composer?.mode == .answer && model.composer?.files.items.count == 1)
        // Sent before it is there, it waits. With no words it is the answer.
        await model.submit()
        #expect(model.composer == nil && service.log == ["colour = Screenshot.png + Screenshot.png"], "\(service.log)")
    }

    @Test func whatDoesNotArriveIsNotLeftBehind() async {
        #expect(model.take([SampleDeck.screenshot()]))
        model.composer?.text = "Like this"
        service.broken = .offline
        await model.submit()
        #expect(model.composer?.files.items.first?.wrong != nil && model.composer?.sending == false && service.log.isEmpty)
        service.broken = nil
        await model.submit()
        #expect(service.log == ["colour = Like this + Screenshot.png"], "\(service.log)")
    }

    @Test func aCardWithNoWordsOfYourOwnLeavesItForANewAgent() async {
        let model = DeckModel(SampleDeck([.finished]))
        await model.refresh()
        #expect(model.take([SampleDeck.screenshot()]))
        #expect(model.composer == nil)
        #expect(await model.creating?.files.ready()?.map(\.name) == ["Screenshot.png"])
        // It is still there the next time.
        model.creating = nil
        model.create()
        #expect(model.creating?.files.sent.map(\.name) == ["Screenshot.png"])
        model.creating!.write("Fix this")
        model.creating!.choose("web")
        await model.creating!.submit()
        #expect(model.deck?.launches?.first?.files?.map(\.name) == ["Screenshot.png"] || model.creating == nil)
        model.create()
        #expect(model.creating?.files.items.isEmpty == true)
    }

    @Test func oneThatArrivesWithTheBoxClosedIsThereTheNextTime() async {
        model.create()
        model.creating!.write("Fix this")
        model.creating!.files.add([SampleDeck.screenshot()])
        model.creating = nil
        _ = await model.waiting?.ready()
        let later = DeckModel(service)
        await later.refresh()
        later.create()
        #expect(later.creating?.text == "Fix this" && later.creating?.files.sent.map(\.name) == ["Screenshot.png"])
        later.creating!.files.remove(later.creating!.files.items[0].id)
    }

    @Test func oneOverTheLimitOfTheServerStaysHere() async throws {
        let place = URL.temporaryDirectory.appending(path: "long.mov")
        try Data(count: 1_048_577).write(to: place)
        service.attachMB = 1
        await model.refresh()
        await #expect(throws: Trouble.tooLarge) { try await model.upload(place) }
        try Data(count: 1_048_576).write(to: place)
        #expect(try await model.upload(place).name == "long.mov")
    }

    @Test func aPhotoOfTheCameraBecomesOneThatAgentsSee() async throws {
        let place = URL.temporaryDirectory.appending(path: "IMG_1.HEIC")
        let image = UIGraphicsImageRenderer(size: CGSize(width: 64, height: 64)).image { UIColor.red.setFill(); $0.fill(CGRect(x: 0, y: 0, width: 64, height: 64)) }
        try #require(image.heicData()).write(to: place)
        let files = Enclosures { Sent(id: "1", name: $0.lastPathComponent) }
        files.add([place])
        #expect(await files.ready() == [Sent(id: "1", name: "IMG_1.jpg")])
    }

    @Test func aQuestionOfSeveralKeepsItsFiles() async {
        let service = SampleDeck([.export]), model = DeckModel(service)
        model.calm = true
        await model.refresh()
        #expect(model.take([SampleDeck.screenshot()]))
        await model.submit()
        #expect(model.half(.export)?.choices.first?.files?.map(\.name) == ["Screenshot.png"])
        #expect(model.half(.export)?.at == 1)
    }
}

@Suite(.serialized) struct NewAgentTests {
    let service = SampleDeck(undoSeconds: 0.2, patience: .milliseconds(100))
    let model: DeckModel
    init() async {
        NewAgent.draft = ""
        model = DeckModel(service)
        model.calm = true
        await model.refresh()
    }
    private func fill(_ task: String, _ repo: String?) -> NewAgent {
        model.create()
        model.creating!.write(task)
        if let repo { model.creating!.choose(repo) }
        return model.creating!
    }

    @Test func undoneItGivesTheWordsBackAndNothingStarts() async throws {
        await fill("Add a compact mode", "web").submit()
        await model.refresh()
        #expect(model.creating == nil && NewAgent.draft.isEmpty && model.deck?.waiting == 1)
        await model.back(model.toast?.step)
        #expect(model.creating?.text == "Add a compact mode" && model.creating?.repo == "web")
        try await Task.sleep(for: .milliseconds(400))
        #expect(service.log == ["undone: Add a compact mode"])
    }
    @Test func aClonedRepoIsChosenAndOneThatDoesNotComeSaysWhy() async throws {
        let box = fill("Add a compact mode", nil)
        await box.load()
        #expect(["https://a.example/b/c", "git@a.example:b/c.git", "acme/shop", " acme/shop "].allSatisfy(box.clones))
        #expect(!["shop", "/srv/shop", "~/shop", "my shop: one/two", ""].contains(where: box.clones))
        #expect(await box.bring("https:shop") == Say.notCloned(Clone(state: .failed, error: "address")) && box.cloning == nil)

        #expect(await box.bring("https://git.example.com/acme/lost-shop") == nil)
        #expect(box.cloning?.name == "lost-shop")
        await box.submit()
        #expect(model.creating === box, "not before it is there")
        await box.follow()
        #expect(box.cloning == nil && box.repo == nil && box.reason?.contains("lost-shop") == true && box.address == "https://git.example.com/acme/lost-shop")

        #expect(await box.bring("https://git.example.com/acme/garden-shop.git") == nil && box.reason == nil)
        await box.follow()
        #expect(box.repo == "garden-shop" && box.place == "garden-shop" && box.cloning == nil && box.address.isEmpty)
    }
    @Test func aCloneIsCancelledOrTakenUpAgain() async throws {
        let box = fill("Add a compact mode", nil)
        #expect(await box.bring("https://git.example.com/acme/garden-shop") == nil)
        let next = NewAgent(model)
        await next.load()
        #expect(next.cloning?.name == "garden-shop")
        next.cancel()
        #expect(next.cloning == nil)
        await box.follow()
        #expect(box.cloning == nil && box.repo == nil && box.reason == nil)
        #expect(try await service.repos().clones == [])
    }
    @Test func itSaysThatItRunsOnceAndTheRepoIsTheNextOne() async throws {
        await fill("Add a compact mode", "web").submit()
        try await Task.sleep(for: .milliseconds(500))
        model.say("")
        await model.refresh()
        #expect(model.toast?.running == "compact-mode" && service.log == ["web < Add a compact mode"])
        model.say("")
        await model.refresh()
        #expect(model.toast?.running == nil)
        model.create()
        await model.creating?.load()
        #expect(model.creating?.repo == "web" && model.creating?.text == "")
    }
    @Test func theLastModelIsTheNextOneAndUndoBringsItBack() async throws {
        let box = fill("Add a compact mode", "web")
        await box.loadPrograms()
        #expect(box.brain == Brain(program: "claude"), "the first program, with its own model")
        let router = try #require(model.programs?.programs.last)
        box.choose(router, router.models[0])
        box.push("high")
        await box.submit()
        await model.back(model.toast?.step)
        let brain = Brain(program: "open/router", model: "DeepSeek V4.1 Flash", effort: "high")
        #expect(model.creating?.brain == brain)
        model.creating = nil
        model.create()
        await model.creating?.loadPrograms()
        #expect(model.creating?.brain == brain && model.creating?.thinker?.efforts == ["none", "high"])
        model.creating?.choose(router, router.models[1])
        #expect(model.creating?.brain?.effort == nil, "an effort goes with its model")
    }
    @Test func aNewProjectKeepsItsNameUntilItIsInTheList() async throws {
        let box = fill("Start the shop", nil), found = try await box.look(for: "Corner shop")
        box.choose(try #require(found.id), new: Repo(id: found.id!, name: found.name))
        await box.load()
        #expect(box.repo == "new:corner-shop" && box.place == "corner-shop")
        await box.submit()
        await model.back(model.toast?.step)
        await model.creating?.load()
        #expect(model.creating?.place == "corner-shop")
    }
    @Test func oneThatDidNotStartComesBackWithTheReason() async throws {
        await fill("Please fail", "web").submit()
        try await Task.sleep(for: .milliseconds(500))
        model.say("")
        await model.refresh()
        let box = try #require(model.creating)
        #expect(box.text == "Please fail" && box.again && box.reason?.contains("The base branch is gone") == true)
        box.write("Please fail, or not")
        #expect(!box.again)
        model.creating = nil
        #expect(NewAgent.draft == "Please fail, or not")
        try await Task.sleep(for: .milliseconds(50))
        await model.refresh()
        #expect(model.deck?.launches == [])
    }
    @Test func aDeadServerKeepsTheWords() async {
        let box = fill("Add a compact mode", "web")
        service.broken = .offline
        await box.submit()
        #expect(model.creating === box && box.reason != nil && NewAgent.draft == "Add a compact mode")
    }
    @Test func aNamedRepoIsProposedButNeverOverOneChosenByHand() async {
        let box = fill("", nil)
        await box.submit()
        #expect(!box.picking, "without words there is nothing to send yet")
        box.hear(Dictated(text: "In web shop, fix the cart", repo: "web-shop"))
        #expect(box.repo == "web-shop" && service.log.isEmpty && model.deck?.waiting == 0)
        box.choose("api")
        box.hear(Dictated(text: "and in web the footer", repo: "web"))
        #expect(box.repo == "api" && box.text == "In web shop, fix the cart and in web the footer")
    }
}

@Suite(.serialized) struct StepTests {
    let service = SampleDeck([.export, SampleDeck.colour])
    let model: DeckModel
    var half: Half { model.half(.export)! }
    init() async {
        Half.saved = [:]
        model = DeckModel(service)
        model.calm = true
        await model.refresh()
    }

    @Test func nothingGoesUntilTheLastPushAndUndoKeepsTheAnswers() async {
        await model.push(.option(0))
        #expect(half.at == 1 && service.log.isEmpty)
        await model.push(.next)
        #expect(half.at == 1, "with nothing marked there is no going on")
        await model.push(.option(0))
        await model.push(.option(2))
        await model.push(.option(0))
        await model.push(.other)
        model.composer?.text = "the notes"
        await model.submit()
        #expect(half.at == 1 && half.choice == Choice(options: [2], text: "the notes") && model.composer == nil)
        await model.push(.next)
        await model.push(.option(1))
        #expect(service.log == ["export = CSV · Total, the notes · In the menu"])
        #expect(model.shown?.id == "colour")
        await model.back()
        #expect(model.shown?.id == "export" && half.at == 2)
        #expect(half.choices == [Choice(options: [0]), Choice(options: [2], text: "the notes"), Choice(options: [1])])
    }

    @Test func aCardLeftHalfWayGoesOnWhereItWas() async {
        await model.push(.option(1))
        await model.push(.option(1))
        await model.later()
        #expect(model.shown?.id == "colour")
        let again = DeckModel(service)
        again.calm = true
        await again.refresh()
        await again.bring("export")
        #expect(again.shown?.id == "export" && again.half(.export) == half && half.at == 1 && half.choice.options == [1])
        again.step(by: -1)
        #expect(again.half(.export)?.at == 0 && again.half(.export)?.choice.options == [1])
        var other = Card.export
        other.steps?.removeLast()
        #expect(model.half(other)?.choice.count == 0, "the agent asks something else now")
    }

    @Test func ownWordsTakeThePlaceOfTheOnlyAnswer() async {
        await model.push(.option(0))
        model.step(by: -1)
        await model.push(.other)
        #expect(model.composer?.about == "Which format do I export?")
        model.composer?.text = "PDF"
        await model.submit()
        #expect(half.at == 1 && half.choices[0] == Choice(text: "PDF"))
        await model.voice.obey(Heard(do: .draft, text: "Word"), on: model.shown, at: 0)
        #expect(half.choices[0].text == "PDF", "said for a question that was answered since")
        await model.voice.obey(Heard(do: .draft, text: "the notes"), on: model.shown, at: 1)
        #expect(half.choice.text == "the notes")
    }

    @Test func downGoesToTheQuestionBefore() async {
        await model.push(.option(0))
        model.began(vertical: true, lane: nil)
        model.moved(CGSize(width: 0, height: 150), width: 0)
        model.ended(cancelled: false)
        #expect(half.at == 0 && model.shown?.id == "export")
    }
}

@Suite struct LessonTests {
    @Test func eachStepTakesOnlyItsGesture() async {
        let lesson = Lesson(), model = lesson.model
        model.calm = true
        await model.refresh()
        // Each option on its own, and then the question.
        await model.push(.option(0))
        #expect(lesson.step == .next && model.post?.id == "button-0")
        model.forward()
        #expect(lesson.step == .next && model.post?.id == "button-1")
        model.forward()
        #expect(lesson.step == .push && model.shown?.id == "colour")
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

    @Test func aWrongOrShortGestureIsNoticed() async {
        let lesson = Lesson(), model = lesson.model
        model.calm = true
        await model.refresh()
        model.forward()
        model.forward()
        await model.later()
        #expect(lesson.misses == 1)
        model.began(vertical: false, lane: .option(0))
        model.moved(CGSize(width: 60, height: 0), width: 340)
        model.ended(cancelled: false)
        #expect(lesson.misses == 2)
        model.compose(.answer)
        #expect(lesson.misses == 3 && model.composer == nil && lesson.step == .push)
    }

    @Test func everyGestureHasItsPlace() async {
        let model = DeckModel(SampleDeck())
        model.calm = true
        #expect(model.cue(.push, folded: false) == nil)
        await model.refresh()
        #expect(model.cue(.push, folded: false) == .push(.option(0), far: false))
        #expect(model.cue(.ask, folded: false) == .pull(.option(0)))
        #expect(model.cue(.later, folded: false) == .up && model.cue(.later, folded: true) == .tap(.later(card: "colour")))
        // Nothing risky on this card, and nothing to take back yet.
        #expect(model.cue(.risky, folded: false) == nil && model.cue(.undo, folded: false) == nil && model.cue(.back, folded: false) == nil)
        await model.push(.option(0))
        #expect(model.cue(.undo, folded: false) == .tap(.undo) && model.cue(.back, folded: false) == .down)
        #expect(model.cue(.risky, folded: false) == .push(.option(0), far: true))
    }

    /// A hand that stops short would teach a push that does nothing.
    @Test func theHandGoesFarEnough() {
        let lane = CGRect(x: 20, y: 0, width: 315, height: 58)
        #expect(Reach.pushed(Place(lane: lane).move.width, width: lane.width, risky: false))
        #expect(!Reach.pushed(Place(lane: lane).move.width, width: lane.width, risky: true))
        #expect(Reach.pushed(Place(lane: lane, far: true).move.width, width: lane.width, risky: true))
        let spots = Spots()
        spots.size = CGSize(width: 355, height: 480)
        spots.frames[.lane(.option(0), card: "a")] = lane
        #expect(Reach.pulled(Place(.pull(.option(0)), card: "a", spots: spots)!.move.width))
        #expect(Place(.up, card: "a", spots: spots)!.move.height < -Reach.away && Place(.down, card: "a", spots: spots)!.move.height > Reach.away)
    }

    @Test func whatWasSkippedIsLeftForTheDeck() {
        defer { Skipped.steps = [] }
        Skipped.leave(at: .voice, first: true)
        #expect(Skipped.steps == [.voice, .details, .ask, .risky])
        Skipped.forget(.risky)
        #expect(Skipped.steps == [.voice, .details, .ask])
        // Again from the settings: only what was still not known.
        Skipped.leave(at: .push, first: false)
        #expect(Skipped.steps == [.voice, .details, .ask])
        Skipped.leave(at: nil, first: false)
        #expect(Skipped.steps.isEmpty)
        Skipped.leave(at: .next, first: true)
        #expect(Skipped.steps == Lesson.Step.allCases)
    }
}

@Suite struct NowTests {
    @Test func theBarAndTheTimeOfEachRow() {
        let now = Date(timeIntervalSince1970: 1000)
        let row = Now.Row(id: "a", name: "a", state: .running, since: 400_000, until: 1_600_000)
        #expect(row.gone(at: now) == 0.5 && row.left(at: now) == .seconds(600))
        #expect(row.gone(at: now + 700) == 1 && row.left(at: now + 700) == .seconds(-100))
        #expect(Now.Row(id: "b", name: "b", state: .working, since: 400_000).gone(at: now) == nil)
        #expect(Now.Row(id: "b", name: "b", state: .working, since: 400_000).taken(at: now) == .seconds(600))
    }
    @Test func theCountTakesTheWorkWhenTheServerSendsIt() {
        var deck = Deck(asked: 2, launches: [Launch(id: "l", where: "web", repo: "web", task: "x")])
        #expect(deck.waiting == 3, "a server from before")
        deck.working = 4
        #expect(deck.waiting == 5)
    }
}

@Suite struct WaitingTests {
    private func wait(_ model: DeckModel, _ service: Waiting) async -> Task<Void, Never> {
        let before = service.waited.count, task = Task { await model.follow() }
        while service.waited.count == before { await Task.yield() }
        return task
    }

    @Test func aChangeComesWithoutAskingForIt() async {
        let service = Waiting(), model = DeckModel(service)
        model.calm = true
        await model.refresh()
        #expect(model.shown?.id == "colour" && service.asked == 1)
        var task = await wait(model, service)
        service.give(nil)
        await task.value
        #expect(model.deck?.tag == "1" && service.asked == 1, "nothing new, and nothing more was asked")
        task = await wait(model, service)
        service.give(Deck(cards: [SampleDeck.merge], tag: "2"))
        await task.value
        #expect(model.shown?.id == "merge" && service.waited == ["1", "1"] && service.asked == 1)
        task = await wait(model, service)
        service.fail()
        await task.value
        #expect(model.trouble == nil && service.asked == 2, "a line that is cut is not a server that is down")
    }

    @Test func whatComesDuringAnAnswerDoesNotBringTheOldDeckBack() async {
        let service = Waiting(), model = DeckModel(service)
        model.calm = true
        await model.refresh()
        let task = await wait(model, service), old = service.now
        await model.push(.option(0))
        #expect(model.deck?.tag == "act" && model.shown?.id == "merge")
        service.give(old)
        await task.value
        #expect(model.deck?.tag == "act" && model.shown?.id == "merge")
    }

    @Test func aNoticeOpensItsCard() async {
        let model = DeckModel(Waiting())
        model.calm = true
        await model.open(Notice(id: "merge"))
        #expect(model.shown?.id == "merge")
        await model.open(Notice(id: "gone"))
        #expect(model.shown?.id == "merge", "one that was answered elsewhere leaves what there was")
    }

    @Test func aCardThatIsWrittenAgainStaysOnScreen() async {
        let service = Waiting(), model = DeckModel(service)
        model.calm = true
        service.now.cards[1].notice = "agent"
        await model.open(Notice(id: "merge", place: "agent"))
        service.now.cards[1].id = "new"
        await model.refresh()
        #expect(model.shown?.id == "new")
    }

    @Test func aNoticeFollowsItsCardAndNeverAnswersAnotherQuestion() {
        var card = SampleDeck.merge
        card.id = "new"
        card.notice = "agent"
        let notice = Notice(id: "old", place: "agent", question: card.question, options: card.options.map(\.label))
        #expect(notice.card(in: Deck(cards: [SampleDeck.colour, card]))?.id == "new")
        card.options.swapAt(0, 1)
        let moved = notice.answer(.answer(option: 1), in: Deck(cards: [card]))
        #expect(moved?.card == "new" && moved?.action == .answer(option: 0), "by its words and not by its place")
        #expect(notice.answer(.answer(option: 0), in: Deck(cards: [card])) == nil, "what is risky is never answered from here")
        card.question = "Something else?"
        #expect(notice.answer(.answer(option: 1), in: Deck(cards: [card])) == nil)
        #expect(notice.answer(.reply("yes"), in: Deck(cards: [card])) == nil)
        #expect(notice.answer(.reply("yes"), in: Deck()) == nil)
    }
}

@Suite(.serialized) struct AlertsTests {
    @Test func aNoticeHasTheButtonsOfItsCard() async throws {
        let note = Alerts.note(SampleDeck.merge)
        await Choices.offer(on: note)
        #expect(note.categoryIdentifier == "card-merge")
        let actions = try #require(await UNUserNotificationCenter.current().notificationCategories().first { $0.identifier == "card-merge" }).actions
        #expect(actions.map(\.identifier) == [Choices.open, "option-1", Choices.write])
        #expect(actions[0].options.contains(.foreground), "what is risky opens its card")
        #expect(actions.dropFirst().allSatisfy { $0.options.contains(.authenticationRequired) })
        var asks = SampleDeck.merge
        asks.picker = true
        let plain = Alerts.note(asks)
        await Choices.offer(on: plain)
        #expect(plain.categoryIdentifier.isEmpty)
    }

    @Test func aNoticeSoundsLikeTheApp() throws {
        #expect(Alerts.note(SampleDeck.merge).sound == UNNotificationSound(named: Alerts.sound))
        let file = try AVAudioFile(forReading: #require(Bundle.main.url(forResource: Alerts.sound.rawValue, withExtension: nil)))
        #expect(file.length > 0 && Double(file.length) / file.fileFormat.sampleRate < 30, "iOS plays its own instead of a longer one")
    }

    @Test func aReplyMakesACardNewAgain() {
        var card = SampleDeck.merge
        let seen: Set = [Alerts.key(card)]
        #expect(Alerts.fresh([card, SampleDeck.colour], seen: seen).map(\.id) == ["colour"])
        card.thread.append(Exchange(q: "why?", a: "because"))
        #expect(Alerts.fresh([card], seen: seen).count == 1)
    }
}

/// What agents made goes by, and the questions come up over it.
@Suite struct FeedTests {
    private func swipe(_ model: DeckModel, _ x: CGFloat = 0, _ y: CGFloat = 0, speed: CGPoint = .zero) {
        model.began(vertical: y != 0, lane: nil)
        model.moved(CGSize(width: x, height: y), width: 0)
        model.ended(cancelled: false, speed: speed)
    }
    private func deck(_ cards: [Card], _ posts: [Post] = []) async -> (SampleDeck, DeckModel) {
        let service = SampleDeck(cards), model = DeckModel(service)
        service.posts = posts
        model.calm = true
        await model.refresh()
        return (service, model)
    }
    /// What a swipe starts ends a little later.
    private func until(_ done: () -> Bool) async { for _ in 0..<50 where !done() { try? await Task.sleep(for: .milliseconds(20)) } }
    private func post(_ id: String, by: String = "a", batch: String = "1") -> Post { Post(id: id, by: by, agent: by, batch: batch, title: id) }

    @Test func aQuestionComesAfterItsOwnAndGoesBackToIt() async {
        let (service, model) = await deck([.spring, SampleDeck.colour], Post.samples)
        #expect(model.here == .post("hill") && model.shown == nil)
        swipe(model, 0, -40)
        #expect(model.here == .post("hill") && model.drag == 0, "too short")
        swipe(model, 0, -40, speed: CGPoint(x: 0, y: -900))
        #expect(model.here == .post("lake"), "a flick")
        swipe(model, 0, -200, speed: CGPoint(x: 0, y: 900))
        #expect(model.here == .post("lake"), "it went back")
        swipe(model, 0, -200)
        #expect(model.here == .post("mail"))
        #expect(model.level(of: .post("lake")) == -model.stage.height, "the one before left upwards")

        model.began(vertical: true, lane: nil)
        model.moved(CGSize(width: 0, height: -200), width: 0)
        #expect(model.level(of: .post("mail")) == -200 && model.level(of: .card("letter")) == model.stage.height - 200, "the question is the next screen")
        model.ended(cancelled: false)
        #expect(model.shown?.id == "letter" && model.post == nil)
        swipe(model, 200)
        #expect(model.shown?.id == "letter" && service.log.isEmpty, "nothing is at its side")

        for id in ["mail", "lake", "hill"] {
            swipe(model, 0, 200)
            await until { model.here == .post(id) }
            #expect(model.here == .post(id))
        }
        for next in [Screen.post("lake"), .post("mail"), .card("letter")] { swipe(model, 0, -200); #expect(model.here == next) }
        model.look(at: model.about("letter")[0])
        #expect(model.here == .post("hill"))
        for next in [Screen.post("lake"), .post("mail"), .card("letter")] { swipe(model, 0, -200); #expect(model.here == next) }
        await model.push(.option(2))
        #expect(service.log == ["letter = Change a picture"] && model.here == .card("colour"))
        await until { service.seen.count == 3 }
        #expect(Set(service.seen) == ["hill", "lake", "mail"])
    }

    @Test func whatWasSeenLongAgoIsStillRightBeforeItsQuestion() async {
        let service = SampleDeck([.reel]), model = DeckModel(service)
        service.posts = Post.reel
        try? await service.see(Post.reel.map(\.id))
        model.calm = true
        await model.refresh()
        #expect(model.shown?.id == "reel")
        for id in ["wide", "tall", "report", "scroll", "ad", "square"] {
            swipe(model, 0, 200)
            await until { model.here == .post(id) }
            #expect(model.here == .post(id))
        }
    }

    @Test func anOptionIsChosenFromItsPicture() async {
        let (service, model) = await deck([.reel, SampleDeck.colour], Post.reel)
        #expect(model.facing == nil && model.lanes == nil, "a photo of no option")
        for _ in 0..<4 { swipe(model, 0, -200) }
        #expect(model.here == .post("tall") && model.facing?.id == "reel" && model.lanes == "post:tall")
        #expect(model.picture("The wide one", in: .reel)?.id == "wide" && model.picture("Neither", in: .reel) == nil)
        await model.push(.option(0))
        #expect(service.log == ["reel = The tall one"] && model.here == .card("colour"), "the rest of its pictures go with it")
        await model.back()
        #expect(model.shown?.id == "reel" && model.sent == nil && service.log.last == "reel undone")
        swipe(model, 0, 200)
        await until { model.here == .post("wide") }
        #expect(model.here == .post("wide"))
        model.pull(.option(1))
        #expect(model.composer?.card.id == "reel" && model.composer?.about == "The wide one")
    }

    @Test func aNoticeBeginsWithWhatItsQuestionShows() async {
        let (service, model) = await deck([SampleDeck.colour, .reel], Post.reel)
        #expect(model.shown?.id == "colour")
        try? await service.see(["square", "ad"])
        await model.open(Notice(id: "reel"))
        for next in [Screen.post("scroll"), .post("report"), .post("tall"), .post("wide"), .card("reel")] {
            #expect(model.here == next)
            if next != .card("reel") { swipe(model, 0, -200) }
        }
        #expect(model.passed.map(\.screen) == ["square", "ad", "scroll", "report", "tall", "wide"].map(Screen.post))
    }

    @Test func whatComesForTheQuestionOnScreenIsRightBeforeIt() async {
        let (service, model) = await deck([.spring], [])
        #expect(model.shown?.id == "letter")
        service.posts = Post.samples
        await model.refresh()
        #expect(model.shown?.id == "letter" && !model.about("letter").isEmpty)
        let last = model.about("letter").last.map { Screen.post($0.id) }
        swipe(model, 0, 200)
        await until { model.here == last }
        #expect(model.here == last)
    }

    @Test func aQuestionPassedByWaitsAndIsOneSwipeAway() async {
        let (service, model) = await deck([SampleDeck.colour, SampleDeck.merge])
        swipe(model, 0, -200)
        for _ in 0..<20 where model.shown?.id != "merge" { try? await Task.sleep(for: .milliseconds(20)) }
        #expect(model.shown?.id == "merge")
        await model.later()
        #expect(model.here == nil && model.deck?.later.count == 2)
        await model.back()
        await model.back()
        #expect(model.shown?.id == "colour" && service.log == ["colour later", "merge later", "merge back", "colour back"])
        await model.later()
        #expect(model.shown?.id == "merge", "what was gone back over comes next again")
    }

    @Test func aServerThatIsAwayDoesNotHoldTheFeed() async {
        let (service, model) = await deck([.spring], Post.samples)
        service.broken = .unreachable
        swipe(model, 0, -200)
        #expect(model.here == .post("lake"))
        await model.refresh()
        #expect(model.here == .post("lake") && service.seen.isEmpty)
        service.broken = nil
        await model.refresh()
        #expect(service.seen == ["hill"], "what was seen is told later")
        #expect(model.here == .post("lake"))
    }

    @Test func whatComesInDoesNotGetBetweenAThingAndItsQuestion() async {
        let urgent = Card(id: "urgent", question: "Stop it?", options: [.init(label: "Stop")])
        let posts = [post("one", by: "letter"), post("two", by: "letter")]
        let (service, model) = await deck([.spring], posts)
        try? await service.act("letter", .back)
        service.add(urgent)
        await model.refresh()
        #expect(model.deck?.feed?.items.first?.card == "urgent" && model.here == .post("one"))
        for next in [Screen.post("two"), .card("letter")] { swipe(model, 0, -200); #expect(model.here == next) }
        await model.push(.option(0))
        #expect(model.here == .card("urgent"))
    }

    @Test func aNewerVersionTakesThePlaceOfTheOneOnScreen() async {
        func version(_ id: String) -> Post { var post = post(id); post.file = Attachment(id: "f", name: "a.png", kind: "image"); return post }
        let (service, model) = await deck([], [version("old")])
        #expect(model.here == .post("old"))
        service.posts = [version("new")]
        await model.refresh()
        #expect(model.here == .post("new"))
    }

    @Test func theEndScrollsWhenItComesBackBeforeTheOldOneIsGone() {
        let spots = Spots()
        spots.mark("end", scrolls: true)
        spots.mark("end", scrolls: true)
        spots.mark("end", scrolls: false)
        #expect(spots.scrolls(nil, at: .zero))
        spots.mark("end", scrolls: false)
        #expect(!spots.scrolls(nil, at: .zero))
    }

    @Test func theEndKeepsWhatWentBy() async {
        let (service, model) = await deck([], [post("one"), post("two", batch: "2")])
        swipe(model, 0, -200)
        swipe(model, 0, -200)
        #expect(model.here == nil && model.history.map(\.id) == ["two", "one"])
        swipe(model, 0, -200)
        #expect(model.here == nil && model.drag == 0)
        model.open(model.history[1])
        #expect(model.here == .post("one"))
        swipe(model, 0, -200)
        #expect(model.here == nil)
        // While somebody looks through it nothing new covers it.
        model.browsing = true
        service.posts.append(post("three", batch: "3"))
        await model.refresh()
        #expect(model.here == nil)
        model.browsing = false
        await model.refresh()
        #expect(model.here == .post("three"))
    }

    @Test func aServerFromBeforeTheFeedShowsThePicturesOfACardBeforeIt() async {
        let (service, model) = await deck([.story, SampleDeck.colour])
        #expect(model.here == .post("story/0"))
        for _ in 0..<3 { swipe(model, 0, -200) }
        #expect(model.shown?.id == "story" && model.about("story").map(\.title) == ["Side panel", "Top bar", "Bottom sheet"])
        #expect(model.parts(of: model.about("story")[0]).sorted() == ["Bottom sheet", "Side panel", "Top bar"])
        await model.push(.option(2))
        #expect(service.log.last == "story = Bottom sheet" && service.seen.isEmpty)
    }

    @Test func aPictureIsAsWideAsTheScreenAndALongOneGoesBy() {
        let phone = CGSize(width: 400, height: 870)
        func fit(_ width: CGFloat, _ height: CGFloat, page: Bool = false, film: Bool = false, whole: Bool = false) -> Fit { Fit(CGSize(width: width, height: height), page: page, film: film, whole: whole, on: phone, head: 120, foot: 150) }
        let film = fit(1080, 1920, film: true)
        #expect(film.size.width == 400 && film.top == 0)
        #expect(fit(1170, 2532, film: true).size.height == 600, "its end is not under its words")
        let wide = fit(1600, 900)
        #expect(wide.size == CGSize(width: 400, height: 225) && wide.top == 307.5 && wide.travel == 0)
        for (width, height) in [(1170.0, 2532.0), (1080, 1920), (1000, 1000), (1200, 1600), (400, 700)] {
            let all = fit(width, height)
            #expect(all.top >= 120 && all.top + all.size.height <= 720 && all.travel == 0, "between the buttons and its words")
        }
        #expect(fit(400, 3000).travel == 2400 && fit(400, 3000).top == 120)
        #expect(fit(372, 900, page: true).travel == 300 && fit(372, 900, page: true, whole: true).travel == 0, "one of several is compared, any other is read")
        let page = fit(372, 2000, page: true)
        #expect(page.size.width == 372 && page.top == 120 && page.travel == 1400)
        #expect(fit(372, 400, page: true).travel == 0)
    }

    @Test func twoFingersBringAPictureNearerUntilTheyLetGo() {
        let nearer = Nearer(), stage = CGSize(width: 400, height: 800)
        func pinch(_ scale: CGFloat) { nearer.follow(Pinch.Hold(scale: scale, start: CGPoint(x: 100, y: 200), now: CGPoint(x: 130, y: 180)), on: stage, calm: true) }
        pinch(3)
        #expect(nearer.scale == 3 && nearer.anchor == UnitPoint(x: 0.25, y: 0.25) && nearer.by == CGSize(width: 30, height: -20), "it grows from between the fingers and goes with them")
        pinch(0.5)
        #expect(nearer.scale == 1, "never smaller than its place")
        pinch(20)
        #expect(nearer.scale == 8)
        nearer.follow(nil, on: stage, calm: true)
        #expect(nearer.scale == 1 && nearer.by == .zero)
    }
}

/// The pictures, the films and the files of a card. One at a time: the sound of the phone is only one.
@Suite(.serialized) struct StoryTests {
    @Test func eachOptionGetsAPictureOfItsPart() async throws {
        let model = DeckModel(SampleDeck([.story]))
        var look = EnvironmentValues()
        look.displayScale = 3
        var seen: Set<Data> = []
        let parts = Card.story.made
        for shot in parts {
            let image = try await model.pictures.picture(shot, parts: parts.compactMap(\.shot?.mark), look: look, room: CGSize(width: 360, height: 560)).image
            // A phone of 240 by 480 and its margin, and not the titles nor the other two.
            #expect(abs(image.size.width - 262) < 4 && abs(image.size.height - 502) < 4, "\(shot.title): \(image.size)")
            seen.insert(image.pngData() ?? Data())
        }
        #expect(seen.count == 3)
    }

    @Test func aFilmGoesOnAgainAndAgainUntilItsScreenIsLeft() async throws {
        let model = DeckModel(SampleDeck([.film])), made = Card.film.made
        #expect(made.map(\.file?.id) == ["ad", "cover"])
        let film = try await Film(model.pictures.url(made[0]))
        film.play()
        var seen: [Double] = []
        for _ in 0..<60 { try await Task.sleep(for: .milliseconds(100)); seen.append(film.player.currentTime().seconds) }
        #expect(zip(seen, seen.dropFirst()).contains { $0 > 1 && $1 < 1 }, "it began again: \(seen.last ?? 0)")
        #expect(film.player.rate == 1 && !film.player.isMuted)
        film.rewind()
        for _ in 0..<50 where film.player.currentTime().seconds >= 0.1 { try await Task.sleep(for: .milliseconds(100)) }
        #expect(film.player.rate == 0 && film.player.currentTime().seconds < 0.1)
        UserDefaults.standard.set(false, forKey: "sound")
        film.play()
        #expect(!Film.loud("video") && Film.loud("audio"))
        UserDefaults.standard.removeObject(forKey: "sound")
        #expect(film.player.isMuted)
        film.pause()
    }

    @Test func aFilmOnlyTakesTheSoundOfThePhoneWhenItIsHeard() async throws {
        let audio = AVAudioSession.sharedInstance()
        // In turn, like the app: the film of the test before may still be changing it.
        @Sound func microphone() throws { try AVAudioSession.sharedInstance().setCategory(.playAndRecord, options: .mixWithOthers) }
        func now(_ wanted: AVAudioSession.Category) async -> Bool {
            for _ in 0..<100 where audio.category != wanted { try? await Task.sleep(for: .milliseconds(50)) }
            return audio.category == wanted
        }
        try await microphone()
        await Sound.film(false)
        #expect(audio.category == .playAndRecord, "the microphone goes on")
        await Sound.film(true)
        #expect(audio.category == .playback)

        // Open in the whole screen without sound, and then its own button.
        let url = try await SampleDeck().file(Attachment(id: "ad", name: "ad.mp4", kind: "video", at: "ad.mp4"), of: "film")
        // The player can say the same twice.
        var heard: [Bool?] = []
        let scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: FilmView(url: url, loud: false).environment(\.hears, Hears { if heard.isEmpty || heard.last! != $0 { heard.append($0) } }))
        window.isHidden = false
        #expect(await now(.ambient), "it obeys the silence of the phone")
        func inside(_ from: UIViewController) -> AVPlayerViewController? { from as? AVPlayerViewController ?? from.children.lazy.compactMap(inside).first }
        var player: AVPlayer?
        for _ in 0..<100 where player?.rate != 1 { player = window.rootViewController.flatMap(inside)?.player; try await Task.sleep(for: .milliseconds(50)) }
        #expect(player?.rate == 1 && player?.isMuted == true)
        // The film is short.
        func again() async { await player?.seek(to: .zero); player?.play() }
        // With the microphone open, and shut again.
        try await microphone()
        await again()
        await Sound.unhear()
        try await Task.sleep(for: .milliseconds(300))
        #expect(audio.category == .ambient && player?.rate == 1, "it goes on when the microphone is shut")
        try await microphone()
        await again()
        player?.isMuted = false
        #expect(await now(.playback), "asked for, it is heard also in silence")
        try await Task.sleep(for: .milliseconds(300))
        #expect(player?.rate == 1, "and it goes on")
        #expect(heard == [false, true])
        player?.isMuted = true
        #expect(await now(.ambient), "quiet again, the microphone can go on")
        try await Task.sleep(for: .milliseconds(100))
        #expect(heard == [false, true, false])
        window.rootViewController = UIViewController()
        for _ in 0..<40 where heard.count < 4 { try await Task.sleep(for: .milliseconds(50)) }
        #expect(heard == [false, true, false, nil])
        window.isHidden = true
    }

    @Test func aFilmHasTheSoundAndNothingIsHeardUnderAnotherScreen() async {
        let model = DeckModel(SampleDeck([.film]))
        await model.refresh()
        model.sound("a", true)
        model.sound("b", true)
        model.sound("a", false)
        #expect(model.playing == "b", "the one before says late that it ended")
        model.sound("b", false)
        #expect(model.playing == nil && !model.covered)
        model.sound("a", true)
        #expect(model.loud)
        model.sound("b", true, loud: false)
        #expect(model.playing == "b" && !model.loud, "the microphone can go on")
        model.sound(DeckModel.file, true)
        #expect(model.loud && model.covered, "a file that is heard stops the film under it")
        model.sound(DeckModel.file, true, loud: false)
        #expect(!model.loud && model.covered, "without sound the microphone can go on, and it is still open")
        model.sound(DeckModel.file, false)
        #expect(!model.loud && !model.covered)
        model.looking = true
        #expect(model.covered)
    }

    @Test func aPictureKeepsAllTheWordsUnderIt() async throws {
        func part(_ name: String) -> String {
            "<section><h2>" + name + "</h2><div style='width:240px;height:200px;background:#246'></div><p style='margin:0;width:240px;line-height:20px'><b>Risk</b> one<br>two<br>three</p></section>"
        }
        let html = "<!doctype html>" + part("A") + part("B")
        let (image, rest) = try await Cage.draw(html, part: "A", of: ["A", "B"], look: EnvironmentValues(), room: CGSize(width: 360, height: 560))
        #expect(rest.isEmpty)
        #expect(abs(image.size.width - 260) < 4 && abs(image.size.height - 280) < 4, "\(image.size)")
    }

    @Test func aPageThatTheSystemStopsIsDrawnOnceMoreInAnotherView() async throws {
        var views: [WKWebView] = []
        func draw(failing times: Int, _ code: WKError.Code = .unknown) async throws -> UIImage {
            views = []
            return try await Cage.draw("<!doctype html><div style='width:240px;height:200px;background:#246'></div>", part: nil, of: [], look: EnvironmentValues(), room: CGSize(width: 360, height: 560)) {
                views.append($0)
                if views.count <= times { throw WKError(code) }
            }.image
        }
        #expect(try await draw(failing: 1).size.height > 190)
        #expect(views.count == 2 && views[0] !== views[1])
        // Not for ever, and not for what the page itself does wrong.
        await #expect(throws: WKError.self) { try await draw(failing: 2) }
        #expect(views.count == 2)
        await #expect(throws: WKError.self) { try await draw(failing: 1, .javaScriptExceptionOccurred) }
        #expect(views.count == 1)
    }

    @Test func aLongPageIsThereToItsEndAtItsSize() async throws {
        let room = CGSize(width: 360, height: 560)
        func draw(_ body: String) async throws -> (image: UIImage, rest: [Pictures.Sheet]) { try await Cage.draw("<!doctype html><body style='margin:0'>" + body, part: nil, of: [], look: EnvironmentValues(), room: room) }
        func high(_ all: (image: UIImage, rest: [Pictures.Sheet])) -> CGFloat { all.rest.reduce(all.image.size.height) { $0 + $1.size.height } }
        let words = String(repeating: "<p>" + String(repeating: "Something to read. ", count: 20) + "</p>", count: 60)
        let long = try await draw(words + "<div style='height:100vh;background:#eee'></div><div style='height:300px;background:#00f'></div>")
        #expect(!long.rest.isEmpty && long.image.size.width <= 380 && abs(long.image.size.height / long.image.size.width - 3 * 560 / 360) < 0.05, "\(long.image.size)")
        #expect(high(long) > 8000, "\(high(long))")
        let last = try #require(await long.rest.last?.load()), at = CGPoint(x: last.size.width / 2, y: last.size.height - 60)
        #expect(Self.colour(of: last, at: at) == [0, 0, 255], "the end of the page is at the end of the picture")
        // A letter of a fixed width is not cut at its side, which is the left one where it is read from the right.
        for side in ["ltr", "rtl"] {
            let letter = try await draw("<html dir=\(side)><table width=600 style='background:#fff'><tr><td>" + words + "</table>")
            #expect(!letter.rest.isEmpty && letter.image.size.width >= 600 && letter.image.size.width < 640, "\(side) \(letter.image.size)")
        }
        let wide = try await draw("<div style='width:1200px;height:500px;background:#246'></div>")
        #expect(wide.rest.isEmpty && wide.image.size.width >= 1200, "\(wide.image.size)")
        let band = try await draw("<div style='height:200px;background:linear-gradient(#246,#468)'></div><p>Under it</p>")
        #expect(band.image.size.height > 220, "a band with no flat colour is part of it: \(band.image.size)")
    }
    private static func colour(of image: UIImage, at: CGPoint) -> [UInt8] {
        let dot = CGContext(data: nil, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
        let whole = image.cgImage!, scale = CGFloat(whole.width) / image.size.width
        dot.draw(whole.cropping(to: CGRect(x: at.x * scale, y: at.y * scale, width: 1, height: 1))!, in: CGRect(x: 0, y: 0, width: 1, height: 1))
        // What is packed for the disk is a little off.
        return (0..<3).map { let value = dot.data!.load(fromByteOffset: $0, as: UInt8.self); return value < 12 ? 0 : value > 243 ? 255 : value }
    }

    @Test func aDocumentHasAllItsPages() async throws {
        let place = URL.temporaryDirectory.appending(path: "three.pdf"), page = CGRect(x: 0, y: 0, width: 200, height: 280)
        try UIGraphicsPDFRenderer(bounds: page).pdfData { pdf in
            for colour in [UIColor.red, .green, .blue] { pdf.beginPage(); colour.setFill(); pdf.fill(page) }
        }.write(to: place)
        let pictures = Pictures { _ in place }
        let all = try await pictures.picture(Post(id: "three", file: Attachment(id: "three", name: "three.pdf", kind: "pdf")), look: EnvironmentValues(), room: CGSize(width: 360, height: 560))
        #expect(all.rest.count == 2 && abs(all.size.height / all.size.width - 3 * 1.4) < 0.02, "\(all.size)")
        let last = try #require(await all.rest.last?.load())
        #expect(Self.colour(of: last, at: CGPoint(x: last.size.width / 2, y: last.size.height / 2)) == [0, 0, 255])
    }

    @Test func aFileIsReadToItsEndInPieces() async throws {
        let place = URL.temporaryDirectory.appending(path: "long.txt")
        let text = (1...5000).map { "line \($0)" }.joined(separator: "\n") + "\n" + String(repeating: "x", count: 9000) + "\n\nthe end"
        try Data(text.utf8).write(to: place)
        let pieces = try await Block.read(place, markdown: false).map { block in if case .text(let words) = block { words } else { "" } }
        #expect(pieces.joined().filter { $0 != "\n" } == text.filter { $0 != "\n" } && pieces.last?.hasSuffix("the end") == true)
        #expect(pieces.allSatisfy { $0.utf8.count <= 4000 })
        try Data("# One\n\nTwo\n\n```\n\(text)\n```\n\nThree".utf8).write(to: place)
        let blocks = try await Block.read(place, markdown: true)
        #expect(blocks.first == .title("One") && blocks.last == .text("Three") && blocks.count > 100)
    }

    @Test func whatIsReadIsMovedFirstAndItsEdgeWaitsForAMoment() {
        let spots = Spots()
        #expect(!spots.reads("a", down: false, now: 10), "nothing to read")
        spots.edges["a"] = .init(high: true, low: false)
        #expect(spots.reads("a", down: false, now: 10) && !spots.reads("a", down: true, now: 10), "it goes on down, and back from its top")
        spots.edges["a"] = .init(high: false, low: false, since: 10)
        #expect(spots.reads("a", down: false, now: 20) && spots.reads("a", down: true, now: 20))
        spots.edges["a"] = .init(high: false, low: true, since: 20)
        #expect(spots.reads("a", down: false, now: 20.2), "the last of several quick ones")
        #expect(!spots.reads("a", down: false, now: 20.5) && spots.reads("a", down: true, now: 20.5))
    }

    @Test func aPageOfAnAgentHasNoStoreNoNetworkAndNoWayOut() async throws {
        // It tries all three, and writes in its title how it went.
        let cage = Cage(), view = cage.show(SampleDeck.texts["page"]!, EnvironmentValues(), in: CGRect(x: 0, y: 0, width: 300, height: 600))
        for _ in 0..<50 where view.title?.contains("offline") != true { try await Task.sleep(for: .milliseconds(100)) }
        try await Task.sleep(for: .seconds(1))
        #expect(view.title == "caged offline" && view.url?.absoluteString == "about:blank")
        withExtendedLifetime(cage) {}
    }

    @Test func theFilesOfACardAreLinksWhereTheyAreNamed() {
        let files = Card.story.files!
        #expect(Block.inline("See `Filter.swift:12` and [the plan](plan.md)", files).runs.compactMap(\.link) == [files[1].link, files[2].link])
        #expect(Block.inline("See [the plan](other.md)", files).runs.compactMap(\.link).isEmpty)
    }
}
