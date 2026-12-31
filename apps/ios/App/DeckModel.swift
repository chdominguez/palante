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
        var text = ""
        var sending = false
        var about: String { option.map { card.options[$0].label } ?? card.question }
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
    private(set) var repos: Repos?
    /// Another screen is over the deck.
    @ObservationIgnored var away = false
    @ObservationIgnored private var told: Set<String> = []
    var details: Card?
    var confirming: LaneID?
    private(set) var nudged: [LaneID: Int] = [:]

    // The finger
    private(set) var lane: LaneID?
    private(set) var push: CGFloat = 0
    private(set) var ready = false
    private(set) var holding = false
    var offset = CGSize.zero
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
    @ObservationIgnored private(set) lazy var voice = Voice(model: self)
    @ObservationIgnored private var read: [String: Detail] = [:]
    @ObservationIgnored private var toastTimer: Task<Void, Never>?

    init(_ service: any DeckService) { self.service = service }

    var next: Card? { beneath ?? deck?.cards.first { $0.id != shown?.id } }
    var words: String { draft?.id == shown?.id ? draft?.text ?? "" : "" }
    /// How far the card on screen has gone, 0 to 1.
    var progress: CGFloat { min(1, max(abs(offset.width) / size.width, abs(offset.height) / (size.height * 0.6))) }

    // Data

    func refresh() async {
        guard !busy else { return }
        await load()
        settle()
        tell()
    }

    private func load() async {
        do {
            let fresh = try await service.deck()
            if fresh != deck { deck = fresh }
            trouble = nil
        } catch let error as Trouble {
            trouble = error
            // Out: what was on screen is not for this phone any more.
            if error == .signIn { deck = nil; shown = nil; details = nil; composer = nil; creating = nil; repos = nil; read = [:] }
        } catch {}
    }

    /// Puts the right card on screen, unless somebody is in the middle of something.
    private func settle() {
        guard let deck, !busy, composer == nil, creating == nil, !holding, confirming == nil else { return }
        let now = deck.cards.first { $0.id == shown?.id } ?? deck.cards.first
        if now != shown {
            if now?.id != shown?.id, offset == .zero, !calm { withAnimation(.smooth(duration: 0.25)) { shown = now } } else { shown = now }
        }
        if offset != .zero { offset = .zero }
        if fade != 1 { fade = 1 }
        beneath = nil
    }

    func detail(_ card: Card) async throws -> Detail {
        if let known = read[card.detailKey] { return known }
        let fresh = try await service.detail(card.id)
        if read.count > 40 { read = [:] }
        read[card.detailKey] = fresh
        return fresh
    }
    func known(_ card: Card) -> Detail? { read[card.detailKey] }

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
        guard let card = shown, !busy, !card.picker else { return }
        switch lane {
        case .other:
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

    func later() async {
        guard let card = shown, !busy else { return }
        guard allowed(.later) else { return rest() }
        guard await perform(card.id, .later, leaving: .up) else { return }
        taken.append(Step(id: card.id, action: .back, until: .distantFuture, way: .up))
        did?(.later)
    }

    func ask(_ text: String, option: Int? = nil) async {
        guard let card = shown, card.canAsk, !busy else { return }
        guard allowed(.ask) else { return rest() }
        guard await perform(card.id, .ask(text, option: option), leaving: .left) else { return }
        draft = nil
        did?(.ask)
    }

    var canGoBack: Bool { taken.contains { $0.until > .now } }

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
        composer = Composer(mode: mode, card: card, option: option, text: mode == .answer ? words : prompt)
    }
    /// What the tutorial writes for you.
    @ObservationIgnored var prompt = ""

    func submit() async {
        guard var now = composer, !now.sending else { return }
        let text = now.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return Haptics.failed() }
        now.sending = true
        composer = now
        if now.mode == .ask { await ask(text, option: now.option) } else { await answer(now.card, .reply(text), text, .answer) }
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
    /// Says that a new agent is running, or opens the box again for one that is not.
    private func tell() {
        guard let launches = deck?.launches, !away, !busy, !holding, creating == nil, composer == nil, details == nil, confirming == nil, toast?.step == nil else { return }
        if let failed = launches.first(where: { $0.state == .failed && !told.contains("\($0.id)\($0.releaseAt)") }) {
            told.insert("\(failed.id)\(failed.releaseAt)")
            Haptics.failed()
            creating = NewAgent(self, back: failed)
        } else if let on = launches.first(where: { $0.state == .on && !told.contains($0.id) }) {
            told.insert(on.id)
            say(String(localized: "\(on.name) is running"), running: on.name)
        }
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

    // The finger

    /// The first points decide: along a lane, or the whole card.
    func began(vertical: Bool, lane: LaneID?) {
        guard !busy else { return }
        holding = true
        self.vertical = vertical
        self.lane = vertical ? nil : lane
        notch = 0
        Haptics.prepare()
    }

    func moved(_ by: CGSize, width: CGFloat) {
        guard holding else { return }
        if vertical {
            // With nothing to go back to, the card resists.
            let give = by.height > 0 && !canGoBack ? by.height * 0.25 : by.height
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

    func ended(cancelled: Bool) {
        guard holding else { return }
        let (go, lane, push, height) = (ready && !cancelled, lane, push, offset.height)
        holding = false
        ready = false
        guard go else {
            if !cancelled { missed?() }
            return rest()
        }
        if vertical { Task { height < 0 ? await later() : await back() } }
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
        guard case .option(let i) = lane, let card = shown, card.options.indices.contains(i) else { return false }
        return card.options[i].risky
    }
}

enum Say {
    static func trouble(_ error: Error) -> String {
        switch error as? Trouble {
        case .closed: String(localized: "No longer open")
        case .offline: String(localized: "Offline")
        case .unreachable: String(localized: "Server not answering")
        case .forbidden, .signIn: String(localized: "Not allowed")
        default: String(localized: "Not sent")
        }
    }
}
