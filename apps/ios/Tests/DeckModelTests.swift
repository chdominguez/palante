import Foundation
import SwiftUI
import Testing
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

@Suite struct AlertsTests {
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

    @Test func aQuestionComesUpOverItsOwnAndGoesDownAgain() async {
        let (service, model) = await deck([.letter, SampleDeck.colour], Post.samples)
        #expect(model.here == .post("hill") && model.shown == nil)
        swipe(model, 0, -40)
        #expect(model.here == .post("hill") && model.drag == 0, "too short")
        swipe(model, 0, -40, speed: CGPoint(x: 0, y: -900))
        #expect(model.here == .post("lake"), "a flick")
        swipe(model, 0, -200, speed: CGPoint(x: 0, y: 900))
        #expect(model.here == .post("lake"), "it went back")
        swipe(model, 0, -200)
        #expect(model.here == .post("mail"))

        model.measured("letter", 400)
        model.began(vertical: true, lane: nil)
        model.moved(CGSize(width: 0, height: -100), width: 0)
        #expect(model.seat(of: "mail") == .init(rise: 0.25) && model.level(of: "letter") == 300, "the picture stays and the question follows the finger")
        model.moved(CGSize(width: 0, height: -200), width: 0)
        model.ended(cancelled: false)
        #expect(model.shown?.id == "letter" && model.main?.id == "mail" && model.seat(of: "mail") == .init(rise: 1))

        swipe(model, 200)
        #expect(model.main?.id == "lake" && model.shown?.id == "letter", "sideways, without leaving the question")
        swipe(model, -200)
        swipe(model, -200)
        #expect(model.main?.id == "mail", "and no further than the last one")
        swipe(model, 200)
        swipe(model, 0, 200)
        #expect(model.here == .post("lake") && service.log.isEmpty, "down, and what is left is the picture")
        swipe(model, 0, -200)
        #expect(model.shown?.id == "letter" && model.main?.id == "lake")
        swipe(model, 0, 200)
        swipe(model, 0, 200)
        await until { model.here == .post("hill") }
        #expect(model.here == .post("hill"), "before it comes what was before it")
        swipe(model, 0, -200)
        #expect(model.here == .post("lake"))
        swipe(model, 0, -200)
        #expect(model.shown?.id == "letter")
        await model.push(.option(2))
        #expect(service.log == ["letter = Change a picture"] && model.here == .card("colour"))
        await until { service.seen.count == 3 }
        #expect(Set(service.seen) == ["hill", "lake", "mail"])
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
        let (service, model) = await deck([.letter], Post.samples)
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
        let (service, model) = await deck([.letter], posts)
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
        func fit(_ width: CGFloat, _ height: CGFloat, page: Bool = false, room: CGFloat? = 450) -> Fit { Fit(CGSize(width: width, height: height), page: page, on: phone, head: 120, foot: 150, room: room) }
        let film = fit(1080, 1920)
        #expect(film.size.width == 400 && film.full == 0 && film.risen < 0 && film.risen > -80, "its top half stays over a question")
        let wide = fit(1600, 900)
        #expect(wide.size == CGSize(width: 400, height: 225) && wide.full == 307.5 && wide.risen == 139.5 && wide.travel == 0, "whole in both")
        let page = fit(372, 2000, page: true)
        #expect(page.size.width == 372 && page.full == 120 && page.travel == 1400)
        #expect(fit(372, 400, page: true).travel == 0)
    }
}

/// The pictures, the films and the files of a card.
@Suite struct StoryTests {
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
        model.looking = true
        #expect(model.covered)
    }

    @Test func aPictureKeepsAllTheWordsUnderIt() async throws {
        func part(_ name: String) -> String {
            "<section><h2>" + name + "</h2><div style='width:240px;height:200px;background:#246'></div><p style='margin:0;width:240px;line-height:20px'><b>Risk</b> one<br>two<br>three</p></section>"
        }
        let html = "<!doctype html>" + part("A") + part("B")
        let image = try await Cage.draw(html, part: "A", of: ["A", "B"], look: EnvironmentValues(), room: CGSize(width: 360, height: 560))
        #expect(abs(image.size.width - 260) < 4 && abs(image.size.height - 280) < 4, "\(image.size)")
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
