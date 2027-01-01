import SwiftUI

/// A card that goes by like a feed: its question, each option on a screen of its own, and its lanes at the end.
struct Story<Lanes: View>: View {
    let card: Card
    let model: DeckModel
    let top: Bool
    let head: CGFloat
    @ViewBuilder let lanes: Lanes

    var body: some View {
        let at = model.page(card), last = card.story.count + 1
        GeometryReader { room in
            let tall = room.size.height + room.safeAreaInsets.top + room.safeAreaInsets.bottom
            ZStack {
                ForEach(0...last, id: \.self) { i in
                    Group {
                        if i == 0 { QuestionPage(card: card, model: model, top: top, head: head) }
                        else if i == last { lanes }
                        else { ShotPage(card: card, shot: card.story[i - 1], model: model, head: head, near: abs(i - at) < 3) }
                    }
                    .frame(width: room.size.width, height: room.size.height)
                    .offset(y: CGFloat(i - at) * tall + (top ? model.drag : 0))
                    .accessibilityHidden(i != at)
                    .allowsHitTesting(i == at)
                }
            }
        }
        .overlay(alignment: .trailing) { rail(at, last) }
        .accessibilityScrollAction { if $0 == .bottom { model.turn(by: 1) } else if $0 == .top { model.turn(by: -1) } }
        // Words that were said wait in their lane, which has to be in sight.
        .onChange(of: top && !(model.words.isEmpty && model.voice.said(on: model.shown).isEmpty)) { if $1 { model.turn(by: last - at) } }
    }

    private func rail(_ at: Int, _ last: Int) -> some View {
        VStack(spacing: 6) {
            ForEach(0...last, id: \.self) { Capsule().fill($0 == at ? Color.text : .muted.opacity(0.45)).frame(width: 4, height: $0 == at ? 20 : 6) }
        }
        .padding(.trailing, 6)
        .accessibilityHidden(true)
    }
}

private struct QuestionPage: View {
    let card: Card
    let model: DeckModel
    let top: Bool
    let head: CGFloat
    @ScaledMetric(relativeTo: .largeTitle) private var size = 42

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Spacer(minLength: head + 12)
            if !card.title.isEmpty { Text(card.title).font(.callout).strong().foregroundStyle(.muted).lineLimit(1) }
            Text(card.question).font(.system(size: size, weight: .semibold)).tracking(-1).foregroundStyle(.text)
                .minimumScaleFactor(0.5).padding(.top, 10)
                .accessibilityAddTraits(.isHeader).accessibilityActions { Swipes(model: model) }.accessibilityIdentifier(top ? "story-question" : "")
            if let last = card.thread.last { Reply(said: last, short: 5).padding(.top, 20) }
            else if !card.why.isEmpty { Text(card.why).font(.title3).foregroundStyle(.muted).padding(.top, 14) }
            if let files = card.files, !files.isEmpty { FileChips(files: files, most: 3) { model.openDetails() }.padding(.top, 20) }
            Spacer(minLength: 12)
            Image(systemName: "chevron.compact.up").font(.largeTitle).foregroundStyle(.muted).frame(maxWidth: .infinity).padding(.bottom, 14).accessibilityHidden(true)
        }
        .padding(.leading, 20).padding(.trailing, 28)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .contentShape(.rect)
        .onTapGesture { model.openDetails() }
    }
}

/// An option with its picture, its name and what it means.
struct ShotPage: View {
    let card: Card
    let shot: Shot
    let model: DeckModel
    let head: CGFloat
    /// Close enough to the one on screen to get it ready.
    let near: Bool
    @State private var picture: Pictures.Picture?
    @State private var lost = false
    @State private var turn = 0
    @State private var room = CGSize.zero
    @State private var open: Opened?
    @Environment(\.self) private var look

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            image.frame(maxWidth: .infinity, maxHeight: .infinity)
                .onGeometryChange(for: CGSize.self) { $0.size } action: { room = $0 }
                .padding(.horizontal, 14).padding(.top, head + 8)
            words.padding(.leading, 20).padding(.trailing, 28).padding(.top, 16).padding(.bottom, 20)
        }
        .background { backdrop.ignoresSafeArea() }
        .fullScreenCover(item: $open) { FileView(file: $0.file, url: $0.url) }
        .task(id: "\(near)\(room != .zero)\(look.colorScheme)\(turn)") {
            guard near, room != .zero else { return }
            lost = false
            do { picture = try await model.pictures.picture(shot, of: card, look: look, room: room) } catch is CancellationError {} catch { lost = true }
        }
    }

    @ViewBuilder private var image: some View {
        if let picture {
            Button { open = Opened(file: Attachment(id: shot.file, name: shot.label, kind: "image"), url: picture.url) } label: {
                Image(uiImage: picture.image).resizable().scaledToFit().clipShape(.rect(cornerRadius: 14))
            }
            .buttonStyle(.plain)
            .accessibilityLabel(shot.label.isEmpty ? String(localized: "Picture") : shot.label).accessibilityActions { Swipes(model: model) }
            .accessibilityIdentifier("shot-\(shot.label)")
            .transition(.opacity)
        } else if lost {
            VStack(spacing: 12) {
                Image(systemName: "photo.badge.exclamationmark").font(.largeTitle).foregroundStyle(.muted).accessibilityHidden(true)
                Button("Try again") { turn += 1 }.strong().foregroundStyle(.text).frame(minHeight: 44)
            }
        } else { ProgressView() }
    }

    /// The same picture fills the screen behind, so that the whole of it can be seen in front.
    private var backdrop: some View {
        Color.ink.overlay {
            if let picture { Image(uiImage: picture.image).resizable().scaledToFill().scaleEffect(1.2).blur(radius: 50).overlay(Color.ink.opacity(0.72)) }
        }
        .clipped().accessibilityHidden(true)
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 6) {
            if shot.star == true { Label("Recommended", systemImage: "star.fill").font(.callout).strong().foregroundStyle(.goText) }
            if !shot.label.isEmpty { Text(shot.label).font(.title).fontWeight(.semibold).tracking(-0.4).foregroundStyle(.text).lineLimit(2).accessibilityAddTraits(.isHeader) }
            if let sub = shot.sub, !sub.isEmpty { Text(sub).font(.body).foregroundStyle(.body).lineLimit(5) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .fixedSize(horizontal: false, vertical: true)
    }
}
