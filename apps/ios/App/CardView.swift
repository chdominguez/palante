import SwiftUI

/// Places on screen the finger or the tutorial needs to find.
nonisolated enum Spot: Hashable { case lane(LaneID, card: String), media(card: String), later(card: String), back(card: String), voice, undo }

@Observable final class Spots {
    /// In the coordinates of the deck. The ones of a card are those of the card at rest, wherever it is flying.
    var frames: [Spot: CGRect] = [:]
    /// Where the deck starts in the window.
    var origin = CGPoint.zero
    var size = CGSize.zero
    /// Room at the top for the buttons over the cards.
    static let head: CGFloat = 72
    /// A finger is on the deck.
    var touched = false
    struct Seek: Equatable { let spot: Spot, turn: Int }
    /// What a card that scrolls has to bring into view.
    var seek: Seek?
    /// Cards whose text is too big for the screen: they scroll, and their swipes up and down become buttons.
    var scrolling: Set<String> = []
    func lane(of card: String?, at point: CGPoint) -> (LaneID, CGFloat)? {
        let here = CGPoint(x: point.x - origin.x, y: point.y - origin.y)
        for case (.lane(let lane, card), let frame) in frames where frame.contains(here) { return (lane, frame.width) }
        return nil
    }
}

extension View {
    func spot(_ spot: Spot, in spots: Spots) -> some View {
        onGeometryChange(for: CGRect.self) { $0.frame(in: .named("card")) } action: { spots.frames[spot] = $0 }.id(spot)
    }
    /// For what is over the deck and not in a card.
    func floating(_ spot: Spot, in spots: Spots) -> some View {
        onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { spots.frames[spot] = $0.offsetBy(dx: -spots.origin.x, dy: -spots.origin.y) }
    }
}

/// Up and down for VoiceOver, on each thing it can be on.
struct Swipes: View {
    let model: DeckModel
    var body: some View {
        if model.shown != nil { Button("Not now") { Task { await model.later() } } }
        if model.canGoBack { Button("Back") { Task { await model.back() } } }
    }
}

struct CardView: View {
    let card: Card
    let model: DeckModel
    let spots: Spots
    /// The card on screen, not the one waiting under it.
    let top: Bool
    /// Room for the buttons over the card.
    let head: CGFloat
    let zoom: Namespace.ID
    @State private var detail: Detail?

    var body: some View {
        // The lanes have to be on screen, so the text around them gives way first.
        ViewThatFits(in: .vertical) {
            layout(.roomy)
            layout(.tight)
            layout(.bare)
            tall
        }
        .background(.ink)
        .task(id: card.detailKey) {
            detail = model.known(card)
            while detail == nil, !Task.isCancelled {
                detail = try? await model.detail(card)
                if detail == nil { try? await Task.sleep(for: .seconds(3)) }
            }
        }
        .accessibilityElement(children: .contain)
    }

    private enum Room { case roomy, tight, bare }

    private func layout(_ room: Room) -> some View {
        VStack(spacing: 0) {
            media.frame(minHeight: head + 96, idealHeight: head + 96, maxHeight: .infinity)
            words(room).fixedSize(horizontal: false, vertical: true)
        }
    }

    /// For the largest text sizes.
    private var tall: some View {
        ScrollViewReader { reader in
            scroll.onChange(of: spots.seek, initial: true) {
                guard top, let seek = spots.seek else { return }
                // What can already be seen stays where it is.
                if let frame = spots.frames[seek.spot], frame.minY >= head, frame.maxY + 64 <= spots.size.height { return }
                withAnimation(.smooth) { reader.scrollTo(seek.spot, anchor: .center) }
            }
        }
        // Under the buttons, or the text would go by behind them.
        .padding(.top, head)
        .tint(.text)
        .onAppear { spots.scrolling.insert(card.id) }
        .onDisappear { spots.scrolling.remove(card.id) }
    }
    private var scroll: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                words(.roomy)
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 10) { moves }
                    VStack(alignment: .leading, spacing: 10) { moves }
                }
                .buttonStyle(.bordered).tint(.text).padding(.horizontal, 20).padding(.bottom, 12)
                Button { model.openDetails() } label: { Label("Details", systemImage: "doc.text.magnifyingglass").frame(minHeight: 44) }.spot(.media(card: card.id), in: spots).padding(.horizontal, 20).padding(.bottom, 64)
            }
        }
    }

    @ViewBuilder private var moves: some View {
        Button("Not now", systemImage: "clock") { Task { await model.later() } }.spot(.later(card: card.id), in: spots)
        if model.canGoBack { Button("Back", systemImage: "arrow.uturn.backward") { Task { await model.back() } }.spot(.back(card: card.id), in: spots) }
    }

    private var media: some View {
        Color.ink
            .overlay(alignment: .top) {
                Group {
                    if let detail {
                        if let pull = detail.pull { PullView(pull: pull) } else { Prose(detail.text).padding(.horizontal, 20) }
                    }
                }
                .padding(.top, head)
                .fixedSize(horizontal: false, vertical: true)
                .transition(.opacity)
            }
            .animation(.smooth(duration: 0.2), value: detail == nil)
            .clipped()
            .mask { VStack(spacing: 0) { Color.black; LinearGradient(colors: [.black, .clear], startPoint: .top, endPoint: .bottom).frame(height: 56) } }
            .contentShape(.rect)
            .onTapGesture { model.openDetails() }
            .matchedTransitionSource(id: card.id, in: zoom)
            .spot(.media(card: card.id), in: spots)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Details")
            .accessibilityAddTraits(.isButton)
            .accessibilityAction { model.openDetails() }
            .accessibilityActions { Swipes(model: model) }
            .accessibilityIdentifier(top ? "media" : "")
    }

    private func words(_ room: Room) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(card.title).font(.callout).strong().foregroundStyle(.text).lineLimit(1)
            if room != .bare { facts.padding(.top, 6) }
            Text(card.question)
                .font(room == .roomy ? .title : .title2).fontWeight(.semibold).tracking(-0.4)
                .foregroundStyle(.text).fixedSize(horizontal: false, vertical: true)
                .padding(.top, 8)
                .accessibilityAddTraits(.isHeader)
                .accessibilityActions { Swipes(model: model) }
                .accessibilityIdentifier(top ? "question" : "")
            if let last = card.thread.last {
                Reply(said: last, short: room == .roomy ? 5 : room == .tight ? 3 : 2).padding(.top, 12)
            } else if room != .bare, !card.why.isEmpty {
                Text(card.why).font(.body).foregroundStyle(.muted).padding(.top, 6)
            }
            if !card.error.isEmpty {
                Label(card.error == "changed" ? "The agent said more" : "Not sent", systemImage: "exclamationmark.triangle.fill")
                    .font(.callout).strong().foregroundStyle(.caution).padding(.top, 8)
            }
            if card.picker {
                Label("Answer it on its own screen", systemImage: "macwindow").strong().foregroundStyle(.muted).frame(minHeight: 56).padding(.top, 14)
            } else {
                VStack(spacing: room == .bare ? 6 : 8) {
                    ForEach(Array(card.options.enumerated()), id: \.offset) { i, option in
                        CardLane(id: .option(i), card: card.id, label: option.label, risky: option.risky, star: i == card.recommended, canAsk: card.canAsk, model: model, spots: spots, top: top)
                    }
                    CardLane(id: .other, card: card.id, label: "", canAsk: card.canAsk, model: model, spots: spots, top: top)
                }
                .padding(.top, 14)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 20)
        .padding(.top, 10)
        .padding(.bottom, 22)
        .contentShape(.rect)
    }

    private var facts: some View {
        VStack(alignment: .leading, spacing: 4) {
            if !card.place.isEmpty { Fact(icon: "arrow.triangle.branch", text: Text(card.place).font(.code(.footnote))) }
            HStack(spacing: 14) {
                TimelineView(.everyMinute) { _ in
                    Fact(icon: "timer", text: Text(card.age, format: .units(allowed: [.days, .hours, .minutes], width: .narrow, maximumUnitCount: 2)))
                }
                if !card.blocks.isEmpty { Fact(icon: "lock.fill", text: Text("Blocks \(card.blocks)")) }
            }
        }
    }
}

private struct Fact: View {
    let icon: String
    let text: Text
    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: icon).imageScale(.small).foregroundStyle(.muted)
            text.lineLimit(1).monospacedDigit()
        }
        .font(.subheadline).foregroundStyle(.muted)
        .accessibilityElement(children: .combine)
    }
}

struct Reply: View {
    let said: Exchange
    var short: Int?
    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(said.q).font(.subheadline).foregroundStyle(.muted).lineLimit(short == nil ? nil : 1)
            if let answer = said.a, !answer.isEmpty { Text(Block.inline(answer)).font(.body).strong().foregroundStyle(.text).lineLimit(short) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 16).padding(.vertical, 13)
        .background(.raised, in: .rect(cornerRadius: 22))
        .accessibilityElement(children: .combine)
    }
}

/// A lane tied to the finger. Only the one being moved is drawn again.
private struct CardLane: View {
    let id: LaneID
    let card: String
    let label: String
    var risky = false
    var star = false
    let canAsk: Bool
    let model: DeckModel
    let spots: Spots
    let top: Bool

    var body: some View {
        let mine = top && model.lane == id
        let live = top && id == .other ? model.voice.said(on: model.shown) : ""
        let heard = live.isEmpty ? (top && id == .other ? model.words : "") : live
        LaneView(
            label: heard.isEmpty ? (id == .other ? String(localized: "Something else") : label) : heard,
            look: id == .other ? .other : .option, risky: risky, star: star,
            push: mine ? model.push : 0, ready: mine && model.ready, sent: top && model.sent == id,
            said: !heard.isEmpty, nudges: model.nudged[id] ?? 0)
            .contentShape(.rect)
            .onTapGesture { tap() }
            .spot(.lane(id, card: card), in: spots)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(heard.isEmpty ? (id == .other ? String(localized: "Something else") : label) : heard)
            .accessibilityValue([star ? String(localized: "Recommended") : nil, risky ? String(localized: "Hard to undo") : nil].compactMap(\.self).joined(separator: ", "))
            .accessibilityAddTraits(.isButton)
            // The same as a push. A risky one asks first, as its lane asks for the whole way.
            .accessibilityAction { if risky { model.confirming = id } else { Task { await model.push(id) } } }
            .accessibilityActions {
                if canAsk { Button("Ask") { model.pull(id) } }
                Swipes(model: model)
            }
            .accessibilityIdentifier(!top ? "" : id == .other ? "lane-other" : "lane-\(label)")
    }

    private func tap() { id == .other ? model.compose(.answer) : model.nudge(id) }
}
