import UIKit

/// A deck with made-up cards that lives in the phone and sends nothing. The tutorial and the tests run on it.
final class SampleDeck: DeckService {
    private var all: [Card]
    private var put: Set<String> = []
    private var held: [(card: Card, answer: String)] = []
    private var asked: [String: Exchange] = [:]
    private let undoSeconds: Double
    private let patience: Duration
    private(set) var log: [String] = []
    private var launches: [Launch] = []
    private var used: [String] = []
    private var clones: [(clone: Clone, since: ContinuousClock.Instant)] = []
    private var brought: [Repo] = []
    private var chosen: [Brain] = []
    var work = Now()
    var year = Recap.sample
    /// Fails like a server that went away.
    var broken: Trouble?
    var attachMB = 100.0

    static let colour = Card(
        id: "colour", title: String(localized: "palette", table: "Sample"), repo: "sample", branch: "button-colour",
        question: String(localized: "Which colour for the button?", table: "Sample"), why: String(localized: "Both can be read in dark mode", table: "Sample"),
        options: [.init(label: String(localized: "Green", table: "Sample")), .init(label: String(localized: "Blue", table: "Sample"))], recommended: 0)
    static let merge = Card(
        id: "merge", title: String(localized: "parser", table: "Sample"), repo: "sample", branch: "keep-comments",
        question: String(localized: "Merge #42 now?", table: "Sample"), why: String(localized: "One check is still running", table: "Sample"),
        options: [.init(label: String(localized: "Merge #42", table: "Sample"), risky: true), .init(label: String(localized: "Wait", table: "Sample"))],
        recommended: 0, blocks: String(localized: "the release", table: "Sample"))

    /// A picture of each colour, for the tutorial.
    static var buttons: [Post] {
        colour.options.enumerated().map { n, option in
            let file = Attachment(id: "button-\(n)", name: "button-\(n).png", kind: "image")
            return Post(id: file.id, by: colour.id, agent: colour.title, repo: "sample", at: Date.now.timeIntervalSince1970 * 1000, batch: colour.id, title: option.label, file: file, shot: Shot(file: file.id, label: option.label), v: "1")
        }
    }
    private static func button(_ name: String) -> Data? {
        guard let at = ["button-0", "button-1"].firstIndex(of: name) else { return nil }
        let size = CGSize(width: 600, height: 800)
        return UIGraphicsImageRenderer(size: size, format: .init(for: .init(displayScale: 1))).pngData { page in
            func block(_ colour: UIColor, _ x: CGFloat, _ y: CGFloat, _ width: CGFloat, _ height: CGFloat) {
                colour.setFill()
                UIBezierPath(roundedRect: CGRect(x: x, y: y, width: width, height: height), cornerRadius: min(28, height / 2)).fill()
            }
            UIColor(white: 0.96, alpha: 1).setFill()
            page.fill(CGRect(origin: .zero, size: size))
            block(UIColor(white: 0.86, alpha: 1), 60, 70, 480, 300)
            for (row, width) in [480.0, 420, 300].enumerated() { block(UIColor(white: 0.8, alpha: 1), 60, 420 + 46 * CGFloat(row), width, 22) }
            block(at == 0 ? UIColor(red: 0.1, green: 0.6, blue: 0.33, alpha: 1) : UIColor(red: 0.13, green: 0.4, blue: 0.9, alpha: 1), 60, 620, 480, 110)
            block(.white, 210, 663, 180, 24)
        }
    }

    /// For the tests, which a busy Mac can hold for longer than that: -undo 30
    static var undo: Double {
        #if DEBUG
        let asked = UserDefaults.standard.double(forKey: "undo")
        if asked > 0 { return asked }
        #endif
        return 5
    }
    /// The same for how long a clone takes, with `-clone`.
    private var cloning: Duration {
        #if DEBUG
        let asked = UserDefaults.standard.double(forKey: "clone")
        if asked > 0 { return .seconds(asked) }
        #endif
        return patience * 5
    }

    init(_ cards: [Card] = [colour, merge], undoSeconds: Double = undo, patience: Duration = .seconds(1.6)) {
        all = cards
        self.undoSeconds = undoSeconds
        self.patience = patience
    }

    func deck() async throws -> Deck {
        if let broken { throw broken }
        let open = all.filter { card in asked[card.id] == nil && !held.contains { $0.card.id == card.id } }
        return Deck(
            cards: open.filter { !put.contains($0.id) }, later: open.filter { put.contains($0.id) }, asked: asked.count,
            done: held.reversed().map { Done(id: $0.card.id, answer: $0.answer, title: $0.card.title) }, undoSeconds: undoSeconds, voice: true, launches: launches, canCreate: true, attachMB: attachMB, working: work.rows.count, recaps: [year.period],
            feed: feed(open.filter { !put.contains($0.id) }), posts: posts.isEmpty ? nil : posts)
    }

    /// It names no deck, so nobody waits for the next one.
    func deck(after tag: String) async throws -> Deck? { nil }

    func detail(_ id: String) async throws -> Detail {
        if id.hasPrefix("finished") { return Detail(text: "- **parser** `sample/parser`: Branch merged\n\n### Not closed\n- **guide** `sample/guide`: 1 commit not pushed") }
        guard id == "merge" else { return Detail(text: String(localized: "The button works in both themes.\n\n- `Button.swift` changed\n- Contrast is **5.2:1** with green and **4.8:1** with blue", table: "Sample")) }
        return Detail(text: String(localized: "The parser keeps the comments now. `unit` is green and `e2e` is still running.\n\nMerging it starts the release.", table: "Sample"), pull: Pull(
            number: 42, title: "Parser: keep comments", url: "https://example.com/pull/42", files: 1, add: 3, del: 1,
            checks: [.init(name: "e2e", state: .pending), .init(name: "unit", state: .ok)],
            diff: [.init(path: "src/parser.ts", add: 3, del: 1, lines: [
                .init(kind: .hunk, n: 0, text: "@@ -10,4 +10,6 @@ export function parse"),
                .init(kind: .same, n: 10, text: "  const tokens = scan(source)"),
                .init(kind: .del, n: 11, text: "  return build(tokens)"),
                .init(kind: .add, n: 11, text: "  const comments = tokens.filter(isComment)"),
                .init(kind: .add, n: 12, text: "  const code = tokens.filter(isCode)"),
                .init(kind: .add, n: 13, text: "  return build(code, comments)"),
                .init(kind: .same, n: 14, text: "}"),
            ])]))
    }

    /// What agents made, for a deck with a feed. Each card takes the ones of its own agent.
    var posts: [Post] = []
    private(set) var seen: [String] = []
    private func feed(_ open: [Card]) -> Feed? {
        guard !posts.isEmpty else { return nil }
        let fresh = posts.filter { !seen.contains($0.id) }, by = Set(open.map(\.id))
        func about(_ card: Card) -> [Post] { posts.filter { $0.by == card.id } }
        return Feed(
            items: open.flatMap { card in fresh.filter { $0.by == card.id }.map { Feed.Item(post: $0.id) } + [Feed.Item(card: card.id, about: about(card).map(\.id))] } + fresh.filter { !by.contains($0.by) }.map { Feed.Item(post: $0.id) },
            seen: seen.reversed())
    }
    /// One that cannot wait.
    func add(_ card: Card) { all.insert(card, at: 0) }
    func see(_ posts: [String]) async throws {
        if let broken { throw broken }
        seen += posts.filter { !seen.contains($0) }
    }
    func file(of post: Post) async throws -> URL {
        guard let file = post.file else { throw Trouble.closed }
        return try await self.file(file, of: post.id)
    }
    func file(_ file: Attachment, of card: String) async throws -> URL {
        if let data = Self.button(file.id) {
            let place = URL.temporaryDirectory.appending(path: file.name)
            try data.write(to: place)
            return place
        }
        #if DEBUG
        if let data = Self.texts[file.id].map({ Data($0.utf8) }) ?? Self.media(file.id) {
            let place = URL.temporaryDirectory.appending(path: file.name)
            try data.write(to: place)
            return place
        }
        #endif
        throw Trouble.closed
    }

    func now() async throws -> Now {
        if let broken { throw broken }
        return work
    }
    func recap(_ year: String) async throws -> Recap { self.year }
    func said(_ agent: String) async throws -> Detail { Detail(text: work.rows.first { $0.agent == agent }?.said ?? "") }

    func act(_ id: String, _ action: Action) async throws {
        if let broken { throw broken }
        guard let i = all.firstIndex(where: { $0.id == id }) else { throw Trouble.closed }
        switch action {
        case .answer(let option): held.append((all[i], all[i].options[option].label)); log.append("\(id) = \(all[i].options[option].label)")
        case .reply(let text, let files): held.append((all[i], text)); log.append("\(id) = \(text)" + Self.list(files))
        case .steps(let choices):
            var half = Half(all[i].steps ?? [])
            half.choices = choices
            held.append((all[i], half.said))
            log.append("\(id) = \(half.said)")
        case .undo:
            guard let last = held.lastIndex(where: { $0.card.id == id }) else { throw Trouble.closed }
            held.remove(at: last)
            log.append("\(id) undone")
        case .later: put.insert(id); log.append("\(id) later")
        case .back: put.remove(id); log.append("\(id) back")
        case .ask(let text, _, let files):
            asked[id] = Exchange(q: text)
            log.append("\(id) ? \(text)" + Self.list(files))
            Task {
                try? await Task.sleep(for: patience)
                asked[id] = nil
                all[i].thread.append(Exchange(q: text, a: String(localized: "A flaky link test. It passes now.", table: "Sample")))
            }
        }
    }

    func hear(_ sound: Data, card: String?) async throws -> Heard {
        #if DEBUG
        // For the tests: with -heard 1 every phrase is the second option.
        if let option = UserDefaults.standard.string(forKey: "heard").flatMap(Int.init) { return Heard(do: .answer, option: option) }
        #endif
        return Heard(do: .nothing)
    }
    func words(_ sound: Data, card: String?) async throws -> String { "" }
    func dictated(_ sound: Data) async throws -> Dictated { Dictated(text: "") }

    func repos() async throws -> Repos {
        if let broken { throw broken }
        return Repos(repos: ["api", "blog", "catalog", "infrastructure-and-deployment-scripts", "mobile", "sample", "web", "web-shop"].map { Repo(id: $0, name: $0) } + brought, recent: used, hidden: [Repo(id: "old-shop", name: "old-shop")], folders: [Repo(id: "folder:/old-site", name: "old-site")], clones: clones.map { look($0) })
    }
    func programs() async throws -> Programs {
        if let broken { throw broken }
        func models(_ names: [String], old: [String] = [], _ efforts: [String]) -> [Model] { names.map { Model(id: $0, name: $0, efforts: efforts) } + old.map { Model(id: $0, name: $0, efforts: efforts, old: true) } }
        return Programs(programs: [
            Program(id: "claude", name: "Claude", models: models(["Opus 5.6", "Fable 5.2", "Sonnet 5.6", "Haiku 5.5"], old: ["Opus 5.5", "Sonnet 5.5"], ["low", "medium", "high", "xhigh", "max"])),
            Program(id: "codex", name: "Codex", models: models(["GPT-6 Luna"], old: ["GPT-5.6 Luna"], ["low", "high"])),
            Program(id: "open/router", name: "OpenRouter", needsModel: true, models: models(["DeepSeek V4.1 Flash", "Kimi K3", "Qwen 4 Coder"], ["none", "high"])),
        ], chosen: chosen)
    }
    func project(_ name: String) async throws -> Found {
        if let broken { throw broken }
        let slug = name.lowercased().split { !$0.isLetter && !$0.isNumber }.joined(separator: "-")
        return slug.isEmpty ? Found(state: .invalid, name: "") : slug == "old-site" ? Found(state: .there, id: "folder:/old-site", name: slug) : Found(state: .new, id: "new:\(slug)", name: slug)
    }
    /// One whose name has "lost" in it does not come.
    func clone(_ address: String) async throws -> Clone {
        if let broken { throw broken }
        let parts = address.split { ":/@".contains($0) }.map(String.init)
        guard parts.count > 2, let name = parts.last?.replacing(".git", with: "") else { return Clone(state: .failed, error: "address") }
        clones.append((Clone(id: UUID().uuidString, url: address, host: parts[1], name: name, state: .running), .now))
        return clones.last!.clone
    }
    func cloned(_ id: String) async throws -> Clone {
        if let broken { throw broken }
        guard let i = clones.firstIndex(where: { $0.clone.id == id }) else { throw Trouble.closed }
        let clone = look(clones[i])
        if let repo = clone.repo {
            clones.remove(at: i)
            brought.append(Repo(id: repo, name: clone.name))
            used.insert(repo, at: 0)
        }
        return clone
    }
    func cancelClone(_ id: String) async throws { clones.removeAll { $0.clone.id == id } }
    private func look(_ one: (clone: Clone, since: ContinuousClock.Instant)) -> Clone {
        var clone = one.clone
        clone.percent = min(100, Int((ContinuousClock.now - one.since) / cloning * 100))
        if clone.percent > 30, clone.name.contains("lost") { (clone.state, clone.error) = (.failed, "missing") }
        else if clone.percent == 100 { (clone.state, clone.repo) = (.done, clone.name) }
        return clone
    }
    private static func list(_ files: [Sent]) -> String { files.isEmpty ? "" : " + " + files.map(\.name).joined(separator: ", ") }
    func upload(_ file: URL) async throws -> Sent {
        if let broken { throw broken }
        return Sent(id: UUID().uuidString, name: file.lastPathComponent)
    }
    func launch(_ repo: String, task: String, brain: Brain?, files: [Sent]) async throws -> Launch {
        if let broken { throw broken }
        used = [repo] + used.filter { $0 != repo }
        if let brain { chosen = [brain] + chosen.filter { $0.program != brain.program || $0.model != brain.model } }
        let name = repo.split { ":/".contains($0) }.last.map(String.init) ?? repo
        launches.append(Launch(id: UUID().uuidString, where: name, repo: repo, task: task, program: brain?.program, model: brain?.model, effort: brain?.effort, files: files))
        return start(launches.count - 1)
    }
    func undoLaunch(_ id: String) async throws -> Launch {
        guard let i = launches.firstIndex(where: { $0.id == id && ($0.state == .held || $0.state == .failed) }) else { throw Trouble.closed }
        log.append("undone: \(launches[i].task)")
        return launches.remove(at: i)
    }
    func retryLaunch(_ id: String) async throws -> Launch {
        guard let i = launches.firstIndex(where: { $0.id == id && $0.canRetry }) else { throw Trouble.closed }
        return start(i)
    }
    /// It starts when the undo runs out. A task that says "fail" does not the first time.
    private func start(_ i: Int) -> Launch {
        let again = launches[i].state == .failed
        launches[i].state = .held
        launches[i].releaseAt = Date.now.timeIntervalSince1970 * 1000
        let held = launches[i]
        Task {
            try? await Task.sleep(for: .seconds(undoSeconds))
            guard let i = launches.firstIndex(where: { $0.id == held.id }) else { return }
            log.append("\(held.repo) < \(held.task)")
            launches[i].state = .sent
            try? await Task.sleep(for: patience)
            if held.task.contains("fail"), !again {
                launches[i].state = .failed
                launches[i].canRetry = true
                launches[i].error = "The base branch is gone"
            } else {
                launches[i].state = .on
                launches[i].branch = "compact-mode"
            }
        }
        return held
    }
}

#if DEBUG
extension SampleDeck {
    /// A letter of several screens, made as they are for a mail program: a table of a fixed width, with pictures inside.
    private static var letter: String {
        let parts = [("Tomatoes on a balcony", "c0563b"), ("A bench from two old doors", "3f6f8f"), ("Bread without kneading", "b98a3a")].map { title, colour in
            let drawing = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 600 300'><rect width='600' height='300' fill='#\(colour)'/><circle cx='300' cy='150' r='90' fill='#fff' opacity='.6'/></svg>"
            return """
            <tr><td style="padding:24px"><img alt="\(title)" width="552" style="display:block" src="data:image/svg+xml;base64,\(Data(drawing.utf8).base64EncodedString())">
            <h2>\(title)</h2><p>\(String(repeating: "It takes an afternoon, and most of it is waiting. Start with what you have at home and write down what you change. ", count: 4))</p></td></tr>
            """
        }
        return "<!doctype html><body style=\"margin:0;background:#eee;color:#222;font:16px/1.5 sans-serif\"><table align=center width=600 cellspacing=0 style=\"width:600px;background:#fff\"><tr><td style=\"padding:24px\"><h1>The spring letter</h1><p>Three things to make this month.</p></td></tr>\(parts.joined())</table></body>"
    }

    /// As the system hands over the one that was just taken.
    static func screenshot() -> NSItemProvider {
        let place = URL.temporaryDirectory.appending(path: "Screenshot.png")
        let image = UIGraphicsImageRenderer(size: CGSize(width: 60, height: 120)).image { UIColor.systemTeal.setFill(); $0.fill(CGRect(x: 0, y: 0, width: 60, height: 120)) }
        try? image.pngData()?.write(to: place)
        let provider = NSItemProvider(contentsOf: place) ?? NSItemProvider()
        provider.suggestedName = "Screenshot"
        return provider
    }
    static let texts = [
        "page": """
        <!doctype html><style>main{display:flex;flex-wrap:wrap;gap:40px}.phone{width:240px;height:480px;border-radius:30px;background:#eef;border:1px solid #99a;overflow:hidden;position:relative}
        .bar{position:absolute;background:#2f6f5e}</style><main>
        <section><header><h2>Side panel</h2><p>It slides in from the left.</p></header><div class="phone"><div class="bar" style="inset:0 40% 0 0"></div></div></section>
        <section><header><h2>Top bar</h2><p>Always in sight.</p></header><div class="phone"><div class="bar" style="inset:0 0 82% 0"></div></div></section>
        <section><header><h2>Bottom sheet</h2><p>One thumb is enough.</p></header><div class="phone"><div class="bar" style="inset:55% 0 0 0"></div></div></section></main>
        <script>document.title = (() => { try { return String(localStorage.length) } catch { return 'caged' } })(); fetch('https://example.com').catch(() => document.title += ' offline'); location.href = 'https://example.com'</script>
        """,
        "letter": letter,
        "scroll": "<!doctype html><body style='margin:0;background:#fff;color:#222;font:18px/1.6 system-ui'><div style='height:40px;background:#f00'></div>\(String(repeating: "<p style='margin:24px'>It takes an afternoon, and most of it is waiting. Start with what you have at home and write down what you change.</p>", count: 16))<div style='height:40px;background:#00f'></div></body>",
        "mail": """
        <!doctype html><style>body{margin:0;background:#fbf8f2;color:#1c241f;font:17px/1.5 system-ui}h1{font-size:34px;line-height:1.1;margin:28px 24px 0}p{margin:14px 24px}.a,.b,.c{height:220px;background:linear-gradient(#8fd0d8,#3f8f5c)}.b{background:linear-gradient(#5b62c9,#2f6fd0)}.c{background:linear-gradient(#f0b27a,#a8553a)}a{display:block;margin:24px;padding:16px;border-radius:12px;background:#1f5a43;color:#fff;text-align:center;font-weight:600}</style>
        <div class="a"></div><h1>Spring is for walking</h1><p>Three new ways of one day, to begin slowly.</p><div class="b"></div><p>The lake, by canoe and without a hurry. We leave at nine.</p><div class="c"></div><p>And the long one, for who wants more.</p><a>See the ways</a>
        """,
        // Longer than a screen many times over.
        "report": "# A week of the importer\n\nEvery file got in, and two of them came late.\n\n\((1...40).map { "## Day \($0)\n\n- **Files:** \($0 * 12), and all of them were read once\n- The slowest one took `\($0 + 3) s`, which is less than the day before\n\nNobody had to look at anything by hand, and what came after midnight waited for the morning.\n" }.joined(separator: "\n"))\n## The end\n\nThis is the last line of the report.\n",
        "code": "struct Filter {\n    var from: Date?\n    var to: Date?\n}\n",
        "plan": "# Filters\n\n- **Side panel** keeps the list in view\n- `Filter.swift` holds the dates\n",
    ]
}
extension Now {
    static func sample(late: Bool) -> Now {
        let now = Date.now.timeIntervalSince1970 * 1000, minute = 60_000.0
        return Now(rows: [
            Row(id: "1", agent: "1", name: "filters", machine: "Desktop", said: "Rendering the last scene.", state: .running, since: now - 20 * minute, until: now + (late ? -8 : 12) * minute),
            Row(id: "2", agent: "2", name: "a-very-long-name-for-an-agent-that-builds", machine: "Server", said: "The tests pass, and now I build the package for both systems before I ask you anything.", state: .running, since: now - 15 * minute, until: now + 34 * minute),
            Row(id: "3", agent: "3", name: "links", machine: "Server", said: "Two links were broken.", state: .working, since: now - 20 * minute),
            Row(id: "4", name: "questions", state: .waiting),
        ], away: late ? ["Laptop"] : [])
    }
}
extension Card {
    /// Several questions at once.
    static let export = Card(
        id: "export", title: "table", repo: "sample", branch: "export", question: "Which format do I export?", picker: true, canAsk: false,
        steps: [
            Ask(question: "Which format do I export?", options: [.init(label: "CSV"), .init(label: "Excel")]),
            Ask(question: "Which columns go in?", options: [.init(label: "Date"), .init(label: "Customer"), .init(label: "Total")], several: true),
            Ask(question: "Where does the button go?", options: [.init(label: "At the top"), .init(label: "In the menu")]),
        ])
    /// Options with a picture each.
    static let story = Card(
        id: "story", title: "date-filter", repo: "sample", branch: "filters", question: "Where do the filters go?", why: "All three work with one hand",
        options: [.init(label: "Side panel", sub: "It slides in from the left, and the list stays in view."), .init(label: "Top bar", sub: "Always in sight, and it takes a row from the list."), .init(label: "Bottom sheet", sub: "One thumb is enough. It covers half of the list while it is open.")],
        recommended: 2, files: [.init(id: "page", name: "filters.html", kind: "html", at: "filters.html"), .init(id: "code", name: "Filter.swift", kind: "text", at: "Filter.swift"), .init(id: "plan", name: "plan.md", kind: "markdown", at: "plan.md")],
        shots: [
            .init(file: "page", label: "Side panel", sub: "It slides in from the left, and the list stays in view.", mark: "Side panel"),
            .init(file: "page", label: "Top bar", sub: "Always in sight, and it takes a row from the list.", mark: "Top bar"),
            .init(file: "page", label: "Bottom sheet", sub: "One thumb is enough. It covers half of the list while it is open.", star: true, mark: "Bottom sheet"),
        ])
    /// A page to read before a plain yes or no.
    static let letter = Card(
        id: "letter", title: "spring-letter", repo: "sample", branch: "letter", question: "Send the letter?", why: "It goes out on Monday",
        options: [.init(label: "Send it"), .init(label: "Wait")],
        files: [.init(id: "letter", name: "letter.html", kind: "html", at: "letter.html")], shots: [.init(file: "letter", label: "The letter")])
    /// Options that do not fit.
    static let crowd = Card(
        id: "crowd", title: "Rewrite the payments importer so that it survives partial files", repo: "sample", branch: "import", question: "Which banks?", picker: true, canAsk: false,
        steps: [
            Ask(question: "Which of these banks does the importer have to go on reading after the change, even if some of their files arrive late?", options: (1...7).map {
                .init(label: "Bank number \($0), which sends its files every night between two and four in the morning and closes the connection early")
            }, several: true),
            Ask(question: "Delete the old files?", options: [.init(label: "Delete them", risky: true), .init(label: "Keep them")], fixed: true),
        ])
    static let finished = Card(
        id: "finished-1", question: "3 finished", options: [.init(label: "Close parser", risky: true, sub: "Branch merged"), .init(label: "Close palette", risky: true, sub: "Branch merged"),
            .init(label: "Close api-questions", risky: true, sub: "No changes"), .init(label: "Close all 3", risky: true, sub: "")], canAsk: false, finished: 3, kept: 1)
    /// An agent that ended with loose ends, for the pictures.
    static let loose = Card(
        id: "filters", title: "date-filter", repo: "sample", branch: "date-filter", question: "2 things left", options: [.init(label: "Go on with it"), .init(label: "Leave it")], recommended: 0,
        left: ["Try the date filter on a tablet", "Update the guide with the new screen, also in Spanish"])
    /// The worst that fits in a card, for the pictures.
    static let long = Card(
        id: "merge", title: "Rewrite the payments importer so that it survives partial files", repo: "a-very-long-organisation-name", branch: "feature/importer-that-survives-partial-files-and-retries",
        since: 0, question: "The importer drops the last batch when the bank closes the connection early: retry the whole file, or keep what arrived and mark it as partial?",
        why: "Retrying is safer but takes about forty minutes and blocks every other import while it runs",
        options: [.init(label: "Retry the whole file every time, even if it takes longer"), .init(label: "Keep what arrived and mark the file as partial", risky: true), .init(label: "Delete the partial batch and tell the bank", risky: true), .init(label: "Wait")],
        recommended: 1, blocks: "the release and two more agents", thread: [Exchange(q: "How often does it happen?", a: "Eleven times in the last month, always between two and four in the morning, when the bank restarts its servers.")])
}
#endif

extension Recap {
    /// A made-up year. Their sum is 1,284, in an order that looks like none.
    static let sample = Recap(
        period: "2026", decisions: 1284, accepted: 861, denied: 164, chosen: 188, replied: 71, asked: 97, recommended: .init(offered: 1012, taken: 729),
        flock: (0..<1284).map { let i = $0 * 7919 % 1284; return i < 861 ? .accept : i < 1025 ? .deny : i < 1213 ? .choose : .reply },
        month: .init(at: "2026-11", decisions: 224, from: 858), day: .init(at: "2026-11-17", decisions: 31), hour: 23,
        no: .init(at: 1_794_916_800_000, repo: "web-shop", question: String(localized: "Change the logo?", table: "Sample"), answer: String(localized: "No, leave it as it is", table: "Sample")))
    /// One that has just begun.
    static let few = Recap(
        period: "2027", decisions: 2, accepted: 2, asked: 1, recommended: .init(offered: 2, taken: 2), flock: [.accept, .accept],
        month: .init(at: "2027-01", decisions: 2, from: 0), day: .init(at: "2027-01-01", decisions: 2), hour: 1)
}
