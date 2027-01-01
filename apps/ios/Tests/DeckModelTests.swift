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

    @Test func aReplyMakesACardNewAgain() {
        var card = SampleDeck.merge
        let seen: Set = [Alerts.key(card)]
        #expect(Alerts.fresh([card, SampleDeck.colour], seen: seen).map(\.id) == ["colour"])
        card.thread.append(Exchange(q: "why?", a: "because"))
        #expect(Alerts.fresh([card], seen: seen).count == 1)
    }
}

/// Cards that go by like a feed, and the files of a card.
@Suite struct StoryTests {
    private func swipe(_ model: DeckModel, _ y: CGFloat, speed: CGFloat = 0) {
        model.began(vertical: true, lane: nil)
        model.moved(CGSize(width: 0, height: y), width: 0)
        model.ended(cancelled: false, speed: speed)
    }

    @Test func aCardWithPicturesTurnsItsScreensBeforeItGoes() async {
        let service = SampleDeck([.story, SampleDeck.colour]), model = DeckModel(service)
        model.calm = true
        await model.refresh()
        #expect(model.last(.story) == 4 && model.page(.story) == 0)
        swipe(model, -40)
        #expect(model.page(.story) == 0 && model.drag == 0, "too short")
        swipe(model, -40, speed: -900)
        #expect(model.page(.story) == 1, "a flick")
        swipe(model, -200, speed: 900)
        #expect(model.page(.story) == 1, "it went back")
        for _ in 0..<3 { swipe(model, -200) }
        #expect(model.page(.story) == 4 && model.shown?.id == "story" && service.log.isEmpty)
        swipe(model, 200)
        #expect(model.page(.story) == 3)
        swipe(model, -200)
        swipe(model, -200)
        try? await Task.sleep(for: .milliseconds(600))
        #expect(model.shown?.id == "colour", "after the lanes comes the next card")
        await model.back()
        #expect(model.shown?.id == "story" && model.page(.story) == 4, "and it comes back where it was")
        await model.push(.option(2))
        #expect(service.log.last == "story = Bottom sheet")
    }

    @Test func withTheLargestTextOrNoPicturesThereIsOnlyOneScreen() async {
        let model = DeckModel(SampleDeck([.story]))
        await model.refresh()
        model.large = true
        #expect(model.last(.story) == 0 && !model.canTurn(1))
        let plain = DeckModel(SampleDeck())
        await plain.refresh()
        #expect(plain.last(SampleDeck.colour) == 0 && !plain.canTurn(1))
    }

    @Test func eachOptionGetsAPictureOfItsPart() async throws {
        let model = DeckModel(SampleDeck([.story]))
        var look = EnvironmentValues()
        look.displayScale = 3
        var seen: Set<Data> = []
        for shot in Card.story.story {
            let image = try await model.pictures.picture(shot, of: .story, look: look, room: CGSize(width: 360, height: 560)).image
            // A phone of 240 by 480 and its margin, and not the titles nor the other two.
            #expect(abs(image.size.width - 262) < 4 && abs(image.size.height - 502) < 4, "\(shot.label): \(image.size)")
            seen.insert(image.pngData() ?? Data())
        }
        #expect(seen.count == 3)
    }

    @Test func aFilmGoesOnAgainAndAgainUntilItsScreenIsLeft() async throws {
        let model = DeckModel(SampleDeck([.film])), file = Card.film.files![0]
        #expect(Card.film.story.map(\.file) == ["ad", "cover"])
        let film = try await Film(model.pictures.url(file, of: "film"))
        film.play()
        var seen: [Double] = []
        for _ in 0..<60 { try await Task.sleep(for: .milliseconds(100)); seen.append(film.player.currentTime().seconds) }
        #expect(zip(seen, seen.dropFirst()).contains { $0 > 1 && $1 < 1 }, "it began again: \(seen.last ?? 0)")
        #expect(film.player.rate == 1)
        film.rewind()
        try await Task.sleep(for: .milliseconds(300))
        #expect(film.player.rate == 0 && film.player.currentTime().seconds < 0.1)
    }

    @Test func nothingOfATallPictureIsCutAtTheSides() {
        let phone = CGSize(width: 400, height: 870)
        func under(_ width: CGFloat, _ height: CGFloat, _ least: CGFloat = 130) -> CGFloat? { Film.under(CGSize(width: width, height: height), on: phone, least: least) }
        #expect(under(1080, 1920).map { Int($0) } == 158)
        #expect(under(1179, 2556) == 0, "as tall as the phone")
        #expect(under(1000, 2000) == nil && under(1000, 2000, 0) == 70, "the words do not fit under it")
        #expect(under(1920, 1080) == nil && under(1000, 1100) == nil && under(1000, 4000) == nil)
        #expect(Film.under(CGSize(width: 1080, height: 1920), on: CGSize(width: 375, height: 667), least: 130) == 0)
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
        model.openDetails()
        #expect(model.covered)
        model.fill("a", true)
        model.fill("b", true)
        model.fill("a", false)
        #expect(model.filled == "b")
    }

    @Test func aPictureKeepsAllTheWordsUnderIt() async throws {
        func part(_ name: String) -> String {
            "<section><h2>" + name + "</h2><div style='width:240px;height:200px;background:#246'></div><p style='margin:0;width:240px;line-height:20px'><b>Risk</b> one<br>two<br>three</p></section>"
        }
        let html = "<!doctype html>" + part("A") + part("B")
        let (image, more) = try await Cage.draw(html, part: "A", of: ["A", "B"], look: EnvironmentValues(), room: CGSize(width: 360, height: 560))
        #expect(!more)
        #expect(abs(image.size.width - 260) < 4 && abs(image.size.height - 280) < 4, "\(image.size)")
    }

    @Test func aLongPageShowsItsStartAtItsSize() async throws {
        let room = CGSize(width: 360, height: 560)
        func draw(_ body: String) async throws -> (image: UIImage, more: Bool) { try await Cage.draw("<!doctype html><body style='margin:0'>" + body, part: nil, of: [], look: EnvironmentValues(), room: room) }
        let words = String(repeating: "<p>" + String(repeating: "Something to read. ", count: 20) + "</p>", count: 20)
        let long = try await draw(words)
        #expect(long.more && long.image.size.width <= 380 && abs(long.image.size.height / long.image.size.width - 560 / 360) < 0.02, "\(long.image.size)")
        // A letter of a fixed width is not cut at its side, which is the left one where it is read from the right.
        for side in ["ltr", "rtl"] {
            let letter = try await draw("<html dir=\(side)><table width=600 style='background:#fff'><tr><td>" + words + "</table>")
            #expect(letter.more && letter.image.size.width >= 600 && letter.image.size.width < 640, "\(side) \(letter.image.size)")
        }
        let wide = try await draw("<div style='width:1200px;height:500px;background:#246'></div>")
        #expect(!wide.more && wide.image.size.width >= 1200, "\(wide.image.size)")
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
