import Foundation

nonisolated enum Action: Equatable, Sendable {
    case answer(option: Int), reply(String, files: [Sent] = []), steps([Choice]), ask(String, option: Int?, files: [Sent] = []), undo, later, back
}

nonisolated enum Trouble: Error, Equatable {
    /// The phone has no network, or it has one and nobody answers at that address.
    case offline, unreachable
    case signIn, forbidden
    /// Something answers, but it is not a deck.
    case stranger
    case closed, failed, tooLarge
    /// The code of a QR was used already, or its minutes went by.
    case expired
}

/// Where the cards come from: a server, or the sample deck of the tutorial.
protocol DeckService: AnyObject {
    func deck() async throws -> Deck
    /// The one that comes after another, as soon as there is one. Nil when there was none for a while.
    func deck(after tag: String) async throws -> Deck?
    func detail(_ id: String) async throws -> Detail
    /// Brings a file of a card to the phone, and says where it is.
    func file(_ file: Attachment, of card: String) async throws -> URL
    func file(of post: Post) async throws -> URL
    func see(_ posts: [String]) async throws
    func now() async throws -> Now
    /// The last message of an agent.
    func said(_ agent: String) async throws -> Detail
    func recap(_ year: String) async throws -> Recap
    func act(_ id: String, _ action: Action) async throws
    func hear(_ sound: Data, card: String?) async throws -> Heard
    /// The words so far of a phrase that is still being said.
    func words(_ sound: Data, card: String?) async throws -> String
    func dictated(_ sound: Data) async throws -> Dictated
    func repos() async throws -> Repos
    func programs() async throws -> Programs
    /// What a name for a project, or the path of a folder, would give. Nothing is made yet.
    func project(_ name: String) async throws -> Found
    /// Brings the repo of an address. It comes back at once, and `cloned` says how far it is.
    func clone(_ address: String) async throws -> Clone
    func cloned(_ id: String) async throws -> Clone
    /// Also puts away one that failed.
    func cancelClone(_ id: String) async throws
    /// Sends a file, to name it later with the words it goes with.
    func upload(_ file: URL) async throws -> Sent
    func launch(_ repo: String, task: String, brain: Brain?, files: [Sent]) async throws -> Launch
    func undoLaunch(_ id: String) async throws -> Launch
    func retryLaunch(_ id: String) async throws -> Launch
}

nonisolated private struct Words: Decodable, Sendable { var text: String }
nonisolated private struct Token: Decodable, Sendable { var token: String }

final class Server: DeckService {
    let origin: URL
    private let session: URLSession
    /// Read for every request: connecting again changes it.
    private let token: () -> String?

    init(_ origin: URL, session: URLSession? = nil, token: (() -> String?)? = nil) {
        self.origin = origin
        self.token = token ?? { Keys.read(origin) }
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 12
        config.urlCache = nil
        config.httpCookieStorage = nil
        self.session = session ?? URLSession(configuration: config)
    }

    /// What people type or scan, as the exact origin the server compares with. Nil when it cannot be one.
    static func address(_ text: String) -> URL? {
        var text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if !text.contains("://") { text = "https://" + text }
        guard let found = URLComponents(string: text), let scheme = found.scheme?.lowercased(), let host = found.host?.lowercased(),
              ["https", "http"].contains(scheme), host.contains(".") || host == "localhost" else { return nil }
        var origin = URLComponents()
        origin.scheme = scheme
        origin.host = host
        if let port = found.port, port != (scheme == "https" ? 443 : 80) { origin.port = port }
        return origin.url
    }

    /// The code of a scanned or pasted address, which goes after the #.
    static func code(_ text: String) -> String? {
        guard let part = URLComponents(string: text.trimmingCharacters(in: .whitespacesAndNewlines))?.fragment, part.hasPrefix("pair=") else { return nil }
        return String(part.dropFirst(5))
    }

    func deck() async throws -> Deck { try await get("api/deck?feed") }
    func deck(after tag: String) async throws -> Deck? {
        // The server answers in 25 seconds, with news or without.
        let data = try await send(request("api/deck?feed&after=\(tag)", timeout: 35))
        return data.isEmpty ? nil : try await decode(data)
    }
    /// Where Apple finds this phone, for the notices of the server. Nil for none, and `why` when Apple gives none.
    func notices(at address: String?, name: String, why: String? = nil) async throws { _ = try await post("api/push", ["token": address, "name": name, "why": why]) }
    func see(_ posts: [String]) async throws { _ = try await post("api/seen", ["posts": posts]) }
    func detail(_ id: String) async throws -> Detail { try await get("api/cards/\(id)/detail") }

    /// Only until the app starts again.
    static let files = URL.temporaryDirectory.appending(path: "files")
    func file(_ file: Attachment, of card: String) async throws -> URL { try await bring(file, "cards/\(card)") }
    func file(of post: Post) async throws -> URL {
        guard let file = post.file else { throw Trouble.closed }
        // Another version has another place.
        return try await bring(file, post.card.map { "cards/\($0)" } ?? "posts/\(post.id)", post.v ?? "")
    }
    private func bring(_ file: Attachment, _ owner: String, _ version: String = "") async throws -> URL {
        let folder = Self.files.appending(path: "\(owner)-\(file.id)-\(version)".filter { $0.isLetter || $0.isNumber || $0 == "-" })
        // The last part alone: a name is not a path.
        let place = folder.appending(path: (file.name as NSString).lastPathComponent)
        if FileManager.default.fileExists(atPath: place.path) { return place }
        let new: URL, response: URLResponse
        do { (new, response) = try await session.download(for: request("api/\(owner)/files/\(file.id)?raw", timeout: 30)) } catch { throw Self.trouble(error) }
        if let trouble = Self.trouble(status: (response as? HTTPURLResponse)?.statusCode ?? 0) { throw trouble }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try? FileManager.default.removeItem(at: place)
        try FileManager.default.moveItem(at: new, to: place)
        return place
    }

    func now() async throws -> Now { try await get("api/now") }
    func said(_ agent: String) async throws -> Detail { try await get("api/now/\(agent)") }

    func recap(_ year: String) async throws -> Recap {
        let zone = TimeZone.current.identifier.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
        return try await get("api/recap?period=\(year)&zone=\(zone)")
    }

    func act(_ id: String, _ action: Action) async throws {
        struct Body: Encodable { var option: Int?; var text: String?; var files: [Sent]?; var replies: [Choice]? }
        let (name, body): (String, Body) = switch action {
        case .answer(let option): ("answer", Body(option: option))
        case .reply(let text, let files): ("answer", Body(text: text, files: files.isEmpty ? nil : files))
        case .steps(let choices): ("answer", Body(replies: choices))
        case .ask(let text, let option, let files): ("ask", Body(option: option, text: text, files: files.isEmpty ? nil : files))
        case .undo: ("undo", Body())
        case .later: ("later", Body())
        case .back: ("back", Body())
        }
        // Asking waits for the agent to take the question.
        _ = try await post("api/cards/\(id)/\(name)", body, timeout: 45)
    }

    func hear(_ sound: Data, card: String?) async throws -> Heard { try await listen(sound, card, "") }
    func words(_ sound: Data, card: String?) async throws -> String {
        let words: Words = try await listen(sound, card, "?partial")
        return words.text
    }
    func dictated(_ sound: Data) async throws -> Dictated { try await listen(sound, nil, "?task") }
    private func listen<T: Decodable & Sendable>(_ sound: Data, _ card: String?, _ query: String) async throws -> T {
        try await decode(send(request("api/hear\(card.map { "/\($0)" } ?? "")\(query)", sound, "audio/l16", timeout: 35)))
    }

    // New agents

    func repos() async throws -> Repos { try await decode(send(request("api/repos", timeout: 45))) }
    func programs() async throws -> Programs { try await decode(send(request("api/programs", timeout: 45))) }
    func project(_ name: String) async throws -> Found { try await decode(post("api/projects", ["name": name], timeout: 45)) }
    func clone(_ address: String) async throws -> Clone { try await decode(post("api/clones", ["url": address], timeout: 45)) }
    func cloned(_ id: String) async throws -> Clone { try await get("api/clones/\(id)") }
    func cancelClone(_ id: String) async throws { _ = try await post("api/clones/\(id)/cancel", [String: String]()) }
    func upload(_ file: URL) async throws -> Sent {
        let name = file.lastPathComponent.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
        return try await decode(send(request("api/files?name=\(name)", Data(contentsOf: file, options: .mappedIfSafe), "application/octet-stream", timeout: 60)))
    }
    func launch(_ repo: String, task: String, brain: Brain?, files: [Sent]) async throws -> Launch {
        struct Body: Encodable { var repo: String, task: String, program: String?, model: String?, effort: String?, files: [Sent]? }
        return try await decode(post("api/launches", Body(repo: repo, task: task, program: brain?.program, model: brain?.model, effort: brain?.effort, files: files.isEmpty ? nil : files), timeout: 45))
    }
    func undoLaunch(_ id: String) async throws -> Launch { try await decode(post("api/launches/\(id)/undo", [String: String]())) }
    func retryLaunch(_ id: String) async throws -> Launch { try await decode(post("api/launches/\(id)/retry", [String: String]())) }

    // Signing in

    func accounts() async throws -> [String] { try await get("auth") }
    /// Both end with a token of this phone.
    func signIn(code: String, verifier: String, name: String) async throws { try await enter("auth/app", ["code": code, "verifier": verifier, "name": name]) }
    func pair(code: String, name: String) async throws { try await enter("api/pair", ["code": code, "name": name]) }
    private func enter(_ path: String, _ body: [String: String]) async throws {
        let new: Token = try await decode(post(path, body))
        try Keys.save(new.token, for: origin)
    }
    /// Out of this phone even when the server cannot be told.
    func signOut() async {
        _ = try? await post("api/signout", [String: String]())
        Keys.forget(origin)
        try? FileManager.default.removeItem(at: Self.files)
    }

    // Requests

    private func request(_ path: String, _ body: Data? = nil, _ type: String = "application/json", timeout: TimeInterval = 12) -> URLRequest {
        var request = URLRequest(url: URL(string: "\(origin.absoluteString)/\(path)")!, timeoutInterval: timeout)
        if let token = token() { request.setValue("Device \(token)", forHTTPHeaderField: "Authorization") }
        guard let body else { return request }
        request.httpMethod = "POST"
        request.httpBody = body
        request.setValue(type, forHTTPHeaderField: "Content-Type")
        // The server only takes changes that say they come from its own address.
        request.setValue(origin.absoluteString, forHTTPHeaderField: "Origin")
        return request
    }
    private func get<T: Decodable & Sendable>(_ path: String) async throws -> T { try await decode(send(request(path))) }
    private func post(_ path: String, _ body: some Encodable, timeout: TimeInterval = 12) async throws -> Data {
        try await send(request(path, JSONEncoder().encode(body), timeout: timeout))
    }

    private func send(_ request: URLRequest) async throws -> Data {
        let data: Data, response: URLResponse
        do { (data, response) = try await session.data(for: request) } catch { throw Self.trouble(error) }
        if let trouble = Self.trouble(status: (response as? HTTPURLResponse)?.statusCode ?? 0) { throw trouble }
        return data
    }

    @concurrent nonisolated private func decode<T: Decodable & Sendable>(_ data: Data) async throws -> T {
        do { return try JSONDecoder().decode(T.self, from: data) } catch { throw Trouble.stranger }
    }

    nonisolated static func trouble(_ error: Error) -> Error {
        guard let error = error as? URLError else { return error }
        return switch error.code {
        case .cancelled: CancellationError()
        case .notConnectedToInternet, .dataNotAllowed, .internationalRoamingOff: Trouble.offline
        default: Trouble.unreachable
        }
    }
    nonisolated static func trouble(status: Int) -> Trouble? {
        switch status {
        case 200..<300, 304: nil
        case 401: .signIn
        case 403: .forbidden
        case 404, 409: .closed
        case 410: .expired
        case 413: .tooLarge
        case 421: .stranger
        // The proxy is up and the deck behind it is not.
        case 502, 503, 504: .unreachable
        default: .failed
        }
    }
}
