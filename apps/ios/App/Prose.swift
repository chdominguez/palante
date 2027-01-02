import SwiftUI

/// The part of Markdown that agents use in chat.
nonisolated enum Block: Equatable {
    case title(String), text(String), item(String, mark: String), code(String), row([String])

    static func parse(_ markdown: String) -> [Block] {
        var blocks: [Block] = []
        var code: [String]?
        for line in markdown.components(separatedBy: "\n") {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed.hasPrefix("```") {
                if let done = code { blocks.append(.code(done.joined(separator: "\n"))); code = nil } else { code = [] }
                continue
            }
            if code != nil { code?.append(line); continue }
            // Chat apps embed widgets as ::name{…} lines, which mean nothing here.
            if trimmed.isEmpty || trimmed.wholeMatch(of: /::[\w-]+\{.*\}/) != nil { continue }
            if trimmed.hasPrefix("|") {
                if trimmed.wholeMatch(of: /[\s|:\-]+/) != nil { continue }
                blocks.append(.row(trimmed.trimmingCharacters(in: ["|"]).components(separatedBy: "|").map { $0.trimmingCharacters(in: .whitespaces) }))
            } else if let item = trimmed.firstMatch(of: /^([-*•]|\d+[.)])\s+(.*)$/) {
                blocks.append(.item(String(item.2), mark: item.1.first!.isNumber ? "\(item.1.dropLast())." : "•"))
            } else if let title = trimmed.firstMatch(of: /^#{1,6}\s+(.*)$/) {
                blocks.append(.title(String(title.1)))
            } else {
                blocks.append(.text(trimmed.replacing(/^>\s?/, with: "")))
            }
        }
        if let code { blocks.append(.code(code.joined(separator: "\n"))) }
        return blocks
    }

    /// A file in pieces of less than a screen, to make only the ones that are in sight.
    @concurrent static func read(_ url: URL, markdown: Bool) async throws -> [Block] {
        let text = try String(decoding: Data(contentsOf: url), as: UTF8.self)
        guard markdown else { return pieces(text).map(Block.text) }
        return parse(text).flatMap { block -> [Block] in if case .code(let code) = block { pieces(code).map(Block.code) } else { [block] } }
    }
    static func pieces(_ text: String) -> [String] {
        var pieces: [String] = [], lines: [Substring] = [], size = 0
        func cut() { if !lines.isEmpty { pieces.append(lines.joined(separator: "\n")); lines = []; size = 0 } }
        for line in text.split(separator: "\n", omittingEmptySubsequences: false) {
            var rest = line
            // A file that is all one line.
            while rest.utf8.count > 2000 { cut(); pieces.append(String(rest.prefix(1000))); rest = rest.dropFirst(1000) }
            lines.append(rest)
            size += rest.utf8.count
            if lines.count == 30 || size > 2000 { cut() }
        }
        cut()
        return pieces
    }

    /// `code`, **bold** and links to the web, and the files of the card where they are named. Any other link is only its words.
    @MainActor static func inline(_ text: String, _ files: [Attachment] = []) -> AttributedString {
        guard var styled = try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)) else { return AttributedString(text) }
        for run in styled.runs {
            let words = String(styled[run.range].characters)
            if let link = run.link ?? run.imageURL, link.scheme != "https" {
                styled[run.range].link = files.first { $0.at == link.absoluteString.removingPercentEncoding }?.link
                styled[run.range].imageURL = nil
            } else if let file = files.first(where: { $0.at == words || words.hasPrefix("\($0.at):") }) { styled[run.range].link = file.link }
            if run.inlinePresentationIntent?.contains(.code) == true {
                styled[run.range].swiftUI.font = .code(.subheadline)
                styled[run.range].swiftUI.backgroundColor = .raised
            }
        }
        return styled
    }
}

/// One block, as it is read.
struct BlockView: View {
    let block: Block
    var files: [Attachment] = []
    var body: some View {
        switch block {
        case .title(let text): Text(Block.inline(text, files)).font(.headline).foregroundStyle(.text).accessibilityAddTraits(.isHeader)
        case .text(let text): Text(Block.inline(text, files))
        case .item(let text, let mark):
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(mark).foregroundStyle(.muted).monospacedDigit()
                Text(Block.inline(text, files))
            }
        case .code(let text):
            Text(text).font(.code(.footnote)).padding(12).frame(maxWidth: .infinity, alignment: .leading).background(.card, in: .rect(cornerRadius: 12))
        case .row(let cells):
            VStack(alignment: .leading, spacing: 10) {
                HStack(alignment: .top, spacing: 8) {
                    ForEach(Array(cells.enumerated()), id: \.offset) { _, cell in
                        Text(Block.inline(cell, files)).font(.subheadline).frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                Divider()
            }
        }
    }
}

struct Prose: View {
    let markdown: String
    let files: [Attachment]
    init(_ markdown: String, files: [Attachment] = []) { (self.markdown, self.files) = (markdown, files) }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(Block.parse(markdown).enumerated()), id: \.offset) { _, block in BlockView(block: block, files: files) }
        }
        .font(.callout)
        .foregroundStyle(.body)
        .tint(.goText)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
