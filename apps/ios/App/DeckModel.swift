import SwiftUI

/// What the finger or the voice wants to do. The tutorial lets through one at a time.
nonisolated enum Move: Equatable { case answer, risky, undo, later, back, ask, details, voice }

@Observable final class DeckModel {
    struct Step: Equatable { let id: String; let action: Action; let until: Date; let way: Way; var launch = false }
    struct Toast: Equatable { let id = UUID(); let text: String; var running: String?; var step: Step?; let until: Date }
    struct Draft { let id: String; var text: String; var at: Date }
    struct Composer: Identifiable {
        enum Mode { case answer, ask }
        let id = UUID()
        let mode: Mode
        let card: Card
        var option: Int?
        let about: String
        /// What its lane says.
        var go = String(localized: "Send")
        var text = ""
        let files: Enclosures
        var sending = false
    }

    let service: any DeckService
    private(set) var deck: Deck?
    private(set) var trouble: Trouble?
    /// The card on screen. It stays put while the queue moves behind it.
    private(set) var shown: Card?
    /// The card that was on screen when another one came back over it.
    private var beneath: Card?
    /// The lane that is on its way.
    private(set) var sent: LaneID?
    private(set) var busy = false
    /// What can be taken back, oldest first.
    private(set) var taken: [Step] = []
    private(set) var toast: Toast?
    var composer: Composer?
    /// The box of a new agent.
    var creating: NewAgent? { didSet { if creating == nil { oldValue?.closed() } } }
    /// The files of the task that is not sent yet. They go on arriving with the box closed.
    @ObservationIgnored var waiting: Enclosures?
    private(set) var repos: Repos?
    private(set) var programs: Programs?
    /// Another screen is over the deck.
    var away = false
    @ObservationIgnored private var told: Set<String> = []
    @ObservationIgnored private var loads = 0
    /// The card of a notice, until it is on screen.
    @ObservationIgnored private var wanted: Notice?
    var details: Card?
    /// The list of what runs now is open.
    var looking = false
    var confirming: LaneID?
    private(set) var nudged: [LaneID: Int] = [:]

    // The finger
    private(set) var lane: LaneID?
    private(set) var push: CGFloat = 0
    private(set) var ready = false
    private(set) var holding = false
    var offset = CGSize.zero
    /// How far the finger has moved the screens of a card that has several.
    private(set) var drag: CGFloat = 0
    /// Which of them each card is on.
    private var pages: [String: Int] = [:]
    /// With the largest text a card is one long page.
    var large = false
    /// The screen that a film or a photo fills to its edges.
    private(set) var filled: String?
    /// The screen whose film is heard.
    private(set) var playing: String?
    var covered: Bool { away || looking || composer != nil || creating != nil || details != nil || confirming != nil }
    @ObservationIgnored private(set) lazy var pictures = Pictures { [service] card, file in try await service.file(file, of: card) }
    var fade = 1.0
    /// The offset the card on screen was last drawn with. Nothing without a view.
    @ObservationIgnored var drawn: CGSize?
    @ObservationIgnored private var notch = 0
    @ObservationIgnored private var vertical = false

    // Set by the view
    @ObservationIgnored var size = CGSize(width: 390, height: 844)
    @ObservationIgnored var calm = false

    // The tutorial
    @ObservationIgnored var gate: ((Move) -> Bool)?
    @ObservationIgnored var did: ((Move) -> Void)?
    /// A gesture that was not let through, or fell short.
    @ObservationIgnored var missed: (() -> Void)?
    var teaching: Bool { gate != nil }

    var draft: Draft?
    /// Cards with several questions, by id. A card left half way goes on where it was.
    private(set) var halves = Half.saved { didSet { Half.saved = halves } }
    @ObservationIgnored private(set) lazy var voice = Voice(model: self)
    @ObservationIgnored private var read: [String: Detail] = [:]
    @ObservationIgnored private var toastTimer: Task<Void, Never>?

    init(_ service: any DeckService) { self.service = service }

    var next: Card? { beneath ?? deck?.cards.first { $0.id != shown?.id } }
    var words: String { shown.flatMap(half)?.choice.text ?? (draft?.id == shown?.id ? draft?.text ?? "" : "") }
    /// How far the card on screen has gone, 0 to 1.
    var progress: CGFloat { min(1, max(abs(offset.width) / size.width, abs(offset.height) / (size.height * 0.6))) }

    // Data

    func refresh() async {
        guard !busy else { return }
        await load()
        settle()
        tell()
    }

    /// Waits for news and shows them.
    func follow() async {
        // An older server and the sample cannot wait, and what came may have no place on screen yet.
        guard let tag = deck?.tag, trouble == nil, !busy, settled else {
            try? await Task.sleep(for: .seconds(3))
            return Task.isCancelled ? () : await refresh()
        }
        let turn = loads
        do {
            // An action may have brought a newer one meanwhile.
            guard let fresh = try await service.deck(after: tag), turn == loads, !busy else { return }
            deck = fresh
            settle()
            tell()
        } catch {
            try? await Task.sleep(for: .seconds(1))
            if !Task.isCancelled { await refresh() }
        }
    }
    private var settled: Bool {
        guard let deck else { return false }
        return wanted == nil && shown == current(in: deck) && news == nil
    }

    /// From its notice.
    func open(_ notice: Notice) async {
        wanted = notice
        details = nil
        looking = false
        await refresh()
    }

    private func load() async {
        loads += 1
        do {
            let fresh = try await service.deck()
            if fresh != deck { deck = fresh }
            trouble = nil
        } catch let error as Trouble {
            trouble = error
            // Out: what was on screen is not for this phone any more.
            if error == .signIn { deck = nil; shown = nil; details = nil; composer = nil; creating = nil; waiting = nil; looking = false; repos = nil; read = [:]; halves = [:] }
        } catch {}
    }

    /// The one on screen, also after its agent wrote it again with another id.
    private func current(in deck: Deck) -> Card? { shown.flatMap { Notice(id: $0.id, place: $0.notice).card(in: deck) } ?? deck.cards.first }

    /// Puts the right card on screen, unless somebody is in the middle of something.
    private func settle() {
        guard let deck, !busy, composer == nil, creating == nil, !looking, !holding, confirming == nil else { return }
        let now = wanted?.card(in: deck) ?? current(in: deck)
        if trouble == nil { wanted = nil }
        if now != shown {
            if now?.id != shown?.id, offset == .zero, !calm { withAnimation(.smooth(duration: 0.25)) { shown = now } } else { shown = now }
        }
        if offset != .zero { offset = .zero }
        if fade != 1 { fade = 1 }
        beneath = nil
    }

    func detail(_ card: Card) async throws -> Detail {
        if let known = known(card) { return known }
        let fresh = try await service.detail(card.id)
        if read.count > 40 { read = [:] }
        read[card.detailKey] = fresh
        return fresh
    }
    /// What keeps a workspace from closing changes without its card, so that is always asked again.
    func known(_ card: Card) -> Detail? { card.id.hasPrefix("finished") ? nil : read[card.detailKey] }

    // Actions

    func allowed(_ move: Move) -> Bool {
        guard gate?(move) == false else { return true }
        missed?()
        return false
    }

    /// Does it, takes the card away and brings the next one.
    @discardableResult private func perform(_ id: String, _ action: Action, leaving way: Way? = nil) async -> Bool {
        guard !busy else { return false }
        busy = true
        var done = false
        do {
            try await service.act(id, action)
            done = true
            composer = nil
            if let way {
                Haptics.done()
                await leave(way)
                // Gone even if the network goes with it.
                deck?.cards.removeAll { $0.id == id }
            }
        } catch {
            Haptics.failed()
            composer?.sending = false
            say(Say.trouble(error))
            withAnimation(.snappy) { offset = .zero }
        }
        await load()
        busy = false
        sent = nil
        settle()
        return done
    }

    private func far(_ way: Way) -> CGSize {
        switch way {
        case .right: CGSize(width: size.width * 1.2, height: offset.height)
        case .left: CGSize(width: -size.width * 1.2, height: offset.height)
        case .up: CGSize(width: 0, height: -size.height * 1.1)
        }
    }
    private func leave(_ way: Way) async {
        withAnimation(calm ? .easeOut(duration: 0.15) : .easeIn(duration: 0.24)) { if calm { fade = 0 } else { offset = far(way) } }
        try? await Task.sleep(for: .milliseconds(calm ? 160 : 240))
    }

    private func answer(_ card: Card, _ action: Action, _ label: String, _ move: Move) async {
        guard await perform(card.id, action, leaving: .right) else { return }
        draft = nil
        let step = Step(id: card.id, action: .undo, until: .now + (deck?.undoSeconds ?? 5), way: .right)
        taken.append(step)
        say(label, step)
        did?(move)
    }

    /// A lane pushed all the way, or named aloud.
    func push(_ lane: LaneID) async {
        guard let card = shown, !busy else { return }
        if let half = half(card) { return await pick(lane, half, card) }
        guard !card.picker else { return }
        switch lane {
        case .next: return
        case .other:
            guard card.finished == nil else { return }
            let text = words
            if text.isEmpty { return compose(.answer) }
            sent = .other
            await answer(card, .reply(text), text, .answer)
        case .option(let i):
            guard card.options.indices.contains(i) else { return }
            let move: Move = card.options[i].risky ? .risky : .answer
            guard gate?(move) ?? true else { return nudge(lane) }
            sent = lane
            await answer(card, .answer(option: i), card.options[i].label, move)
        }
    }

    // Several questions

    /// As long as it still asks the same.
    func half(_ card: Card) -> Half? {
        guard let asks = card.steps, !asks.isEmpty else { return nil }
        return halves[card.id].flatMap { $0.asks == asks ? $0 : nil } ?? Half(asks)
    }
    func place(_ card: Card) -> String { half(card).map { $0.place(card) } ?? card.id }
    private func keep(_ half: Half, _ card: Card) {
        // Those of cards that are gone.
        if halves.count > 20, let deck { halves = halves.filter { id, _ in (deck.cards + deck.later).contains { $0.id == id } } }
        withAnimation(calm ? nil : .smooth(duration: 0.2)) { halves[card.id] = half }
    }

    private func pick(_ lane: LaneID, _ now: Half, _ card: Card) async {
        var half = now
        switch lane {
        case .option(let i):
            guard half.ask.options.indices.contains(i) else { return }
            if half.ask.several {
                if half.choice.options.contains(i) { half.choice.options.removeAll { $0 == i } } else { half.choice.options.append(i) }
                Haptics.nudge()
                return keep(half, card)
            }
            half.choice = Choice(options: [i])
        case .other:
            guard !half.ask.fixed else { return }
            if half.choice.text.isEmpty || half.ask.several { return compose(.answer) }
        case .next:
            guard half.ask.several, half.choice.count > 0 else { return }
        }
        keep(half, card)
        if !half.last { return step(by: 1) }
        sent = lane
        await answer(card, .steps(half.choices), half.said, .answer)
    }

    func step(by: Int) {
        guard let card = shown, !busy, var half = half(card), half.asks.indices.contains(half.at + by) else { return }
        half.at += by
        Haptics.nudge()
        keep(half, card)
        AccessibilityNotification.ScreenChanged().post()
    }

    /// Own words for a question, the one on screen or the one they were said for. Where only one answer goes, they take the place of the option.
    func write(_ text: String, at: Int? = nil, files: [Sent]? = nil) {
        guard let card = shown, var half = half(card) else { return }
        let at = at ?? half.at
        // Said for a question that has its answer already.
        guard half.asks.indices.contains(at), !half.asks[at].fixed, at == half.at || half.asks[at].several else { return }
        half.choices[at].text = text
        if files != nil || text.isEmpty { half.choices[at].files = files?.isEmpty == false ? files : nil }
        if !half.asks[at].several, !text.isEmpty { half.choices[at].options = [] }
        keep(half, card)
    }

    /// What the lane that goes on says.
    func goOn(_ half: Half) -> String {
        half.last ? String(localized: "Send") : half.choice.count > 0 && half.ask.several ? String(localized: "Go on with \(half.choice.count)") : String(localized: "Go on")
    }

    func later() async {
        guard let card = shown, !busy else { return }
        guard allowed(.later) else { return rest() }
        guard await perform(card.id, .later, leaving: .up) else { return }
        taken.append(Step(id: card.id, action: .back, until: .distantFuture, way: .up))
        did?(.later)
    }

    func ask(_ text: String, option: Int? = nil, files: [Sent] = []) async {
        guard let card = shown, card.canAsk, !busy else { return }
        guard allowed(.ask) else { return rest() }
        guard await perform(card.id, .ask(text, option: option, files: files), leaving: .left) else { return }
        draft = nil
        did?(.ask)
    }

    var canGoBack: Bool { taken.contains { $0.until > .now } }
    /// A swipe down does something: it goes to the question before, or takes a step back.
    var hasBefore: Bool { canGoBack || (shown.flatMap(half)?.at ?? 0) > 0 }

    /// Takes back one step, or the newest one that still can be. Repeat to go further back.
    func back(_ step: Step? = nil) async {
        guard !busy else { return }
        taken.removeAll { $0.until <= .now }
        guard let step = step ?? taken.last, taken.contains(step) else { missed?(); return rest() }
        let move: Move = step.action == .undo ? .undo : .back
        guard allowed(move) else { return rest() }
        taken.removeAll { $0 == step }
        if toast?.step == step { toast = nil }
        rest()
        if step.launch { return await undoLaunch(step.id) }
        if await perform(step.id, step.action) {
            await show(step.id, from: step.way)
            did?(move)
        }
    }

    func bring(_ id: String) async {
        guard !busy, await perform(id, .back) else { return }
        taken.removeAll { $0.id == id }
        await show(id, from: .up)
    }

    private func show(_ id: String, from way: Way) async {
        guard let card = deck?.cards.first(where: { $0.id == id }) else { return }
        let before = shown
        Haptics.nudge()
        if calm { shown = card; return }
        beneath = before?.id == id ? nil : before
        shown = card
        // It has to be drawn out there once: a card that is put in and moved in the same update stays outside.
        // A busy phone can take long to draw, or miss the way in: then it comes in again.
        for _ in 0..<3 {
            offset = far(way)
            _ = await seen(offset)
            withAnimation(.spring(response: 0.38, dampingFraction: 0.86)) { offset = .zero } completion: { [weak self] in self?.beneath = nil }
            if await seen(.zero) { return }
        }
    }
    /// Waits until the card is drawn there. A finger that moves it meanwhile is as good.
    private func seen(_ place: CGSize) async -> Bool {
        for _ in 0..<40 {
            try? await Task.sleep(for: .milliseconds(15))
            if drawn == nil || drawn == place || offset != place { return true }
        }
        return false
    }

    func openDetails() {
        guard let card = shown, allowed(.details) else { return }
        details = card
    }
    /// Why some finished workspaces could not be closed.
    func openKept() { details = Card(id: "finished", question: String(localized: "\(deck?.kept ?? 0) not closed")) }
    func closedDetails() { did?(.details) }

    func nudge(_ lane: LaneID) {
        if let missed { missed() } else { Haptics.nudge() }
        nudged[lane, default: 0] += 1
    }

    // Your own words

    func compose(_ mode: Composer.Mode, option: Int? = nil) {
        guard let card = shown, composer == nil, !busy else { return }
        // The tutorial has no step for your own words.
        guard mode == .ask || !teaching else { missed?(); return }
        guard allowed(mode == .ask ? .ask : .answer) else { return }
        let half = half(card)
        composer = Composer(mode: mode, card: card, option: option, about: option.flatMap(self.option)?.label ?? half?.ask.question ?? card.question, text: mode == .answer ? words : prompt, files: Enclosures(half?.choice.files ?? [], upload: upload))
        if let half { composer?.go = half.ask.several ? String(localized: "Save") : goOn(half) }
    }
    /// What the tutorial writes for you.
    @ObservationIgnored var prompt = ""

    func submit() async {
        guard let now = composer, !now.sending else { return }
        composer?.sending = true
        let files = await now.files.ready()
        // Closed meanwhile.
        guard composer?.id == now.id else { return }
        composer?.sending = false
        guard let files else { return Haptics.failed() }
        let words = now.text.trimmingCharacters(in: .whitespacesAndNewlines)
        // With no words the files are the answer.
        let text = words.isEmpty ? files.map(\.name).joined(separator: ", ") : words
        if let half = half(now.card) {
            write(text, files: files)
            composer = nil
            return text.isEmpty || half.ask.several ? () : await push(.other)
        }
        guard !text.isEmpty else { return Haptics.failed() }
        composer?.sending = true
        if now.mode == .ask { await ask(text, option: now.option, files: files) } else { await answer(now.card, .reply(text, files: files), text, .answer) }
    }
    /// One that the server would refuse does not leave the phone.
    func upload(_ file: URL) async throws -> Sent {
        if let most = deck?.attachMB, let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize, Double(size) > most * 1_048_576 { throw Trouble.tooLarge }
        return try await service.upload(file)
    }
    /// Files let go over the deck: with the card on screen, or for a new agent when it takes no words of your own.
    func take(_ files: [NSItemProvider]) -> Bool {
        guard deck?.canAttach == true, !teaching, !busy, !covered else { return false }
        if let card = shown, half(card).map({ !$0.ask.fixed }) ?? (!card.picker && card.finished == nil) { compose(.answer) } else { create() }
        guard let box = composer?.files ?? creating?.files else { return false }
        box.add(files)
        return true
    }
    func closeComposer() {
        composer = nil
        settle()
    }

    // New agents

    func create(listening: Bool = false) {
        guard deck?.canCreate == true, creating == nil, composer == nil, !busy else { return }
        creating = NewAgent(self)
        if listening { voice.hark() }
    }
    func created(_ launch: Launch) {
        creating = nil
        let step = Step(id: launch.id, action: .undo, until: .now + (deck?.undoSeconds ?? 5), way: .right, launch: true)
        taken.append(step)
        say(String(localized: "Creating"), step)
        Task { await refresh() }
    }
    private func undoLaunch(_ id: String) async {
        do { creating = NewAgent(self, back: try await service.undoLaunch(id)) }
        catch { say(error as? Trouble == .closed ? String(localized: "Already started") : Say.trouble(error)) }
        await refresh()
    }
    /// The last list serves while a new one comes.
    func loadRepos() async -> Bool {
        do { repos = try await service.repos(); return true } catch { return false }
    }
    /// Without them there is still the one that always starts.
    func loadPrograms() async { if let new = try? await service.programs() { programs = new } }
    /// Says that a new agent is running, or opens the box again for one that is not.
    private func tell() {
        guard let launch = news, !away, !busy, !holding, creating == nil, composer == nil, details == nil, !looking, confirming == nil, toast?.step == nil else { return }
        if launch.state == .failed {
            told.insert("\(launch.id)\(launch.releaseAt)")
            Haptics.failed()
            creating = NewAgent(self, back: launch)
        } else {
            told.insert(launch.id)
            say(String(localized: "\(launch.name) is running"), running: launch.name)
        }
    }
    private var news: Launch? {
        deck?.launches?.first { $0.state == .failed && !told.contains("\($0.id)\($0.releaseAt)") } ?? deck?.launches?.first { $0.state == .on && !told.contains($0.id) }
    }

    // Notices

    func say(_ text: String, _ step: Step? = nil, running: String? = nil) {
        let toast = Toast(text: text, running: running, step: step, until: step?.until ?? .now + 3)
        withAnimation(calm ? nil : .snappy) { self.toast = toast }
        AccessibilityNotification.Announcement(text).post()
        toastTimer?.cancel()
        toastTimer = Task {
            try? await Task.sleep(for: .seconds(max(0, toast.until.timeIntervalSinceNow)))
            if !Task.isCancelled { withAnimation(calm ? nil : .snappy) { self.toast = nil } }
        }
    }

    /// Leaves nothing to take back.
    func forget() {
        taken = []
        withAnimation(calm ? nil : .snappy) { toast = nil }
    }

    /// Puts the notice away. Its step can still be taken back with a swipe down. The tutorial needs it on screen.
    func hideToast() {
        guard !teaching else { missed?(); return }
        withAnimation(calm ? nil : .snappy) { toast = nil }
    }

    // Screens of a card

    /// The one with the lanes. 0 when there is no other.
    func last(_ card: Card) -> Int { large || card.story.isEmpty ? 0 : card.story.count + 1 }
    func page(_ card: Card) -> Int { min(pages[card.id] ?? 0, last(card)) }
    /// Past the last one the card itself goes, and before the first one the card before comes back.
    func canTurn(_ by: Int) -> Bool {
        // Between several questions it is the question that turns.
        guard let card = shown, by > 0 || page(card) < last(card) || (half(card)?.at ?? 0) == 0 else { return false }
        return by != 0 && (0...last(card)).contains(page(card) + by)
    }
    func turn(by: Int) {
        guard let card = shown, !busy, canTurn(by) else { return }
        if pages.count > 50, let deck { pages = pages.filter { id, _ in (deck.cards + deck.later).contains { $0.id == id } } }
        withAnimation(calm ? nil : .spring(response: 0.32, dampingFraction: 0.9)) {
            pages[card.id] = page(card) + by
            drag = 0
        }
        AccessibilityNotification.ScreenChanged().post()
    }

    func fill(_ place: String, _ on: Bool) {
        if on { filled = place } else if filled == place { filled = nil }
    }
    /// The microphone is shut meanwhile, or it would take what the film says for an answer.
    func sound(_ place: String, _ on: Bool) {
        if on {
            playing = place
            return voice.hush()
        }
        guard playing == place else { return }
        playing = nil
        Task {
            // The next screen may have another one.
            try? await Task.sleep(for: .milliseconds(400))
            guard playing == nil else { return }
            await Sound.quiet()
            if playing == nil, UIApplication.shared.applicationState == .active { voice.resume() }
        }
    }

    // The finger

    /// The first points decide: along a lane, or the whole card.
    func began(vertical: Bool, lane: LaneID?) {
        guard !busy else { return }
        holding = true
        self.vertical = vertical
        self.lane = vertical ? nil : lane
        // With nothing chosen there is no going on.
        if lane == .next, shown.flatMap(half)?.choice.count == 0 { self.lane = nil }
        notch = 0
        Haptics.prepare()
    }

    func moved(_ by: CGSize, width: CGFloat) {
        guard holding else { return }
        if vertical, canTurn(by.height < 0 ? 1 : -1) {
            drag = by.height
            offset = .zero
            ready = false
        } else if vertical {
            drag = 0
            // With nothing to go back to, the card resists.
            let give = by.height > 0 && !hasBefore ? by.height * 0.25 : by.height
            offset = CGSize(width: 0, height: give)
            turn(ready: abs(give) > Reach.away, risky: false)
        } else if let lane {
            push = min(max(by.width, shown?.canAsk == true ? -(width - Reach.knob) : 0), width - Reach.knob)
            let risky = isRisky(lane)
            let now = Reach.notch(push, width: width, risky: risky)
            if now != notch, now < 8, now > 0 { Haptics.notch(now, risky: risky) }
            notch = now
            turn(ready: now == 8 || (Reach.pulled(push) && shown?.canAsk == true), risky: risky && push > 0)
        }
    }

    private func turn(ready now: Bool, risky: Bool) {
        guard now != ready else { return }
        ready = now
        now ? Haptics.ready(risky: risky) : Haptics.unready()
    }

    func ended(cancelled: Bool, speed: CGFloat = 0) {
        guard holding else { return }
        if drag != 0 {
            holding = false
            let by = drag < 0 ? 1 : -1
            // A flick is enough, unless it goes back.
            if !cancelled, abs(speed) > 250 ? (speed < 0) == (drag < 0) : abs(drag) > Reach.away { turn(by: by) }
            return withAnimation(calm ? nil : .spring(response: 0.32, dampingFraction: 0.9)) { drag = 0 }
        }
        let (go, lane, push, height) = (ready && !cancelled, lane, push, offset.height)
        holding = false
        ready = false
        guard go else {
            if !cancelled { missed?() }
            return rest()
        }
        if vertical, height > 0, let half = shown.flatMap(half), half.at > 0 {
            rest()
            step(by: -1)
        } else if vertical { Task { height < 0 ? await later() : await back() } }
        else if let lane {
            rest()
            if push > 0 { Task { await self.push(lane) } } else { pull(lane) }
        }
    }

    /// Asks about a lane. Pulling your own words sends them as the question.
    func pull(_ lane: LaneID) {
        if lane == .other, !words.isEmpty { Task { await ask(words) } }
        else if case .option(let i) = lane { compose(.ask, option: i) }
        else { compose(.ask) }
    }

    private func rest() {
        withAnimation(calm ? nil : .spring(response: 0.34, dampingFraction: 0.78)) {
            push = 0
            offset = .zero
        }
        lane = nil
    }

    func isRisky(_ lane: LaneID) -> Bool {
        let half = shown.flatMap(half)
        return switch lane {
        case .other: false
        // Marking one does nothing yet: what counts is the lane that goes on.
        case .option(let i): half?.ask.several != true && option(i)?.risky == true
        case .next: half.map { half in half.choice.options.contains { half.ask.options[$0].risky } } ?? false
        }
    }
    /// One of those on screen.
    func option(_ i: Int) -> Option? {
        let all = shown.map { half($0)?.ask.options ?? $0.options } ?? []
        return all.indices.contains(i) ? all[i] : nil
    }
}

enum Say {
    static func trouble(_ error: Error) -> String {
        switch error as? Trouble {
        case .closed: String(localized: "No longer open")
        case .offline: String(localized: "Offline")
        case .unreachable: String(localized: "Server not answering")
        case .forbidden, .signIn: String(localized: "Not allowed")
        case .tooLarge: String(localized: "Too large")
        default: String(localized: "Not sent")
        }
    }
    static func notCloned(_ clone: Clone) -> String {
        switch clone.error {
        case "address": String(localized: "Not the address of a repo")
        case "scheme": String(localized: "Only https or ssh")
        case "taken": String(localized: "Another \(clone.name) is there already")
        case "missing": String(localized: "\(clone.name) doesn't exist or is private")
        case "denied": String(localized: "No access to \(clone.name)")
        case "offline": String(localized: "\(clone.host) not answering")
        case "full": String(localized: "No space left on the server")
        case "host": String(localized: "The server doesn't know the SSH key of \(clone.host)")
        case "cut": String(localized: "\(clone.name) was cut off halfway")
        default: String(localized: "\(clone.name) not cloned")
        }
    }
    static func effort(_ value: String) -> String {
        switch value {
        case "none": String(localized: "None")
        case "minimal": String(localized: "Minimal")
        case "low": String(localized: "Low")
        case "medium": String(localized: "Medium")
        case "high": String(localized: "High")
        case "xhigh": String(localized: "Very high")
        case "max": String(localized: "Maximum")
        case "thinking": String(localized: "Thinking")
        default: value
        }
    }
}
