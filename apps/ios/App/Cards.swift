import Foundation

// What the server sends. The names are the ones of its JSON.

nonisolated struct Option: Codable, Equatable, Sendable { var label: String; var risky = false }
nonisolated struct Exchange: Codable, Equatable, Sendable { var q: String; var a: String? }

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
}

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
