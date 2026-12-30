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

    /// `code`, **bold** and links to the web. Any other link is only its words.
    @MainActor static func inline(_ text: String) -> AttributedString {
        guard var styled = try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)) else { return AttributedString(text) }
        for run in styled.runs {
            if let link = run.link, link.scheme != "https" { styled[run.range].link = nil }
            if run.inlinePresentationIntent?.contains(.code) == true {
                styled[run.range].swiftUI.font = .code(.subheadline)
                styled[run.range].swiftUI.backgroundColor = .raised
            }
        }
        return styled
    }
}

struct Prose: View {
    let blocks: [Block]
    init(_ markdown: String) { blocks = Block.parse(markdown) }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
                switch block {
                case .title(let text): Text(Block.inline(text)).font(.headline).foregroundStyle(.text).accessibilityAddTraits(.isHeader)
                case .text(let text): Text(Block.inline(text))
                case .item(let text, let mark):
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(mark).foregroundStyle(.muted).monospacedDigit()
                        Text(Block.inline(text))
                    }
                case .code(let text):
                    Text(text).font(.code(.footnote)).padding(12).frame(maxWidth: .infinity, alignment: .leading).background(.card, in: .rect(cornerRadius: 12))
                case .row(let cells):
                    HStack(alignment: .top, spacing: 8) {
                        ForEach(Array(cells.enumerated()), id: \.offset) { _, cell in
                            Text(Block.inline(cell)).font(.subheadline).frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                    Divider()
                }
            }
        }
        .font(.callout)
        .foregroundStyle(.body)
        .tint(.goText)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
