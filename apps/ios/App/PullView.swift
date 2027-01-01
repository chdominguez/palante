import SwiftUI

/// A pull request: its checks and its diff. The card shows the start of it, the detail all.
struct PullView: View {
    let pull: Pull
    var all = false

    var body: some View {
        // The headers of the files stay on top while their lines go by.
        LazyVStack(alignment: .leading, spacing: 0, pinnedViews: all ? .sectionHeaders : []) {
            VStack(alignment: .leading, spacing: 7) {
                if all, let url = URL(string: pull.url), url.scheme == "https" {
                    Link(destination: url) { HStack { title; Spacer(minLength: 0); Image(systemName: "arrow.up.right.square").foregroundStyle(.muted) }.frame(minHeight: 44) }
                } else { title }
                HStack(spacing: 12) {
                    Text("\(pull.files) files").foregroundStyle(.body)
                    Changes(add: pull.add, del: pull.del)
                }
                ForEach(Array((all ? pull.checks[...] : pull.checks.prefix(3)).enumerated()), id: \.offset) { _, check in
                    Label { Text(check.name).lineLimit(all ? nil : 1).foregroundStyle(check.state == .ok ? .body : check.tint) } icon: {
                        Image(systemName: check.icon).foregroundStyle(check.tint).frame(width: 18)
                    }
                    .accessibilityValue(check.spoken)
                }
            }
            .font(.code(.footnote))
            .padding(.horizontal, 20)
            .padding(.bottom, 12)
            ForEach(Array((all ? pull.diff[...] : pull.diff.prefix(2)).enumerated()), id: \.offset) { _, file in
                Section {
                    ForEach(Array((all ? file.lines[...] : file.lines.prefix(24)).enumerated()), id: \.offset) { _, line in LineView(line: line) }
                    Color.clear.frame(height: 12)
                } header: { header(file) }
            }
        }
    }

    private var title: some View {
        HStack(spacing: 8) {
            Image(systemName: "arrow.triangle.pull").foregroundStyle(.goText)
            Text("#\(String(pull.number))").fontWeight(.semibold).foregroundStyle(.text)
            Text(pull.title).foregroundStyle(.muted).lineLimit(all ? 2 : 1).multilineTextAlignment(.leading)
        }
        .font(.code(.subheadline))
    }

    private func header(_ file: FileDiff) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "doc.text").foregroundStyle(.muted)
            Text(file.path).fontWeight(.semibold).foregroundStyle(.text).lineLimit(1).truncationMode(.head)
            Spacer(minLength: 4)
            Changes(add: file.add, del: file.del)
        }
        .font(.code(.footnote))
        .padding(.horizontal, 20)
        .padding(.vertical, 9)
        .background(.raised)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

/// The same in a line, for a question with something over it.
struct PullLine: View {
    let pull: Pull
    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 14) { parts }
            VStack(alignment: .leading, spacing: 6) { parts }
        }
        .font(.code(.footnote)).lineLimit(1)
    }
    @ViewBuilder private var parts: some View {
        HStack(spacing: 8) {
            Text("#\(String(pull.number))").fontWeight(.semibold).foregroundStyle(.text)
            Changes(add: pull.add, del: pull.del)
        }
        // Those that failed come first.
        ForEach(Array(pull.checks.prefix(2).enumerated()), id: \.offset) { _, check in
            HStack(spacing: 5) {
                Image(systemName: check.icon).foregroundStyle(check.tint).accessibilityHidden(true)
                Text(check.name).foregroundStyle(check.state == .ok ? .body : check.tint)
            }
            .accessibilityElement(children: .combine).accessibilityValue(check.spoken)
        }
    }
}

private struct Changes: View {
    let add: Int, del: Int
    var body: some View {
        HStack(spacing: 8) {
            Text("+\(add)").foregroundStyle(.goText)
            Text("-\(del)").foregroundStyle(.bad)
        }
        .fontWeight(.semibold)
        .monospacedDigit()
        .fixedSize()
    }
}

private struct LineView: View {
    let line: Line
    @ScaledMetric(relativeTo: .caption) private var gutter = 38
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 9) {
            Text(line.n > 0 ? String(line.n) : "").foregroundStyle(.muted).frame(width: gutter, alignment: .trailing).accessibilityHidden(true)
            Text(line.text).foregroundStyle(line.kind == .hunk ? .muted : .body).frame(maxWidth: .infinity, alignment: .leading)
        }
        .font(.code(.caption))
        .padding(.trailing, 12)
        .padding(.vertical, 1.5)
        .background(line.kind == .add ? .added : line.kind == .del ? .removed : .clear)
        .accessibilityElement(children: .combine)
        .accessibilityValue(line.kind == .add ? Text("Added") : line.kind == .del ? Text("Removed") : Text(verbatim: ""))
    }
}

private extension Check {
    var icon: String { switch state { case .ok: "checkmark"; case .failed: "xmark"; case .pending: "hourglass" } }
    var tint: Color { switch state { case .ok: .goText; case .failed: .bad; case .pending: .caution } }
    var spoken: Text { switch state { case .ok: Text("Passed"); case .failed: Text("Failed"); case .pending: Text("Pending") } }
}
