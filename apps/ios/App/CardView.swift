import SwiftUI

/// Places on screen the finger or the tutorial needs to find.
nonisolated enum Spot: Hashable { case lane(LaneID, card: String), list(card: String), media(card: String), later(card: String), back(card: String), voice, undo }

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
        let list = card.flatMap { frames[.list(card: $0)] }
        for case (.lane(let lane, card), let frame) in frames where frame.contains(here) {
            // The lanes that are scrolled out of the list go on under what is around it.
            if let list, list.contains(here) == (lane == .next) { continue }
            return (lane, frame.width)
        }
        return nil
    }
    /// Up and down belong to the scroll there. With no card, that is the end.
    func scrolls(_ card: String?, at point: CGPoint) -> Bool {
        guard let card else { return scrolling.contains("end") }
        return scrolling.contains(card) || frames[.list(card: card)]?.contains(CGPoint(x: point.x - origin.x, y: point.y - origin.y)) == true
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
        if model.canTurn(1) { Button("Next") { model.turn(by: 1) } }
        if model.canTurn(-1) { Button("Previous") { model.turn(by: -1) } }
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
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        // The lanes have to be on screen, so the text around them gives way first.
        Group {
            if model.last(card) > 0 { Story(card: card, model: model, top: top, head: head) { fitting }.matchedTransitionSource(id: card.id, in: zoom) } else { fitting }
        }
        .background(.ink)
        .opens(card.files ?? []) { [model, card] in try await model.service.file($0, of: card.id) }
        .onChange(of: size.isAccessibilitySize, initial: true) { model.large = size.isAccessibilitySize }
        .task(id: card.detailKey) {
            detail = model.known(card)
            while detail == nil, !Task.isCancelled {
                detail = try? await model.detail(card)
                if detail == nil { try? await Task.sleep(for: .seconds(3)) }
            }
        }
        .accessibilityElement(children: .contain)
    }

    private var fitting: some View {
        ViewThatFits(in: .vertical) {
            layout(.roomy)
            layout(.tight)
            layout(.bare)
            if half != nil { long } else { tall }
        }
    }

    private enum Room { case roomy, tight, bare }
    private var half: Half? { model.half(card) }
    private var place: String { model.place(card) }

    private func layout(_ room: Room) -> some View {
        VStack(spacing: 0) {
            media.frame(minHeight: head + 96, idealHeight: head + 96, maxHeight: .infinity)
            words(room).fixedSize(horizontal: false, vertical: true)
        }
    }

    /// For questions whose options do not fit: only they scroll.
    private var long: some View {
        VStack(spacing: 0) {
            media.frame(height: head + (size.isAccessibilitySize ? 44 : 96))
            words(.bare, scrolls: true)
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
                    // Few enough workspaces have all of them in the lanes already.
                    if let detail, card.finished ?? 4 > 3 {
                        if let pull = detail.pull { PullView(pull: pull) } else { Prose(detail.text, files: card.files ?? []).padding(.horizontal, 20) }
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
            .modifier(Source(id: model.last(card) > 0 ? nil : card.id, zoom: zoom))
            .spot(.media(card: card.id), in: spots)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Details")
            .accessibilityAddTraits(.isButton)
            .accessibilityAction { model.openDetails() }
            .accessibilityActions { Swipes(model: model) }
            .accessibilityIdentifier(top ? "media" : "")
    }

    private func words(_ room: Room, scrolls: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            if !card.unfinished.isEmpty { Label("Unfinished", systemImage: "hourglass").font(.callout).strong().foregroundStyle(.caution).padding(.bottom, 4).accessibilityIdentifier("unfinished") }
            if !card.title.isEmpty { Text(card.title).font(.callout).strong().foregroundStyle(.text).lineLimit(1) }
            if room != .bare, card.finished == nil { facts.padding(.top, 6) }
            if half == nil { question(card.question, room) }
            if !card.unfinished.isEmpty {
                VStack(alignment: .leading, spacing: room == .roomy ? 8 : 5) {
                    ForEach(card.unfinished, id: \.self) { thing in
                        HStack(alignment: .firstTextBaseline, spacing: 10) {
                            if room != .bare { Image(systemName: "circle.dashed").foregroundStyle(.muted).accessibilityHidden(true) }
                            Text(thing).foregroundStyle(.body).lineLimit(room == .bare ? 1 : nil)
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
                .font(room == .roomy ? .body : .callout).padding(.top, 10)
            }
            if half != nil {
                // The question goes with its options.
            } else if let last = card.thread.last {
                Reply(said: last, short: room == .roomy ? 5 : room == .tight ? 3 : 2).padding(.top, 12)
            } else if room != .bare, card.unfinished.isEmpty, !card.why.isEmpty {
                Text(card.why).font(.body).foregroundStyle(.muted).padding(.top, 6)
            }
            if half == nil, room != .bare, model.last(card) == 0, let files = card.files, !files.isEmpty { FileChips(files: files, most: room == .roomy ? 2 : 1) { model.openDetails() }.padding(.top, 12) }
            if !card.error.isEmpty {
                Label(card.error == "changed" ? "The agent said more" : "Not sent", systemImage: "exclamationmark.triangle.fill")
                    .font(.callout).strong().foregroundStyle(.caution).padding(.top, 8)
            }
            if size.isAccessibilitySize {
                // One after another: here the text scrolls.
                ForEach(Array(card.story.enumerated()), id: \.offset) { ShotPage(card: card, shot: $1, model: model, head: 0, near: true, here: top, whole: false).frame(height: max(480, spots.size.height * 0.8)).padding(.horizontal, -20).padding(.top, 14) }
            }
            if let half {
                steps(half, room, scrolls: scrolls)
            } else if card.picker {
                Label("Answer it on its own screen", systemImage: "macwindow").strong().foregroundStyle(.muted).frame(minHeight: 56).padding(.top, 14)
            } else {
                VStack(spacing: room == .bare ? 6 : 8) {
                    ForEach(Array(card.options.enumerated()), id: \.offset) { i, option in
                        CardLane(id: .option(i), card: card.id, label: option.label, sub: option.sub, risky: option.risky, star: i == card.recommended, canAsk: card.canAsk, model: model, spots: spots, top: top)
                    }
                    if card.finished == nil { CardLane(id: .other, card: card.id, label: "", canAsk: card.canAsk, model: model, spots: spots, top: top) }
                    if let kept = card.kept, kept > 0 { KeptButton(count: kept) { model.openDetails() } }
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

    private func question(_ text: String, _ room: Room) -> some View {
        Text(text)
            .font(room == .roomy ? .title : .title2).fontWeight(.semibold).tracking(-0.4)
            .foregroundStyle(.text).fixedSize(horizontal: false, vertical: true)
            .padding(.top, 8)
            .accessibilityAddTraits(.isHeader)
            .accessibilityActions { Swipes(model: model) }
            .accessibilityIdentifier(top ? "question" : "")
    }

    // Several questions, one at a time

    @ViewBuilder private func steps(_ half: Half, _ room: Room, scrolls: Bool) -> some View {
        if half.asks.count > 1 {
            HStack(spacing: 4) {
                ForEach(half.asks.indices, id: \.self) { i in Capsule().fill(i < half.at ? Color.go : i == half.at ? .text : .knob).frame(height: 4) }
            }
            .padding(.top, 12).accessibilityHidden(true)
            HStack {
                Text("\(half.at + 1) of \(half.asks.count)").foregroundStyle(.muted).monospacedDigit().fixedSize().accessibilityIdentifier(top ? "step" : "")
                Spacer()
                if half.at > 0 {
                    Button { model.step(by: -1) } label: {
                        ViewThatFits(in: .horizontal) {
                            Label("Previous", systemImage: "arrow.uturn.backward").fixedSize()
                            Image(systemName: "arrow.uturn.backward")
                        }
                        .frame(minWidth: 44, minHeight: 44).contentShape(.rect)
                    }
                    .buttonStyle(.plain).foregroundStyle(.text).accessibilityLabel("Previous").accessibilityIdentifier(top ? "previous" : "")
                }
            }
            .font(.subheadline).strong().frame(minHeight: 44)
        }
        if scrolls {
            ScrollView { choices(half, room).padding(.horizontal, 20) }
                .padding(.horizontal, -20)
                .scrollBounceBehavior(.basedOnSize)
                .spot(.list(card: place), in: spots)
                .onDisappear { [place] in spots.frames[.list(card: place)] = nil }
                .id(half.at)
        } else { choices(half, room).id(half.at) }
        if half.ask.several {
            CardLane(id: .next, card: place, label: model.goOn(half), risky: half.choice.options.contains { half.ask.options[$0].risky }, off: half.choice.count == 0, canAsk: false, model: model, spots: spots, top: top)
                .padding(.top, 14)
        }
    }

    private func choices(_ half: Half, _ room: Room) -> some View {
        // Of the question drawn here: while it leaves, the card is already on another one.
        let place = half.place(card)
        return VStack(alignment: .leading, spacing: 0) {
            question(half.ask.question, room)
            VStack(spacing: room == .bare ? 6 : 8) {
                ForEach(Array(half.ask.options.enumerated()), id: \.offset) { i, option in
                    CardLane(id: .option(i), card: place, label: option.label, sub: option.sub, risky: option.risky, tick: half.ask.several, chosen: half.choice.options.contains(i), lines: nil, canAsk: false, model: model, spots: spots, top: top)
                }
                if !half.ask.fixed { CardLane(id: .other, card: place, label: "", typed: !half.choice.text.isEmpty, canAsk: false, model: model, spots: spots, top: top) }
            }
            .padding(.top, 14)
        }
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

/// Where the details grow from, when it is not the whole card.
private struct Source: ViewModifier {
    let id: String?
    let zoom: Namespace.ID
    func body(content: Content) -> some View { if let id { content.matchedTransitionSource(id: id, in: zoom) } else { content } }
}

/// The workspaces that would lose something, with the reason one tap away.
struct KeptButton: View {
    let count: Int
    let open: () -> Void
    var body: some View {
        Button(action: open) {
            HStack(spacing: 10) {
                Image(systemName: "lock.fill").accessibilityHidden(true)
                Text("\(count) not closed").frame(maxWidth: .infinity, alignment: .leading)
                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).accessibilityHidden(true)
            }
            .font(.callout).strong().foregroundStyle(.muted).padding(.horizontal, 6).frame(minHeight: 44).contentShape(.rect)
        }
        .buttonStyle(.plain).accessibilityIdentifier("kept")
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
    var sub: String?
    var risky = false
    var star = false
    /// One of several that can be marked.
    var tick = false
    var chosen = false
    var off = false
    var typed = false
    var lines: Int? = 2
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
            sub: sub, look: id == .other ? .other : .option, risky: risky, star: star,
            push: mine ? model.push : 0, ready: mine && model.ready, sent: top && model.sent == id,
            said: !heard.isEmpty, typed: typed && live.isEmpty, tick: tick, chosen: chosen, nudges: model.nudged[id] ?? 0, lines: lines)
            .opacity(off ? 0.45 : 1)
            .contentShape(.rect)
            .onTapGesture { tap() }
            .spot(.lane(id, card: card), in: spots)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(heard.isEmpty ? (id == .other ? String(localized: "Something else") : label) : heard)
            .accessibilityValue([sub, chosen ? String(localized: "Chosen") : nil, star ? String(localized: "Recommended") : nil, risky ? String(localized: "Hard to undo") : nil].compactMap(\.self).joined(separator: ", "))
            .accessibilityAddTraits(chosen ? [.isButton, .isSelected] : .isButton)
            .disabled(off)
            // The same as a push. A risky one asks first, as its lane asks for the whole way.
            .accessibilityAction { if risky, !tick { model.confirming = id } else { Task { await model.push(id) } } }
            .accessibilityActions {
                if canAsk { Button("Ask") { model.pull(id) } }
                Swipes(model: model)
            }
            .accessibilityIdentifier(!top ? "" : id == .other ? "lane-other" : id == .next ? "lane-next" : "lane-\(label)")
    }

    private func tap() {
        if tick { Task { await model.push(id) } } else if id == .other { model.compose(.answer) } else { model.nudge(id) }
    }
}
