import SwiftUI

/// A card that goes by like a feed: its question, each option on a screen of its own, and its lanes at the end.
struct Story<Lanes: View>: View {
    let card: Card
    let model: DeckModel
    let top: Bool
    let head: CGFloat
    @ViewBuilder let lanes: Lanes
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let at = model.page(card), last = card.story.count + 1
        GeometryReader { room in
            let tall = room.size.height + room.safeAreaInsets.top + room.safeAreaInsets.bottom
            ZStack {
                ForEach(0...last, id: \.self) { i in
                    Group {
                        if i == 0 { QuestionPage(card: card, model: model, top: top, head: head) }
                        else if i == last { lanes }
                        else { ShotPage(card: card, shot: card.story[i - 1], model: model, head: head, near: abs(i - at) < 3, ready: abs(i - at) < 2, here: top && i == at, screen: CGSize(width: room.size.width, height: tall)) }
                    }
                    .frame(width: room.size.width, height: room.size.height)
                    .modifier(Turning(model: model, top: top, rest: CGFloat(i - at) * tall))
                    .accessibilityHidden(i != at)
                    .allowsHitTesting(i == at)
                }
            }
        }
        .overlay(alignment: .trailing) {
            let over = top && model.filled != nil
            rail(at, last).shadow(color: .black.opacity(over ? 0.5 : 0), radius: 3).environment(\.colorScheme, over ? .dark : scheme)
        }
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

/// Follows the finger by itself, so that a drag does not make the screens again at every step.
private struct Turning: ViewModifier {
    let model: DeckModel
    let top: Bool
    let rest: CGFloat
    func body(content: Content) -> some View { content.offset(y: rest + (top ? model.drag : 0)) }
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

/// An option with its picture or its film, its name and what it means.
struct ShotPage: View {
    let card: Card
    let shot: Shot
    let model: DeckModel
    let head: CGFloat
    /// Close enough to the one on screen to bring its file.
    let near: Bool
    /// Next to the one on screen. Only then a film has a player, which holds a decoder and its memory.
    let ready: Bool
    /// The one on screen.
    let here: Bool
    /// When it has the screen for itself, and not a place in a long page.
    var screen: CGSize?
    @State private var picture: Pictures.Picture?
    @State private var film: Film?
    @State private var paused = true
    @State private var lost = false
    @State private var turn = 0
    @State private var room = CGSize.zero
    @State private var open: Opened?
    @Environment(\.self) private var look
    @Environment(\.scenePhase) private var phase

    private var file: Attachment? { card.files?.first { $0.id == shot.file } }
    private var isFilm: Bool { file?.kind == "video" }
    private var says: Bool { !shot.label.isEmpty || shot.sub?.isEmpty == false || shot.star == true }
    /// What is left for the words under a tall film or photo. Until a film is here, it is taken for one as tall as most.
    private var under: CGFloat? {
        guard let screen, let size = isFilm ? film?.size ?? CGSize(width: 9, height: 16) : picture?.image.size else { return nil }
        return Film.under(size, on: screen, least: says ? 130 : 0)
    }
    /// A film has all of the screen, and so has a tall photo. A page that was drawn is to be read whole.
    private var fills: Bool { screen != nil && (isFilm || file?.kind == "image" && under != nil) }
    private var plays: Bool { here && film != nil && !paused && phase == .active && !model.covered }
    private var place: String { "\(card.id)/\(shot.file)/\(shot.label)" }

    var body: some View {
        Group { if fills, let screen { full(screen) } else { framed } }
            .fullScreenCover(item: $open) { FileView(file: $0.file, url: $0.url) }
            .task(id: "\(near)\(ready)\(isFilm || room != .zero)\(look.colorScheme)\(turn)") {
                if !ready { film = nil }
                guard near else { return }
                guard isFilm || room != .zero else { return }
                lost = false
                do {
                    if !isFilm { picture = try await model.pictures.picture(shot, of: card, look: look, room: room, screen: screen) }
                    else if film == nil, let file {
                        let url = try await model.pictures.url(file, of: card.id)
                        if ready { film = try await Film(url) }
                    }
                } catch is CancellationError {} catch { lost = true }
            }
            .onChange(of: here, initial: true) {
                paused = !(screen != nil && here && UIAccessibility.isVideoAutoplayEnabled && !UIAccessibility.isVoiceOverRunning)
                if !here { film?.rewind() }
            }
            .onChange(of: plays) {
                if plays { film?.play() } else { film?.pause() }
                model.sound(place, plays)
            }
            // Who opens the microphone wants to be heard.
            .onChange(of: model.voice.listening) { if model.voice.listening, plays { paused = true } }
            .onChange(of: here && fills && open == nil, initial: true) { model.fill(place, here && fills && open == nil) }
            .onDisappear {
                film?.rewind()
                model.sound(place, false)
                model.fill(place, false)
            }
    }

    private func tap() {
        if isFilm { paused.toggle() }
        else if let picture, picture.more, let file { open = Opened(file: file, url: picture.url) }
        else if let picture { open = Opened(file: Attachment(id: shot.file, name: shot.label, kind: "image"), url: picture.url) }
    }

    /// From side to side and up to the top edge, under the clock, with the words in what is left. They go over it only when it covers the screen.
    private func full(_ screen: CGSize) -> some View {
        let under = under ?? (says ? 170 : 0), high = screen.height - under
        return GeometryReader { room in
            Button(action: tap) { Color.clear.contentShape(.rect) }
                .buttonStyle(.plain)
                .modifier(Named(shot: shot, model: model, paused: isFilm ? paused : nil))
                .overlay(alignment: .top) { if isFilm { state.frame(height: max(0, high - 2 * room.safeAreaInsets.top)) } }
                .overlay(alignment: .bottom) {
                    if says, under > 0 {
                        words(.title2).padding(.leading, 20).padding(.trailing, 28).padding(.top, 12).padding(.bottom, 4)
                            .frame(height: max(0, under - room.safeAreaInsets.bottom), alignment: .top)
                            .allowsHitTesting(false)
                    } else if says {
                        words(.title).fixedSize(horizontal: false, vertical: true).padding(.leading, 20).padding(.trailing, 28).padding(.bottom, 20)
                            .background { LinearGradient(colors: [.clear, .black.opacity(0.8)], startPoint: .top, endPoint: .bottom).padding(.top, -100).ignoresSafeArea() }
                            .allowsHitTesting(false)
                    }
                }
                .background {
                    Color.black
                        .overlay(alignment: .top) {
                            Group {
                                if let film { Screening(player: film.player, fills: under == 0) }
                                else if let picture { Image(uiImage: picture.image).resizable().scaledToFill() }
                            }
                            .frame(width: screen.width, height: high)
                        }
                        .overlay(alignment: .top) { LinearGradient(colors: [.black.opacity(0.45), .clear], startPoint: .top, endPoint: .bottom).frame(height: 100) }
                        .clipped().ignoresSafeArea().accessibilityHidden(true)
                }
        }
        .environment(\.colorScheme, .dark)
    }

    private var framed: some View {
        VStack(alignment: .leading, spacing: 0) {
            image.frame(maxWidth: .infinity, maxHeight: .infinity)
                .onGeometryChange(for: CGSize.self) { $0.size } action: { room = $0 }
                .padding(.horizontal, 14).padding(.top, head + 8)
            words(.title).fixedSize(horizontal: false, vertical: true).padding(.leading, 20).padding(.trailing, 28).padding(.top, 16).padding(.bottom, 20)
        }
        .background { backdrop.ignoresSafeArea() }
    }

    @ViewBuilder private var image: some View {
        if let film {
            Button(action: tap) { Screening(player: film.player, fills: false).overlay { state }.contentShape(.rect) }
                .buttonStyle(.plain)
                .modifier(Named(shot: shot, model: model, paused: paused))
        } else if let picture {
            Button(action: tap) {
                Image(uiImage: picture.image).resizable().scaledToFit().clipShape(.rect(cornerRadius: 14))
                    .mask { LinearGradient(stops: [.init(color: .black, location: 0.8), .init(color: picture.more ? .clear : .black, location: 1)], startPoint: .top, endPoint: .bottom) }
                    .overlay(alignment: .bottom) {
                        if picture.more {
                            Image(systemName: "arrow.up.left.and.arrow.down.right").font(.body.weight(.semibold)).foregroundStyle(.text)
                                .frame(width: 44, height: 44).background(.raised, in: .circle).padding(.bottom, 8).accessibilityHidden(true)
                        }
                    }
            }
                .buttonStyle(.plain)
                .modifier(Named(shot: shot, model: model))
                .transition(.opacity)
        } else { state }
    }

    /// What there is instead of a picture, or over a film that is not going.
    @ViewBuilder private var state: some View {
        if lost {
            VStack(spacing: 12) {
                Image(systemName: isFilm ? "video.slash" : "photo.badge.exclamationmark").font(.largeTitle).foregroundStyle(.muted).accessibilityHidden(true)
                Button("Try again") { turn += 1 }.strong().foregroundStyle(.text).frame(minHeight: 44)
            }
        } else if film == nil { ProgressView() }
        else if paused { Image(systemName: "play.fill").font(.system(size: 68)).foregroundStyle(.white.opacity(0.9)).shadow(color: .black.opacity(0.4), radius: 12).allowsHitTesting(false).accessibilityHidden(true) }
    }

    private struct Named: ViewModifier {
        let shot: Shot
        let model: DeckModel
        /// Nothing for a picture.
        var paused: Bool?
        func body(content: Content) -> some View {
            content
                .accessibilityLabel(!shot.label.isEmpty ? Text(verbatim: shot.label) : paused == nil ? Text("Picture") : Text("Video"))
                .accessibilityValue(paused.map { $0 ? Text("Paused") : Text("Playing") } ?? Text(verbatim: ""))
                .accessibilityActions { Swipes(model: model) }
                .accessibilityIdentifier("shot-\(shot.label)")
        }
    }

    /// The same picture fills the screen behind, so that the whole of it can be seen in front.
    private var backdrop: some View {
        Color.ink.overlay {
            if let behind = picture?.behind { Image(uiImage: behind).resizable().scaledToFill().scaleEffect(1.2).overlay(Color.ink.opacity(0.72)) }
        }
        .clipped().accessibilityHidden(true)
    }

    private func words(_ size: Font) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            if shot.star == true { Label("Recommended", systemImage: "star.fill").font(.callout).strong().foregroundStyle(.goText).layoutPriority(1) }
            if !shot.label.isEmpty { Text(shot.label).font(size).fontWeight(.semibold).tracking(-0.4).foregroundStyle(.text).lineLimit(2).accessibilityAddTraits(.isHeader).layoutPriority(1) }
            if let sub = shot.sub, !sub.isEmpty { Text(sub).font(.body).foregroundStyle(.body).lineLimit(5) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
