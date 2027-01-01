import Foundation

// What the server sends. The names are the ones of its JSON.

nonisolated struct Option: Codable, Equatable, Sendable { var label: String; var risky = false; var sub: String? }
nonisolated struct Exchange: Codable, Equatable, Sendable { var q: String; var a: String? }

/// A file that the agent named.
nonisolated struct Attachment: Codable, Equatable, Identifiable, Sendable {
    var id: String
    var name: String
    /// image, pdf, video, audio, html, markdown or text. As words, so that a new one does not break an old app.
    var kind: String
    /// As the agent wrote it.
    var at = ""

    static let scheme = "palante-file"
    /// How its name in a message leads to it.
    var link: URL { URL(string: "\(Self.scheme):\(id)")! }
    var icon: String {
        switch kind {
        case "image": "photo"
        case "video": "film"
        case "audio": "waveform"
        case "html": "macwindow"
        case "pdf", "markdown": "doc.richtext"
        default: "doc.text"
        }
    }
}
/// A file that went to the server, to go with some words.
nonisolated struct Sent: Codable, Equatable, Sendable { var id: String; var name: String }
/// A screen of its own for an option, or for a picture about all of them.
nonisolated struct Shot: Codable, Equatable, Sendable {
    var file: String
    var label = ""
    var sub: String?
    var star: Bool?
    /// The title of its part, on a page that draws several.
    var mark: String?
}

/// Something that an agent made or found, with a screen of its own in the feed.
nonisolated struct Post: Codable, Equatable, Identifiable, Sendable {
    var id: String
    /// The same for all that comes from one agent.
    var by = ""
    var agent = ""
    var repo = ""
    var at = 0.0
    /// What was told at once goes together.
    var batch = ""
    var title = ""
    var text = ""
    /// The one number that tells it.
    var figure = ""
    /// Another version of it was seen before.
    var again = false
    var file: Attachment?
    var shot: Shot?
    /// Which version of the file it shows.
    var v: String?
    /// The card that it was taken out of, with a server from before the feed.
    var card: String?

    /// Drawn from side to side. The rest is told with words.
    var isPicture: Bool { ["image", "html", "video", "pdf"].contains(file?.kind) }
    var age: Duration { .seconds(max(60, Date.now.timeIntervalSince1970 - at / 1000)) }
}
/// The order of what is not seen yet, each question after what it is about.
nonisolated struct Feed: Codable, Equatable, Sendable {
    struct Item: Codable, Equatable, Sendable {
        var post: String?
        var card: String?
        var about: [String]?
        var screen: Screen? { post.map(Screen.post) ?? card.map(Screen.card) }
    }
    var items: [Item]
    /// Newest first.
    var seen: [String]
}
nonisolated enum Screen: Hashable, Sendable { case post(String), card(String) }

/// One of several questions that are answered together.
nonisolated struct Ask: Codable, Equatable, Sendable {
    var question: String
    var options: [Option] = []
    var several = false
    /// It takes no words of your own.
    var fixed = false
}
nonisolated struct Choice: Codable, Equatable, Sendable {
    var options: [Int] = []
    var text = ""
    /// They go with the text.
    var files: [Sent]?
    var count: Int { options.count + (text.isEmpty ? 0 : 1) }
}
/// Where a card with several questions is, and its answers until they all go together.
nonisolated struct Half: Codable, Equatable, Sendable {
    let asks: [Ask]
    var at = 0
    var choices: [Choice]
    init(_ asks: [Ask]) { self.asks = asks; choices = asks.map { _ in Choice() } }

    var ask: Ask { asks[at] }
    var choice: Choice { get { choices[at] } set { choices[at] = newValue } }
    var last: Bool { at == asks.count - 1 }
    /// The lanes of each question have their own places on screen.
    func place(_ card: Card) -> String { "\(card.id)/\(at)" }
    var said: String {
        zip(asks, choices).map { ask, choice in
            (choice.options.sorted().map { ask.options[$0].label } + [choice.text]).filter { !$0.isEmpty }.joined(separator: ", ")
        }.joined(separator: " · ")
    }

    static var saved: [String: Half] {
        get { UserDefaults.standard.data(forKey: "steps").flatMap { try? JSONDecoder().decode([String: Half].self, from: $0) } ?? [:] }
        set { UserDefaults.standard.set(try? JSONEncoder().encode(newValue), forKey: "steps") }
    }
}

nonisolated struct Card: Codable, Equatable, Identifiable, Sendable {
    var id: String
    var title = ""
    var repo = ""
    var branch = ""
    var since = Date.now.timeIntervalSince1970 * 1000
    var question: String
    var why = ""
    var options: [Option] = []
    var recommended = -1
    var blocks = ""
    var thread: [Exchange] = []
    var error = ""
    var picker = false
    var canAsk = true
    // Not in the servers from before several questions. The ones that send it say `picker` too, for the apps from before.
    var steps: [Ask]?
    /// What the agent left undone, when it asked nothing. Not in older servers.
    var left: [String]?
    // Not in the servers from before files.
    var files: [Attachment]?
    /// Without the films, in a server from before they had a screen.
    var shots: [Shot]?
    var screens: [Shot]?

    /// How many workspaces are finished, on their card, and how many more could not be closed.
    var finished: Int?
    var kept: Int?
    /// Where its notices go. It stays when the card is written again with another id. Not in older servers.
    var notice: String?

    var unfinished: [String] { left ?? [] }
    /// What it shows, as the feed has it.
    var made: [Post] {
        (screens ?? shots ?? []).enumerated().compactMap { n, shot in
            guard let file = files?.first(where: { $0.id == shot.file }) else { return nil }
            return Post(id: "\(id)/\(n)", by: id, agent: title, repo: repo, at: since, batch: id, title: shot.label, text: shot.sub ?? "", file: file, shot: shot, card: id)
        }
    }
    var place: String { [repo, branch].filter { !$0.isEmpty }.joined(separator: "/") }
    var age: Duration { .seconds(max(60, Date.now.timeIntervalSince1970 - since / 1000)) }
    /// Changes when there is something new to read in the detail.
    var detailKey: String { "\(id):\(thread.count):\(question)" }
}

nonisolated struct Done: Codable, Equatable, Identifiable, Sendable { var id: String; var answer: String; var title: String }

nonisolated struct Deck: Codable, Equatable, Sendable {
    var cards: [Card] = []
    var later: [Card] = []
    var asked = 0
    var done: [Done] = []
    var error = ""
    var undoSeconds = 5.0
    var voice = false
    var signOut = false
    // Not in the servers from before new agents.
    var launches: [Launch]?
    var canCreate: Bool?
    /// Nil in the servers from before files for the agents.
    var attachMB: Double?
    var canAttach: Bool { (attachMB ?? 0) > 0 }
    /// Nil in the servers from before the list of what runs now.
    var working: Int?
    var kept: Int?
    /// The years with a recap, newest first.
    var recaps: [String]?
    /// Names this deck, to wait for the next one. Not in older servers.
    var tag: String?
    /// The server sends its own notices.
    var push: Bool?
    // Not in the servers from before the feed.
    var feed: Feed?
    var posts: [Post]?

    /// With a feed in any case: without one from the server, each card comes after its own pictures.
    var fed: Deck {
        guard feed == nil else { return self }
        var deck = self
        deck.posts = (cards + later).flatMap(\.made)
        deck.feed = Feed(items: cards.flatMap { card in card.made.map { Feed.Item(post: $0.id) } + [Feed.Item(card: card.id, about: card.made.map(\.id))] }, seen: [])
        return deck
    }

    var waiting: Int {
        guard let working else { return asked + (launches ?? []).filter { $0.state != .on && $0.state != .failed }.count }
        return working + (launches ?? []).filter { $0.state == .held || $0.state == .starting }.count
    }
}

/// What runs now, and what waits for a machine.
nonisolated struct Now: Codable, Equatable, Sendable {
    struct Row: Codable, Equatable, Identifiable, Sendable {
        enum State: String, Codable, Sendable { case running, working, waiting }
        var id: String
        /// Empty when there is none to open.
        var agent = ""
        var name: String
        var machine = ""
        var said = ""
        var state: State
        var since = 0.0
        var until = 0.0

        func gone(at now: Date) -> Double? {
            guard state == .running, until > since else { return nil }
            return min(1, max(0, (now.timeIntervalSince1970 * 1000 - since) / (until - since)))
        }
        /// Negative when it goes over.
        func left(at now: Date) -> Duration { .milliseconds(until - now.timeIntervalSince1970 * 1000) }
        func taken(at now: Date) -> Duration { .milliseconds(max(60_000, now.timeIntervalSince1970 * 1000 - since)) }
    }
    var rows: [Row] = []
    var away: [String] = []
    var failed = false
}

/// An agent that was asked for.
nonisolated struct Launch: Codable, Equatable, Identifiable, Sendable {
    enum State: String, Codable, Sendable { case held, starting, sent, on, failed }
    var id: String
    var `where`: String
    var repo: String
    var task: String
    var state = State.held
    var releaseAt = 0.0
    var branch = ""
    var error = ""
    /// It failed, and an agent may be running all the same.
    var unsure = false
    var canRetry = false
    var program: String?
    var model: String?
    var effort: String?
    var files: [Sent]?

    var brain: Brain? { program.map { Brain(program: $0, model: model, effort: effort) } }
    var name: String { branch.split(separator: "/").last.map(String.init) ?? `where` }
}
nonisolated struct Repo: Codable, Equatable, Identifiable, Sendable { var id: String; var name: String }
nonisolated struct Repos: Codable, Equatable, Sendable {
    var repos: [Repo]
    var recent: [String]
    /// Put away, and only found by their name. Not in the servers from before them.
    var hidden: [Repo]?
    /// Folders of the server that are not in the list yet. Nil when it takes no new projects.
    var folders: [Repo]?
    /// On their way, or not come. Nil when it cannot clone.
    var clones: [Clone]?
    var all: [Repo] { repos + (hidden ?? []) }
}
/// Where a new project would go, or what is there already.
nonisolated struct Found: Codable, Equatable, Sendable {
    enum State: String, Codable, Sendable { case new, there, listed, taken, missing, invalid }
    var state: State
    var id: String?
    var name: String
}
/// A repo that the server brings from its address.
nonisolated struct Clone: Codable, Equatable, Identifiable, Sendable {
    enum State: String, Codable, Sendable { case running, done, failed }
    var id = ""
    var url = ""
    var host = ""
    var name = ""
    var state: State
    var percent = 0
    /// A word for the reason, see `Say.notCloned`.
    var error: String?
    /// Where an agent can go, once it is done.
    var repo: String?
}
/// What a new agent runs in. Without a model it is the one that its program uses by itself.
nonisolated struct Brain: Codable, Equatable, Sendable {
    var program: String
    var model: String?
    var effort: String?
}
nonisolated struct Model: Codable, Equatable, Identifiable, Sendable {
    var id: String
    var name: String
    var efforts: [String]
    var old: Bool?
}
nonisolated struct Program: Codable, Equatable, Identifiable, Sendable {
    var id: String
    var name: String
    /// It reaches several providers, so its own model could be of any of them.
    var needsModel: Bool?
    var models: [Model]
}
nonisolated struct Programs: Codable, Equatable, Sendable {
    var programs: [Program]
    /// The last ones that were chosen, newest first.
    var chosen: [Brain]
}
/// Words for a new agent, and the repo they name.
nonisolated struct Dictated: Codable, Equatable, Sendable { var text: String; var repo: String? }

nonisolated struct Detail: Codable, Equatable, Sendable { var text: String; var pull: Pull? }
nonisolated struct Pull: Codable, Equatable, Sendable {
    var number: Int, title: String, url: String, files: Int, add: Int, del: Int
    var checks: [Check], diff: [FileDiff]
}
nonisolated struct Check: Codable, Equatable, Sendable { var name: String; var state: State; enum State: String, Codable, Sendable { case ok, failed, pending } }
nonisolated struct FileDiff: Codable, Equatable, Sendable { var path: String, add: Int, del: Int, lines: [Line] }
nonisolated struct Line: Codable, Equatable, Sendable { var kind: Kind, n: Int, text: String; enum Kind: String, Codable, Sendable { case hunk, add, del, same } }

/// What a phrase asks for. The server decides it, with the same rules for every client.
nonisolated struct Heard: Codable, Equatable, Sendable {
    enum Act: String, Codable, Sendable { case answer, reply, ask, draft, later, back, send, clear, nothing }
    var `do`: Act
    var option: Int?
    var text: String?
}
