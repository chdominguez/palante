import Foundation
@testable import Deck

/// A server that can wait: the next deck comes when the test gives it.
final class Waiting: DeckService {
    var now = Deck(cards: [SampleDeck.colour, SampleDeck.merge], tag: "1")
    var asked = 0, waited: [String] = []
    private var news: CheckedContinuation<Deck?, Error>?
    private let sample = SampleDeck()
    func give(_ deck: Deck?) { if let deck { now = deck }; news?.resume(returning: deck); news = nil }
    func fail() { news?.resume(throwing: Trouble.unreachable); news = nil }
    func deck() async throws -> Deck { asked += 1; return now }
    func deck(after tag: String) async throws -> Deck? { waited.append(tag); return try await withCheckedThrowingContinuation { news = $0 } }
    func detail(_ id: String) async throws -> Detail { Detail(text: "") }
    func file(_ file: Attachment, of card: String) async throws -> URL { throw Trouble.closed }
    func file(of post: Post) async throws -> URL { throw Trouble.closed }
    func see(_ posts: [String]) async throws {}
    func now() async throws -> Now { Now() }
    func said(_ agent: String) async throws -> Detail { Detail(text: "") }
    func recap(_ year: String) async throws -> Recap { try await sample.recap(year) }
    func act(_ id: String, _ action: Action) async throws { now.cards.removeAll { $0.id == id }; now.tag = "act" }
    func hear(_ sound: Data, card: String?) async throws -> Heard { Heard(do: .nothing) }
    func words(_ sound: Data, card: String?) async throws -> String { "" }
    func dictated(_ sound: Data) async throws -> Dictated { Dictated(text: "") }
    func repos() async throws -> Repos { try await sample.repos() }
    func programs() async throws -> Programs { try await sample.programs() }
    func project(_ name: String) async throws -> Found { try await sample.project(name) }
    func clone(_ address: String) async throws -> Clone { throw Trouble.failed }
    func cloned(_ id: String) async throws -> Clone { throw Trouble.failed }
    func cancelClone(_ id: String) async throws {}
    func upload(_ file: URL) async throws -> Sent { throw Trouble.failed }
    func launch(_ repo: String, task: String, brain: Brain?, files: [Sent]) async throws -> Launch { throw Trouble.failed }
    func undoLaunch(_ id: String) async throws -> Launch { throw Trouble.failed }
    func retryLaunch(_ id: String) async throws -> Launch { throw Trouble.failed }
}
