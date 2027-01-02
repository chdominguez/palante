import SwiftUI

/// What the finger or the voice wants to do. The tutorial lets through one at a time.
nonisolated enum Move: Equatable { case answer, risky, undo, later, back, ask, details, voice }

@Observable final class DeckModel {
    struct Step: Equatable { let id: String; let action: Action; let until: Date; var launch = false }
    /// A screen that went by. A card comes back only while its step can still be taken.
    struct Past: Equatable {
        let screen: Screen
        var card: Card?
        var step: Step?
        var alive: Bool { step.map { $0.until > .now } ?? true }
    }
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
    /// What is on screen: what an agent made, or a question. It stays put while the rest moves behind it, and at the end it is nothing.
    private(set) var here: Screen?
    /// The card of that question.
    private(set) var shown: Card?
    /// What comes next, as far as it is got ready.
    private(set) var line: [Screen] = []
    /// What went by, the last one at the end.
    private(set) var passed: [Past] = []
    /// What a swipe down goes back to.
    private(set) var before: Past?
    /// Gone back over, so it comes next again.
    private var ahead: [Screen] = []
    private var posts: [String: Post] = [:]
    /// What each question is about.
    private var abouts: [String: [String]] = [:]
    /// What was on screen and what is now.
    @ObservationIgnored private(set) var moving: [String] = []
    /// What gets close now and was not drawn yet, or nothing for the end. It waits for the one that leaves: a card takes longer to make than a frame.
    private var late: [Screen?] = []
    @ObservationIgnored private var flight: Task<Void, Never>?
    /// Which of that is over each question.
    private var strips: [String: Int] = [:]
    /// Seen or answered, and the server does not know yet or has not said so.
    @ObservationIgnored private var gone: Set<Screen> = []
    /// What the server is being told of each card.
    @ObservationIgnored private var flying: [String: Int] = [:]
    /// Cards that come back before the server says so.
    @ObservationIgnored private var returning: Set<String> = []
    @ObservationIgnored private var unsent: Set<String> = []
    @ObservationIgnored private var sending: Task<Void, Never>?
    @ObservationIgnored private var asked = 0
    @ObservationIgnored private var answered = 0
    @ObservationIgnored private var begun = false
    /// Somebody looks through the end, which stays then.
    @ObservationIgnored var browsing = false
    /// The lane that is on its way, and the card it is on.
    private(set) var sent: Spot?
    private(set) var busy = false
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
    /// The card of a notice, until it is on screen.
    @ObservationIgnored private var wanted: Notice?
    var details: Card?
    /// The list of what runs now is open.
    var looking = false
    var confirming: LaneID?
    private(set) var nudged: [LaneID: Int] = [:]

    // The finger
    private(set) var lane: LaneID?
    let hand = Hand()
    var push: CGFloat { hand.push }
    var ready: Bool { hand.ready }
    /// The lane under a finger that has not moved yet.
    private(set) var touched: LaneID?
    /// A risky lane that has just come back, and says that nothing was sent.
    private(set) var returned: LaneID?
    @ObservationIgnored private var telling: Task<Void, Never>?
    private(set) var holding = false
    /// How far the finger has moved the feed, and what is over a question.
    private(set) var drag: CGFloat = 0
    private(set) var slide: CGFloat = 0
    /// How far the end is pulled up, 1 where the drop comes off, and whether letting go opens the box of a new agent.
    private(set) var stretch: CGFloat = 0
    private(set) var caught = false
    @ObservationIgnored private var notch = 0
    /// How much of the screen each question takes.
    private var sheets: [String: CGFloat] = [:]
    /// The screen whose film plays, and whether it is heard.
    private(set) var playing: String?
    private(set) var loud = false
    /// Two fingers are on what is looked at, and nothing is over it.
    var pinched = false
    /// In the place of a screen, for a file that is open over them.
    static let file = "file"
    var covered: Bool { away || playing == Self.file || looking || composer != nil || creating != nil || details != nil || confirming != nil }
    @ObservationIgnored private(set) lazy var pictures = Pictures { [service] in try await service.file(of: $0) }
    @ObservationIgnored private var by = CGSize.zero
    @ObservationIgnored private var vertical = false

    // Set by the view
    @ObservationIgnored var size = CGSize(width: 390, height: 844)
    /// Without what is beside the feed on a wide screen.
    var stage = CGSize(width: 390, height: 844)
    @ObservationIgnored var calm = false { didSet { hand.calm = calm } }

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

    var words: String { shown.flatMap(half)?.choice.text ?? (draft?.id == shown?.id ? draft?.text ?? "" : "") }
    // Data

    func refresh() async {
        guard !busy else { return }
        await load()
        settle()
        tell()
        await report()
    }

    /// Waits for news and shows them.
    func follow() async {
        // An older server and the sample cannot wait, and what came may have no place on screen yet.
        guard let tag = deck?.tag, trouble == nil, !busy, settled else {
            try? await Task.sleep(for: .seconds(3))
            return Task.isCancelled ? () : await refresh()
        }
        let turn = asked
        do {
            // An action may have brought a newer one meanwhile.
            guard let fresh = try await service.deck(after: tag)?.fed, turn == asked, !busy else { return }
            deck = fresh
            learn(fresh)
            settle()
            tell()
            await report()
        } catch {
            try? await Task.sleep(for: .seconds(1))
            if !Task.isCancelled { await refresh() }
        }
    }
    private var settled: Bool {
        guard let deck else { return false }
        return wanted == nil && news == nil && (here != nil || line.isEmpty || browsing) && shown.map { deck.cards.contains($0) } ?? true
    }

    /// From its notice.
    func open(_ notice: Notice) async {
        wanted = notice
        details = nil
        looking = false
        await refresh()
    }

    private func load() async {
        asked += 1
        let turn = asked
        do {
            let fresh = try await service.deck().fed
            // A later one came first.
            guard turn > answered else { return }
            answered = turn
            if fresh != deck {
                deck = fresh
                learn(fresh)
            }
            trouble = nil
        } catch let error as Trouble {
            trouble = error
            // Out: what was on screen is not for this phone any more.
            if error == .signIn { deck = nil; here = nil; shown = nil; passed = []; ahead = []; posts = [:]; details = nil; composer = nil; creating = nil; waiting = nil; looking = false; repos = nil; read = [:]; halves = [:] }
        } catch {}
    }

    /// The same card, also after its agent wrote it again with another id.
    private func again(_ card: Card, in deck: Deck) -> Card? { Notice(id: card.id, place: card.notice).card(in: deck) }

    private func learn(_ deck: Deck) {
        let new = Dictionary((deck.posts ?? []).map { ($0.id, $0) }) { $1 }
        // Written only when they change: each card is made again with them, and most looks at the server bring nothing.
        var posts = posts, abouts = abouts
        // One on screen stays there, also when the server has a newer one.
        if posts.count > 600 { let keep = Set((passed.map(\.screen) + ahead + line + [here].compactMap(\.self))); posts = posts.filter { keep.contains(.post($0.key)) } }
        posts.merge(new) { $1 }
        for (card, own) in Dictionary(grouping: (deck.posts ?? []).filter { $0.card != nil }, by: { $0.card! }) { abouts[card] = own.map(\.id) }
        for item in deck.feed?.items ?? [] { if let card = item.card { abouts[card] = (item.about ?? []).filter { posts[$0] != nil } } }
        if posts != self.posts { self.posts = posts }
        if abouts != self.abouts { self.abouts = abouts }
        let open = Set(deck.cards.map(\.id))
        // It came back by itself.
        passed.removeAll { past in past.card.map { past.step?.action == .back && open.contains($0.id) && flying[$0.id] == nil } ?? false }
        arrange()
    }

    /// What comes next and what came before.
    private func arrange() {
        let open = Set((deck?.cards ?? []).map(\.id))
        var rest = (deck?.feed?.items ?? []).compactMap(\.screen)
        // What came in does not get between a thing and the rest of it, nor its question.
        if case .post(let id)? = here, let at = rest.firstIndex(of: .post(id)) {
            let run = rest[(at + 1)...].prefix { screen in
                switch screen {
                case .post(let other): posts[other]?.batch == posts[id]?.batch
                case .card(let card): abouts[card]?.contains(id) == true
                }
            }
            rest = Array(run) + Array(rest[..<at]) + Array(rest[(at + 1 + run.count)...])
        }
        rest = ahead + rest.filter { !ahead.contains($0) && !gone.contains($0) }
        line = Array(rest.filter { screen in
            switch screen {
            case here: false
            case .post(let id): posts[id] != nil
            case .card(let id): open.contains(id)
            }
        }.prefix(2))
        before = passed.last(where: \.alive)
    }

    private static let place = "place"
    /// Goes to a screen. The one that leaves stays near until it is out of sight.
    private func go(to screen: Screen?, _ card: Card? = nil, calmly: Bool = false) {
        let strip: Int? = if case .card(let id)? = screen { self.strip(id) } else { nil }
        let old = main?.id, drawn: [Screen?] = near.map(\.screen) + (ended ? [nil] : [])
        withAnimation(calm || calmly ? nil : .spring(response: 0.34, dampingFraction: 0.9)) {
            ahead.removeAll { $0 == screen }
            here = screen
            shown = nil
            if case .card(let id)? = screen {
                shown = card ?? deck?.cards.first { $0.id == id }
                strips[id] = strip
                if case .lane(_, let place)? = sent, place.hasPrefix(id) { sent = nil }
            }
            drag = 0
            slide = 0
            hand.clear()
            returned = nil
            arrange()
            late = [line.dropFirst().first].filter { !drawn.contains($0) }
            moving = [old, main?.id].compactMap(\.self)
        }
        flight?.cancel()
        flight = Task {
            try? await Task.sleep(for: .milliseconds(450))
            if !Task.isCancelled { late = [] }
        }
        lane = nil
        // Where to go on the next time.
        if service is Server { UserDefaults.standard.set(post?.id, forKey: Self.place) }
        AccessibilityNotification.ScreenChanged().post()
    }
    private func pass(_ past: Past) {
        if passed.count > 100 { passed.removeFirst(50) }
        passed.append(past)
        go(to: line.first)
    }

    /// Puts the right thing on screen, unless somebody is in the middle of something.
    private func settle() {
        guard let deck, !busy, composer == nil, creating == nil, !looking, !holding, confirming == nil else { return }
        arrange()
        let asked = wanted?.card(in: deck)
        if trouble == nil { wanted = nil }
        if let asked, asked.id != shown?.id { return go(to: .card(asked.id), asked) }
        switch here {
        case .card(let id):
            if let now = deck.cards.first(where: { $0.id == id }) { if now != shown { shown = now } }
            else if returning.contains(id) { break }
            else if let new = shown.flatMap({ again($0, in: deck) }) { go(to: .card(new.id), new, calmly: true) }
            else { go(to: line.first) }
        case .post(let id):
            // It was made again while it was looked at.
            if let old = posts[id], let file = old.file, let posts = deck.posts, !posts.contains(where: { $0.id == id }),
               let new = posts.first(where: { $0.by == old.by && $0.file?.id == file.id && $0.shot?.mark == old.shot?.mark }) { go(to: .post(new.id), calmly: true) }
        case nil:
            guard !browsing, let first = line.first else { break }
            let saved = service is Server ? UserDefaults.standard.string(forKey: Self.place).map(Screen.post) : nil
            if !begun, let saved, deck.feed?.items.contains(where: { $0.screen == saved }) == true { go(to: saved, calmly: true) } else { go(to: first, calmly: !begun) }
        }
        begun = true
    }

    // The feed

    /// What an agent made, when that is on screen and not a question.
    var post: Post? { if case .post(let id)? = here { posts[id] } else { nil } }
    func about(_ card: String) -> [Post] { (abouts[card] ?? []).compactMap { posts[$0] } }
    /// Which of those is over the question: the one on screen when it comes up.
    func strip(_ card: String) -> Int {
        let about = abouts[card] ?? []
        if case .post(let id)? = here, let i = about.firstIndex(of: id) { return i }
        return min(strips[card] ?? 0, max(0, about.count - 1))
    }
    /// What is looked at: alone, or over a question.
    var main: Post? {
        guard let shown else { return post }
        let about = about(shown.id)
        return about.isEmpty ? nil : about[strip(shown.id)]
    }
    /// The titles of the page that it is a part of.
    func parts(of post: Post) -> [String] { posts.values.filter { $0.by == post.by && $0.file?.id == post.file?.id }.compactMap(\.shot?.mark) }
    /// What was seen, newest first.
    var history: [Post] {
        var have = Set<String>()
        let fresh = passed.reversed().compactMap { past -> String? in
            guard case .post(let id) = past.screen else { return nil }
            return id
        }
        return (fresh + (deck?.feed?.seen ?? [])).filter { have.insert($0).inserted }.compactMap { posts[$0] }
    }

    struct Tile: Equatable, Identifiable { let post: Post; let main: Bool; /** On screen with the next swipe. */ let ready: Bool; var id: String { post.id } }
    /// Everything that is drawn, out of sight or not.
    private var near: [(screen: Screen, ready: Bool)] {
        var have = Set<Screen>()
        let all: [(Screen?, Bool)] = [(here, true), (line.first, true), (before?.screen, true), (passed.last?.screen, false), (line.dropFirst().first { !late.contains($0) }, true)]
        var near: [(screen: Screen, ready: Bool)] = []
        for case (let screen?, let ready) in all where have.insert(screen).inserted { near.append((screen, ready)) }
        return near
    }
    var tiles: [Tile] {
        var have = Set<String>()
        let main = main?.id
        return near.flatMap { screen, ready -> [(String, Bool)] in
            switch screen {
            case .post(let id): return [(id, ready)]
            case .card(let id):
                let about = abouts[id] ?? [], at = strip(id)
                return about.indices.filter { screen == here ? abs($0 - at) < 2 : $0 == at }.map { (about[$0], ready) }
            }
        }.compactMap { id, ready -> Tile? in
            guard let post = posts[id], have.insert(id).inserted else { return nil }
            return Tile(post: post, main: id == main, ready: ready)
        }
    }
    var cards: [Card] {
        near.compactMap { screen, _ -> Card? in
            guard case .card(let id) = screen else { return nil }
            if screen == here, let shown { return shown }
            return deck?.cards.first { $0.id == id } ?? passed.last { $0.screen == screen }?.card
        }
    }
    var ended: Bool { here == nil || line.isEmpty && !late.contains(nil) }

    /// Where something is: how far to the side and down, and how much of a question is over it, 0 to 1.
    nonisolated struct Seat: Equatable { var x: CGFloat = 0, y: CGFloat = 0, rise: CGFloat = 0 }
    private func share(_ card: String) -> CGFloat { max(1, sheets[card] ?? stage.height * 0.5) }
    /// How much of the screen a question leaves to what it is about.
    func room(over card: String) -> CGFloat { stage.height - share(card) }
    /// The question that comes up over a thing, or is over it.
    func asking(_ post: String) -> String? {
        if case .card(let id)? = here { return abouts[id]?.contains(post) == true ? id : nil }
        if case .card(let id)? = line.first, abouts[id]?.contains(post) == true { return id }
        return nil
    }
    func seat(of post: String) -> Seat {
        if here == .post(post) {
            guard drag < 0, let card = asking(post) else { return Seat(y: drag) }
            return Seat(rise: min(1, -drag / share(card)))
        }
        func inside(_ screen: Screen?) -> Seat? {
            guard let screen else { return nil }
            if screen == .post(post) { return Seat() }
            guard case .card(let card) = screen, let i = abouts[card]?.firstIndex(of: post) else { return nil }
            return Seat(x: CGFloat(i - strip(card)) * stage.width, rise: 1)
        }
        if case .card(let card)? = here, var seat = inside(here) {
            seat.x += slide
            if drag > 0, lowers { seat.rise = 1 - min(1, drag / share(card)) } else { seat.y = drag }
            return seat
        }
        // It went up by itself, also when it is about the next question.
        if before?.screen == .post(post) { return Seat(y: -stage.height + drag) }
        if passed.last?.screen == .post(post) { return Seat(y: -stage.height) }
        if var seat = inside(line.first) { seat.y = stage.height + drag; return seat }
        if var seat = inside(before?.screen) { seat.y = -stage.height + drag; return seat }
        if var seat = inside(passed.last?.screen) { seat.y = -stage.height; return seat }
        return Seat(y: 2 * stage.height)
    }
    /// How far down a question is.
    func level(of card: String) -> CGFloat {
        let screen = Screen.card(card)
        if here == screen { return drag > 0 && lowers ? min(drag, share(card)) : drag }
        if line.first == screen {
            guard case .post(let post)? = here, asking(post) == card else { return stage.height + drag }
            return max(0, share(card) + drag)
        }
        if before?.screen == screen { return -stage.height + drag }
        return passed.last?.screen == screen ? -stage.height : 2 * stage.height
    }
    var endLevel: CGFloat { here == nil ? drag : stage.height + drag }
    func measured(_ card: String, _ height: CGFloat) {
        guard sheets[card] != height else { return }
        // Another question of the same card: what is over it makes room as it changes.
        withAnimation(sheets[card] == nil || calm || here != .card(card) ? nil : .smooth(duration: 0.2)) { sheets[card] = height }
    }

    /// A question goes down and leaves the whole screen to what it is about.
    private var lowers: Bool { shown.map { !about($0.id).isEmpty && half($0)?.at ?? 0 == 0 } ?? false }
    private func can(_ down: Bool) -> Bool { down ? lowers || before != nil && (shown.flatMap(half)?.at ?? 0) == 0 : here != nil }

    /// A swipe up.
    func forward() {
        switch here {
        case .post(let id):
            see(id)
            pass(Past(screen: .post(id)))
        case .card: Task { await later() }
        case nil: rest()
        }
    }
    /// A swipe down.
    func backward() {
        if let half = shown.flatMap(half), half.at > 0 {
            rest()
            step(by: -1)
        } else if lowers, let shown { lower(shown.id) } else { Task { await back() } }
    }
    private func lower(_ card: String) {
        let about = abouts[card] ?? [], at = strip(card)
        // What came before it, among the same, is still one swipe away.
        var own: [Past] = []
        while let last = passed.last, last.step == nil, case .post(let id) = last.screen, about.contains(id) { own.insert(passed.removeLast(), at: 0) }
        passed += own.filter { past in about.prefix(at).contains { .post($0) == past.screen } }
        ahead.insert(.card(card), at: 0)
        go(to: .post(about[at]))
    }
    /// The one beside it, over the same question.
    func turn(by: Int) {
        guard let shown, (0..<about(shown.id).count).contains(strip(shown.id) + by) else { return rest() }
        withAnimation(calm ? nil : .spring(response: 0.32, dampingFraction: 0.9)) {
            strips[shown.id] = strip(shown.id) + by
            slide = 0
        }
    }
    /// Again, from what was seen.
    func open(_ post: Post) {
        browsing = false
        gone.insert(.post(post.id))
        go(to: .post(post.id))
    }

    private func see(_ id: String) {
        guard gone.insert(.post(id)).inserted, let post = posts[id], post.card == nil else { return }
        unsent.insert(id)
        Task { await report() }
    }
    /// What did not get there goes again with the next look at the deck.
    private func report() async {
        let ids = Array(unsent.prefix(200))
        guard !ids.isEmpty else { return }
        unsent.subtract(ids)
        do { try await service.see(ids) } catch { unsent.formUnion(ids) }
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

    /// Does it, takes the card away and brings what comes next.
    @discardableResult private func leave(_ card: Card, _ action: Action, saying label: String? = nil, _ landing: Task<Void, Never>? = nil) async -> Bool {
        guard !busy else { return false }
        busy = true
        do { try await service.act(card.id, action) } catch {
            await landing?.value
            Haptics.failed()
            composer?.sending = false
            say(Say.trouble(error))
            sent = nil
            rest()
            await load()
            busy = false
            settle()
            return false
        }
        composer = nil
        draft = nil
        // Time to see the lane full.
        if let landing { await landing.value } else if !calm { try? await Task.sleep(for: .milliseconds(160)) }
        let step = Step(id: card.id, action: .undo, until: label == nil ? .distantPast : .now + (deck?.undoSeconds ?? 5))
        take(card.id)
        busy = false
        // Gone even if the network goes with it.
        deck?.cards.removeAll { $0.id == card.id }
        pass(Past(screen: .card(card.id), card: card, step: step))
        if let label { say(label, step) }
        await load()
        land(card.id)
        return true
    }
    private func take(_ id: String) {
        gone.insert(.card(id))
        flying[id, default: 0] += 1
    }
    private func land(_ id: String) {
        flying[id, default: 1] -= 1
        if flying[id] == 0 {
            flying[id] = nil
            gone.remove(.card(id))
            returning.remove(id)
        }
        settle()
    }
    /// Tells the server, in order, without making the finger wait.
    private func send(_ id: String, _ action: Action, failed: () -> Void = {}) async {
        let work = Task { [before = sending, service] in
            await before?.value
            try await service.act(id, action)
        }
        sending = Task { _ = try? await work.value }
        do { try await work.value } catch {
            Haptics.failed()
            say(Say.trouble(error))
            failed()
        }
        await load()
        land(id)
    }

    private func answer(_ card: Card, _ action: Action, _ label: String, _ move: Move, _ landing: Task<Void, Never>? = nil) async {
        if await leave(card, action, saying: label, landing) { did?(move) }
    }

    /// A lane pushed all the way, or named aloud.
    func push(_ lane: LaneID, speed: CGFloat = 0) async {
        guard let card = shown, !busy else { return }
        if let go = outcome(lane, card) { await go(launch(lane, card, speed)) } else if !holding { rest(speed) }
    }
    /// Sends the knob to its end and shows it there for a moment. The server hears of it meanwhile.
    private func launch(_ lane: LaneID, _ card: Card, _ speed: CGFloat) -> Task<Void, Never> {
        holding = false
        self.lane = lane
        let time = hand.launch(speed, over: size.width), spot = Spot.lane(lane, card: place(card))
        return Task {
            if time > 0 { try? await Task.sleep(for: .seconds(time), tolerance: .zero) }
            sent = spot
            Haptics.land()
            if !calm { try? await Task.sleep(for: .milliseconds(220)) }
        }
    }
    /// What goes on while the lane lands. Nothing when it has to go back: it marks an option, or opens a box.
    private func outcome(_ lane: LaneID, _ card: Card) -> ((Task<Void, Never>) async -> Void)? {
        if let half = half(card) { return pick(lane, half, card) }
        guard !card.picker else { return nil }
        switch lane {
        case .next: return nil
        case .other:
            guard card.finished == nil else { return nil }
            let text = words
            if text.isEmpty { compose(.answer); return nil }
            return { await self.answer(card, .reply(text), text, .answer, $0) }
        case .option(let i):
            guard card.options.indices.contains(i) else { return nil }
            let move: Move = card.options[i].risky ? .risky : .answer
            guard gate?(move) ?? true else { nudge(lane); return nil }
            return { await self.answer(card, .answer(option: i), card.options[i].label, move, $0) }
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

    private func pick(_ lane: LaneID, _ now: Half, _ card: Card) -> ((Task<Void, Never>) async -> Void)? {
        var half = now
        switch lane {
        case .option(let i):
            guard half.ask.options.indices.contains(i) else { return nil }
            if half.ask.several {
                if half.choice.options.contains(i) { half.choice.options.removeAll { $0 == i } } else { half.choice.options.append(i) }
                Haptics.nudge()
                keep(half, card)
                return nil
            }
            half.choice = Choice(options: [i])
        case .other:
            guard !half.ask.fixed else { return nil }
            if half.choice.text.isEmpty || half.ask.several { compose(.answer); return nil }
        case .next:
            guard half.ask.several, half.choice.count > 0 else { return nil }
        }
        keep(half, card)
        if half.last { return { await self.answer(card, .steps(half.choices), half.said, .answer, $0) } }
        return { landing in
            self.busy = true
            await landing.value
            self.busy = false
            self.hand.clear()
            self.lane = nil
            // Its lane stays at its end while the question leaves.
            self.step(by: 1)
        }
    }

    func step(by: Int) {
        guard let card = shown, !busy, var half = half(card), half.asks.indices.contains(half.at + by) else { return }
        half.at += by
        if by < 0 { sent = nil }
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

    /// Goes on without an answer. It stays at the end of the feed, and one swipe away.
    func later() async {
        guard let card = shown, !busy else { return }
        guard allowed(.later) else { return rest() }
        let past = Past(screen: .card(card.id), card: card, step: Step(id: card.id, action: .back, until: .distantFuture))
        take(card.id)
        Haptics.nudge()
        pass(past)
        did?(.later)
        await send(card.id, .later) { passed.removeAll { $0 == past } }
    }

    func ask(_ text: String, option: Int? = nil, files: [Sent] = []) async {
        guard let card = shown, card.canAsk, !busy else { return }
        guard allowed(.ask) else { return rest() }
        if await leave(card, .ask(text, option: option, files: files)) { did?(.ask) }
    }

    var canGoBack: Bool { passed.contains(where: \.alive) }

    /// Goes back to the screen before, or to the one that a step took away. Repeat to go further back.
    func back(_ step: Step? = nil) async {
        guard !busy else { return }
        if let step, step.launch {
            guard toast?.step == step else { return }
            toast = nil
            return await undoLaunch(step.id)
        }
        passed.removeAll { !$0.alive }
        guard let at = step == nil ? passed.indices.last : passed.lastIndex(where: { $0.step == step }) else { missed?(); return rest() }
        let past = passed[at], move: Move = past.step?.action == .undo ? .undo : .back
        guard allowed(move) else { return rest() }
        if past.step != nil, toast?.step == past.step { toast = nil }
        // It has to be there before it can come in.
        if at != passed.count - 1 {
            passed.append(passed.remove(at: at))
            arrange()
            if !calm { try? await Task.sleep(for: .milliseconds(40)) }
        }
        passed.removeAll { $0 == past }
        if let here { ahead.insert(here, at: 0) }
        Haptics.nudge()
        guard let card = past.card, let step = past.step else {
            go(to: past.screen)
            did?(move)
            return
        }
        flying[card.id, default: 0] += 1
        returning.insert(card.id)
        gone.remove(.card(card.id))
        go(to: past.screen, card)
        await send(card.id, step.action) { returning.remove(card.id) }
        did?(move)
    }

    func bring(_ id: String) async {
        guard !busy, let card = deck?.later.first(where: { $0.id == id }) else { return }
        passed.removeAll { $0.step?.id == id }
        flying[id, default: 0] += 1
        returning.insert(id)
        browsing = false
        go(to: .card(id), card)
        await send(id, .back) { returning.remove(id) }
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

    /// At the end, where a swipe up has nothing else to go to.
    var pulls: Bool { here == nil && deck?.canCreate == true && !teaching }
    private func stretch(to far: CGFloat) {
        stretch = max(0, far) / Reach.drop
        let now = min(11, Int(stretch * 12))
        if now > notch, !caught { Haptics.notch(now, risky: false) }
        notch = now
        let there = far > Reach.drop - (caught ? Reach.slack : 0)
        guard there != caught else { return }
        there ? Haptics.ready(risky: false) : Haptics.unready()
        withAnimation(calm ? nil : .spring(duration: 0.35, bounce: 0.45)) { caught = there }
    }
    func create(listening: Bool = false) {
        guard deck?.canCreate == true, creating == nil, composer == nil, !busy else { return }
        creating = NewAgent(self)
        if listening { voice.hark() }
    }
    func created(_ launch: Launch) {
        creating = nil
        let step = Step(id: launch.id, action: .undo, until: .now + (deck?.undoSeconds ?? 5), launch: true)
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
        passed.removeAll { $0.step != nil }
        arrange()
        withAnimation(calm ? nil : .snappy) { toast = nil }
    }

    /// Puts the notice away. Its step can still be taken back with a swipe down. The tutorial needs it on screen.
    func hideToast() {
        guard !teaching else { missed?(); return }
        withAnimation(calm ? nil : .snappy) { toast = nil }
    }

    // Sound

    /// The microphone is shut while a film is heard, or it would take what the film says for an answer.
    func sound(_ place: String, _ on: Bool, loud: Bool = true) {
        guard on || playing == place else { return }
        playing = on ? place : nil
        self.loud = on && loud
        if self.loud { return voice.hush() }
        Task {
            // The next screen may have another one.
            try? await Task.sleep(for: .milliseconds(400))
            guard !self.loud else { return }
            if playing == nil { await Sound.quiet() }
            if !self.loud, UIApplication.shared.applicationState == .active { voice.resume() }
        }
    }

    // The finger

    /// A finger is down, and may still be for anything.
    func touch(_ lane: LaneID?) {
        touched = busy ? nil : lane
        if touched != nil { Haptics.prepare() }
    }

    /// The first points decide: along a lane or what is over the question, or the whole feed.
    func began(vertical: Bool, lane: LaneID?) {
        guard !busy else { return }
        holding = true
        by = .zero
        self.vertical = vertical
        self.lane = vertical ? nil : lane
        // With nothing chosen there is no going on.
        if lane == .next, shown.flatMap(half)?.choice.count == 0 { self.lane = nil }
        if self.lane == nil { touched = nil } else { hand.began() }
        notch = 0
        if vertical, pulls { Haptics.prepare() }
        returned = nil
        // What can no longer be undone does not come back.
        arrange()
    }

    func moved(_ by: CGSize, width: CGFloat) {
        guard holding else { return }
        self.by = by
        if vertical {
            // With nothing there, it resists.
            drag = by.height * (can(by.height > 0) ? 1 : 0.25)
            if pulls { stretch(to: -by.height) }
        } else if let lane {
            hand.moved(by.width, width: width, risky: isRisky(lane), pulls: shown?.canAsk == true)
        } else if let shown, !about(shown.id).isEmpty {
            slide = by.width * (about(shown.id).indices.contains(strip(shown.id) + (by.width < 0 ? 1 : -1)) ? 1 : 0.25)
        }
    }

    func ended(cancelled: Bool, speed: CGPoint = .zero, rested: Double = 0) {
        guard holding else { return }
        let lane = lane, push = push, go = lane != nil && hand.ended(cancelled: cancelled, speed: speed, rested: rested)
        holding = false
        touched = nil
        /// A flick is enough, unless it goes back.
        func far(_ by: CGFloat, _ speed: CGFloat) -> Bool { !cancelled && (abs(speed) > 250 && abs(by) > 20 ? (speed < 0) == (by < 0) : abs(by) > Reach.away) }
        if vertical, pulls, by.height < 0 {
            // Thrown back at the last moment.
            let opens = caught && !cancelled && speed.y < 600
            rest()
            return opens ? create() : ()
        }
        if vertical, far(by.height, speed.y) { return by.height < 0 ? forward() : backward() }
        if slide != 0, far(by.width, speed.x) { return turn(by: by.width < 0 ? 1 : -1) }
        guard go, let lane else {
            if !cancelled, slide == 0 { missed?() }
            if let lane, hand.unsent { tell(lane) }
            return rest(speed.x)
        }
        guard push <= 0 else { Task { await self.push(lane, speed: speed.x) }; return }
        rest(speed.x)
        pull(lane)
    }

    private func tell(_ lane: LaneID) {
        returned = lane
        AccessibilityNotification.Announcement(String(localized: "Not sent")).post()
        telling?.cancel()
        telling = Task {
            try? await Task.sleep(for: .seconds(1.6))
            if !Task.isCancelled { returned = nil }
        }
    }

    /// Asks about a lane. Pulling your own words sends them as the question.
    func pull(_ lane: LaneID) {
        if lane == .other, !words.isEmpty { Task { await ask(words) } }
        else if case .option(let i) = lane { compose(.ask, option: i) }
        else { compose(.ask) }
    }

    private func rest(_ speed: CGFloat = 0) {
        withAnimation(calm ? nil : .spring(response: 0.34, dampingFraction: 0.78)) {
            drag = 0
            slide = 0
            stretch = 0
            caught = false
        }
        hand.rest(speed)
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
