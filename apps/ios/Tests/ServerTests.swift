import Foundation
import Testing
@testable import Deck

/// Answers requests without a network.
nonisolated final class Stub: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var reply: (URLRequest, Data) throws -> (Int, String) = { _, _ in (200, "{}") }
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        var body = Data()
        if let stream = request.httpBodyStream {
            stream.open()
            var part = [UInt8](repeating: 0, count: 4096)
            while case let n = stream.read(&part, maxLength: part.count), n > 0 { body.append(contentsOf: part[..<n]) }
        }
        do {
            let (status, text) = try Stub.reply(request, body)
            client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: Data(text.utf8))
            client?.urlProtocolDidFinishLoading(self)
        } catch { client?.urlProtocol(self, didFailWithError: error) }
    }
}

@Suite(.serialized) struct ServerTests {
    let server: Server = {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [Stub.self]
        return Server(URL(string: "https://deck.example.com:8490")!, session: URLSession(configuration: config)) { "tok" }
    }()

    @Test func addressesBecomeOrigins() {
        #expect(Server.address("Deck.Example.com:8490/")?.absoluteString == "https://deck.example.com:8490")
        #expect(Server.address(" https://deck.example.com:443/x?y ")?.absoluteString == "https://deck.example.com")
        #expect(Server.address("http://localhost:4190")?.absoluteString == "http://localhost:4190")
        for wrong in ["", "deck", "ftp://a.example", "https://", "hello there"] { #expect(Server.address(wrong) == nil, "\(wrong)") }
    }

    @Test func anAddressCanCarryACode() {
        let scanned = " https://deck.example.com:8490/#pair=aB-_9 \n"
        #expect(Server.address(scanned)?.absoluteString == "https://deck.example.com:8490")
        #expect(Server.code(scanned) == "aB-_9")
        #expect(Server.code("https://deck.example.com:8490/") == nil)
        #expect(Server.code("https://deck.example.com/#other") == nil)
    }

    @Test func aCodeBecomesATokenInTheKeychain() async throws {
        defer { Keys.forget(server.origin) }
        Stub.reply = { request, body in
            #expect(request.url!.path() == "/api/pair")
            let sent = try JSONDecoder().decode([String: String].self, from: body)
            #expect(sent == ["code": "c1", "name": "iPhone"])
            return (200, #"{"token":"t1"}"#)
        }
        try await server.pair(code: "c1", name: "iPhone")
        #expect(Keys.read(server.origin) == "t1")
        #expect(Keys.read(URL(string: "https://other.example.com")!) == nil)
        Stub.reply = { _, _ in throw URLError(.cannotFindHost) }
        await server.signOut()
        #expect(Keys.read(server.origin) == nil, "gone from the phone even if the server cannot be told")
    }

    @Test func everyRequestCarriesTheToken() async throws {
        Stub.reply = { request, _ in
            #expect(request.value(forHTTPHeaderField: "Authorization") == "Device tok")
            return (200, "{}")
        }
        try await server.act("a", .undo)
    }

    @Test func readsWhatTheServerSends() async throws {
        Stub.reply = { request, _ in
            #expect(request.url?.absoluteString == "https://deck.example.com:8490/api/deck?feed")
            return (200, #"{"asked":1,"error":"","cards":[{"id":"a","title":"parser","repo":"sample","branch":"x","since":1798653733164,"picker":false,"question":"Merge?","why":"","options":[{"label":"Merge","risky":true}],"recommended":0,"blocks":"","pr":42,"state":"open","busy":false,"laterUntil":0,"thread":[{"q":"why?","a":"because"}],"answer":"","releaseAt":0,"error":"changed","updatedAt":1,"canAsk":true}],"later":[],"done":[{"id":"b","answer":"Red","title":"t"}],"undoSeconds":5,"voice":true,"signOut":false}"#)
        }
        let deck = try await server.deck()
        #expect(deck.cards[0].options == [Option(label: "Merge", risky: true)])
        #expect(deck.cards[0].thread == [Exchange(q: "why?", a: "because")])
        #expect(deck.voice && deck.asked == 1 && deck.done.count == 1)
        #expect(deck.canCreate == nil && deck.waiting == 1, "a server from before new agents still works")
    }

    @Test func theFeedComesWithItsPostsAndTheirFiles() async throws {
        Stub.reply = { _, _ in
            (200, #"{"asked":0,"error":"","cards":[{"id":"a","title":"letter","repo":"sample","branch":"","since":1,"picker":false,"question":"Send it?","why":"","options":[],"recommended":-1,"blocks":"","thread":[],"error":"","canAsk":true}],"later":[],"done":[],"undoSeconds":5,"voice":false,"signOut":false,"feed":{"items":[{"post":"p1"},{"card":"a","about":["p1"]}],"seen":["p0"]},"posts":[{"id":"p1","by":"c1","agent":"letter","repo":"sample","at":5,"batch":"b","title":"The hill","text":"","figure":"","worth":2,"again":false,"seen":false,"file":{"id":"f1","name":"hill.png","kind":"image","at":"hill.png"},"shot":{"file":"f1","label":"The hill"},"v":"9"}]}"#)
        }
        let deck = try await server.deck().fed, post = try #require(deck.posts?.first)
        #expect(deck.feed?.items.map(\.screen) == [.post("p1"), .card("a")] && deck.feed?.items[1].about == ["p1"])
        Stub.reply = { request, _ in
            #expect(request.url?.path() == "/api/posts/p1/files/f1")
            return (200, "hill")
        }
        #expect(try String(contentsOf: await server.file(of: post), encoding: .utf8) == "hill")
        Stub.reply = { request, body in
            #expect(request.url?.path() == "/api/seen" && String(decoding: body, as: UTF8.self) == #"{"posts":["p1"]}"#)
            return (200, "{}")
        }
        try await server.see(["p1"])
    }

    @Test func aRecapIsOfAYearAndTheZoneOfThePhone() async throws {
        Stub.reply = { request, _ in
            let query = URLComponents(url: request.url!, resolvingAgainstBaseURL: false)?.queryItems ?? []
            #expect(request.url?.path() == "/api/recap" && query == [.init(name: "period", value: "2026"), .init(name: "zone", value: TimeZone.current.identifier)])
            return (200, #"{"period":"2026","zone":"Europe/Madrid","decisions":2,"accepted":1,"denied":1,"chosen":0,"replied":0,"asked":3,"later":1,"recommended":{"offered":2,"taken":1},"recovered":0,"flock":["accept","deny"],"month":{"at":"2026-12","decisions":2,"from":0},"day":{"at":"2026-12-31","decisions":2},"hour":9,"no":{"at":1798653733164,"repo":"sample","question":"Merge?","answer":"Wait"}}"#)
        }
        let recap = try await server.recap("2026")
        #expect(recap.asked == 3 && recap.flock == [.accept, .deny] && recap.no?.answer == "Wait" && recap.isBest(1))
        Stub.reply = { _, _ in (200, #"{"period":"2025","zone":"UTC","decisions":0,"accepted":0,"denied":0,"chosen":0,"replied":0,"asked":0,"later":0,"recommended":{"offered":0,"taken":0},"recovered":0}"#) }
        #expect(try await server.recap("2025").flock == nil)
    }

    @Test func newAgentsGoWithTheirRepo() async throws {
        nonisolated(unsafe) var seen: [String] = []
        Stub.reply = { request, body in
            seen.append(request.url!.path())
            if request.url!.path() == "/api/repos" { return (200, #"{"repos":[{"id":"orca:1","name":"web"}],"recent":["orca:1"],"hidden":[{"id":"orca:2","name":"old"}],"folders":[{"id":"folder:/a/b","name":"b"}]}"#) }
            if request.url!.path() == "/api/programs" { return (200, #"{"programs":[{"id":"orca:claude","name":"Claude","models":[{"id":"opus","name":"Opus","efforts":["low"]},{"id":"o","name":"O","efforts":[],"old":true}]}],"chosen":[{"program":"orca:claude","model":"opus"}]}"#) }
            if request.url!.path() == "/api/projects" {
                #expect((try? JSONDecoder().decode([String: String].self, from: body)) == ["name": "Shop"])
                return (200, #"{"state":"new","id":"new:shop","name":"shop"}"#)
            }
            if request.url!.query() == "task" { return (200, #"{"text":"In web, fix it","repo":"orca:1"}"#) }
            #expect(request.url!.path() != "/api/launches" || (try? JSONDecoder().decode([String: String].self, from: body)) == ["repo": "orca:1", "task": "Fix it", "program": "orca:claude", "model": "opus"])
            return (200, #"{"id":"l","where":"web","task":"Fix it","state":"failed","releaseAt":1798653733164,"branch":"","error":"No","repo":"orca:1","unsure":true,"canRetry":false,"program":"orca:claude","model":"opus"}"#)
        }
        let repos = try await server.repos()
        #expect(repos.recent == ["orca:1"] && repos.all.map(\.id) == ["orca:1", "orca:2"])
        #expect(try await server.dictated(Data(count: 4)) == Dictated(text: "In web, fix it", repo: "orca:1"))
        #expect(repos.folders == [Repo(id: "folder:/a/b", name: "b")])
        let programs = try await server.programs(), brain = Brain(program: "orca:claude", model: "opus")
        #expect(programs.chosen == [brain] && programs.programs[0].models.map(\.old) == [nil, true])
        #expect(try await server.project("Shop") == Found(state: .new, id: "new:shop", name: "shop"))
        let launch = try await server.launch("orca:1", task: "Fix it", brain: brain, files: [])
        #expect(launch.state == .failed && launch.unsure && launch.name == "web" && launch.brain == brain)
        _ = try await server.undoLaunch("l")
        _ = try await server.retryLaunch("l")
        #expect(seen == ["/api/repos", "/api/hear", "/api/programs", "/api/projects", "/api/launches", "/api/launches/l/undo", "/api/launches/l/retry"])
    }

    @Test func aRepoIsBroughtFromItsAddress() async throws {
        nonisolated(unsafe) var seen: [String] = []
        Stub.reply = { request, body in
            seen.append("\(request.httpMethod!) \(request.url!.path())")
            if request.url!.path() == "/api/repos" { return (200, #"{"repos":[],"recent":[],"clones":[{"id":"c","url":"https://git.example.com/a/shop","host":"git.example.com","name":"shop","state":"failed","percent":3,"error":"offline"}]}"#) }
            if request.url!.path().hasSuffix("/cancel") { return (200, "{}") }
            #expect(request.httpMethod == "GET" || (try? JSONDecoder().decode([String: String].self, from: body)) == ["url": "a/shop"])
            return (200, #"{"id":"c","url":"https://github.com/a/shop","host":"github.com","name":"shop","state":"running","percent":42}"#)
        }
        #expect(try await server.repos().clones?.first.map(Say.notCloned)?.contains("git.example.com") == true)
        #expect(try await server.clone("a/shop").percent == 42)
        #expect(try await server.cloned("c").state == .running)
        try await server.cancelClone("c")
        #expect(seen == ["GET /api/repos", "POST /api/clones", "GET /api/clones/c", "POST /api/clones/c/cancel"])
    }

    @Test func answersCarryTheOriginTheServerAsksFor() async throws {
        nonisolated(unsafe) var seen: [(String, String?, String)] = []
        Stub.reply = { request, body in seen.append((request.url!.path(), request.value(forHTTPHeaderField: "Origin"), String(decoding: body, as: UTF8.self))); return (200, "{}") }
        try await server.act("a", .answer(option: 2))
        try await server.act("a", .reply("green"))
        try await server.act("a", .ask("why?", option: nil))
        try await server.act("a", .undo)
        try await server.act("a", .steps([Choice(options: [1])]))
        #expect(seen.last?.0 == "/api/cards/a/answer")
        #expect(try JSONDecoder().decode([String: [Choice]].self, from: Data(seen.removeLast().2.utf8)) == ["replies": [Choice(options: [1])]])
        #expect(seen.map(\.0) == ["/api/cards/a/answer", "/api/cards/a/answer", "/api/cards/a/ask", "/api/cards/a/undo"])
        #expect(seen.allSatisfy { $0.1 == "https://deck.example.com:8490" })
        #expect(seen.map(\.2) == [#"{"option":2}"#, #"{"text":"green"}"#, #"{"text":"why?"}"#, "{}"])
    }

    @Test func aFileGoesUpOnceAndThenByItsId() async throws {
        nonisolated(unsafe) var seen: [String] = []
        Stub.reply = { request, body in
            seen.append("\(request.url!.path())?\(request.url!.query(percentEncoded: true) ?? "") \(request.value(forHTTPHeaderField: "Content-Type")!) \(String(decoding: body, as: UTF8.self))")
            return (200, #"{"id":"f","name":"a-b.txt"}"#)
        }
        let place = URL.temporaryDirectory.appending(path: "a &b.txt")
        try Data("hello".utf8).write(to: place)
        let sent = try await server.upload(place)
        #expect(seen == ["/api/files?name=a%20%26b%2Etxt application/octet-stream hello"])
        #expect(sent == Sent(id: "f", name: "a-b.txt"))
        try await server.act("a", .reply("green", files: [sent]))
        #expect(seen.last?.contains(#""files":[{"#) == true)
        Stub.reply = { _, _ in (413, "{}") }
        await #expect(throws: Trouble.tooLarge) { try await server.upload(place) }
    }

    @Test func thePhoneSaysWhereAppleFindsItOrWhyNot() async throws {
        nonisolated(unsafe) var sent: [[String: String?]] = []
        Stub.reply = { request, body in
            #expect(request.url!.path() == "/api/push")
            sent.append(try JSONDecoder().decode([String: String?].self, from: body))
            return (200, "{}")
        }
        try await server.notices(at: "ab", name: "iPhone")
        try await server.notices(at: nil, name: "iPhone", why: "no permission")
        #expect(sent == [["token": "ab", "name": "iPhone", "why": nil], ["token": nil, "name": "iPhone", "why": "no permission"]])
    }

    @Test func soundGoesWithItsCard() async throws {
        Stub.reply = { request, body in
            #expect(request.value(forHTTPHeaderField: "Content-Type") == "audio/l16")
            #expect(body.count == 4)
            return request.url!.query() == "partial" ? (200, #"{"text":"the sec"}"#) : (200, #"{"text":"the second one","do":"answer","option":1}"#)
        }
        #expect(try await server.words(Data(count: 4), card: "a") == "the sec")
        #expect(try await server.hear(Data(count: 4), card: "a") == Heard(do: .answer, option: 1, text: "the second one"))
    }

    @Test(arguments: [(401, Trouble.signIn), (403, .forbidden), (409, .closed), (410, .expired), (421, .stranger), (502, .unreachable), (500, .failed)])
    func eachRefusalHasItsName(status: Int, trouble: Trouble) async {
        Stub.reply = { _, _ in (status, "{}") }
        await #expect(throws: trouble) { try await server.deck() }
    }
    @Test func noNetworkIsNotADeadServer() async {
        Stub.reply = { _, _ in throw URLError(.notConnectedToInternet) }
        await #expect(throws: Trouble.offline) { try await server.deck() }
        Stub.reply = { _, _ in throw URLError(.cannotFindHost) }
        await #expect(throws: Trouble.unreachable) { try await server.deck() }
        Stub.reply = { _, _ in (200, "<html>") }
        await #expect(throws: Trouble.stranger) { try await server.deck() }
    }
}
