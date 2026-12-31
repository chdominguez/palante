import SwiftUI

/// Who works, on which machine and for how long. The one that ends first is on top.
struct NowView: View {
    let model: DeckModel
    @State private var now: Now?
    @State private var lost = false
    @State private var open: Now.Row?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                HStack {
                    Text("Now").font(.title).fontWeight(.semibold).foregroundStyle(.text).accessibilityAddTraits(.isHeader)
                    Spacer()
                    RoundButton(icon: "xmark", label: "Close") { dismiss() }.accessibilityIdentifier("close")
                }
                .padding(.bottom, 8)
                if lost { away(String(localized: "Offline")) }
                ForEach(now?.away ?? [], id: \.self) { away(String(localized: "\($0) not answering")) }
                if now?.failed == true { away(String(localized: "Queue not answering")) }
                ForEach(now?.rows ?? []) { row in
                    if row.id != now?.rows.first?.id { Divider().overlay(Color.line) }
                    if row.agent.isEmpty { RowView(row: row) } else {
                        Button { open = row } label: { RowView(row: row) }.buttonStyle(.plain).accessibilityIdentifier("row-\(row.name)")
                    }
                }
            }
            .padding(.horizontal, 20).padding(.top, 20).padding(.bottom, 30)
        }
        .overlay {
            if let now, now.rows.isEmpty { Text("Nobody working").font(.title3).strong().foregroundStyle(.text).accessibilityIdentifier("nobody") }
            else if now == nil, !lost { ProgressView() }
        }
        .presentationDetents([.fraction(0.82), .large])
        .presentationBackground(.raised)
        .presentationCornerRadius(34)
        .presentationDragIndicator(.visible)
        .fullScreenCover(item: $open) { row in DetailView(title: row.name) { try await model.service.said(row.agent) } }
        .task {
            while !Task.isCancelled {
                do { now = try await model.service.now(); lost = false } catch { if !Task.isCancelled { lost = true } }
                try? await Task.sleep(for: .seconds(5))
            }
        }
    }

    private func away(_ text: String) -> some View {
        Label(text, systemImage: "exclamationmark.triangle.fill").font(.callout).strong().foregroundStyle(.caution).frame(minHeight: 44)
    }
}

private struct RowView: View {
    let row: Now.Row
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        TimelineView(.periodic(from: .now, by: 15)) { time in
            let gone = row.gone(at: time.date), left = row.left(at: time.date), late = gone != nil && left <= .zero
            VStack(alignment: .leading, spacing: 3) {
                // Next to each other, or one over the other with the largest text.
                let line = size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 12))
                line {
                    Text(row.name).strong().foregroundStyle(.text).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                    Text(says(gone, left, time.date)).strong().monospacedDigit().foregroundStyle(late ? .caution : gone == nil ? .muted : .text).fixedSize()
                        .accessibilityLabel(late ? String(localized: "\(short(.zero - left)) over") : gone != nil ? String(localized: "\(short(left)) left") : says(gone, left, time.date))
                }
                if !row.machine.isEmpty { Text(row.machine).font(.subheadline).foregroundStyle(.muted).lineLimit(1) }
                if !row.said.isEmpty { Text(row.said).font(.subheadline).foregroundStyle(.muted).lineLimit(1) }
                if let gone {
                    Capsule().fill(.knob).frame(height: 4)
                        .overlay(alignment: .leading) { GeometryReader { bar in Capsule().fill(late ? .caution : .go).frame(width: bar.size.width * gone) } }
                        .padding(.top, 7).accessibilityHidden(true)
                }
            }
        }
        .font(.body)
        .padding(.vertical, 14)
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
    }

    private func says(_ gone: Double?, _ left: Duration, _ now: Date) -> String {
        if row.state == .waiting { return String(localized: "in the queue") }
        guard gone != nil else { return String(localized: "\(short(row.taken(at: now))) working") }
        return left <= .zero ? "+\(short(.zero - left))" : short(left)
    }
    /// Never under a minute.
    private func short(_ time: Duration) -> String {
        max(time, .seconds(60)).formatted(.units(allowed: [.days, .hours, .minutes], width: .abbreviated, maximumUnitCount: 2))
    }
}
