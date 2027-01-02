import SwiftUI

/// Who made it: always the same colour for the same agent.
struct Badge: View {
    let by: String
    let name: String
    var body: some View {
        Text(name.first { $0.isLetter || $0.isNumber }.map { String($0).uppercased() } ?? "")
            .font(.footnote.weight(.semibold)).foregroundStyle(.black.opacity(0.85))
            .frame(width: 28, height: 28).background(Self.tint(by), in: .rect(cornerRadius: 9))
            .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            .accessibilityHidden(true)
    }
    static func tint(_ by: String) -> Color {
        Color(hue: Double(by.utf8.reduce(UInt32(5381)) { $0 &* 33 &+ UInt32($1) } % 360) / 360, saturation: 0.45, brightness: 0.95)
    }
}

/// Where a picture goes: all of it over its words. What is too long to be seen at once is read with the finger.
nonisolated struct Fit: Equatable {
    var size: CGSize
    /// Its top edge.
    var top: CGFloat
    /// How far a long one is moved until its end is seen.
    var travel: CGFloat = 0

    /// `foot` is what its words take. A page is for reading, unless it is compared with others: then it is `whole`. A film can go under the clock.
    init(_ picture: CGSize, page: Bool = false, film: Bool = false, whole: Bool = false, on screen: CGSize, head: CGFloat, foot: CGFloat) {
        let wide = screen.width - (page ? 28 : 0), room = screen.height - foot - head
        size = CGSize(width: wide, height: wide * picture.height / max(1, picture.width))
        top = film ? 0 : head
        guard size.height > (film ? room + head : room) else { if size.height <= room { top = head + (room - size.height) / 2 }; return }
        // Smaller, while its words can still be told.
        if film || !page && size.height * 0.5 <= room || whole && size.height * 0.65 <= room {
            (size, top) = (CGSize(width: size.width * room / size.height, height: room), head)
        } else { travel = size.height - room }
    }
}

/// One thing of the feed, with the screen for itself. The picture of an option has the lane of that option.
struct TileView: View {
    let tile: DeckModel.Tile
    let model: DeckModel
    let spots: Spots
    let insets: EdgeInsets
    @State private var picture: Pictures.Picture?
    @State private var film: Film?
    @State private var words: [Block]?
    @State private var paused = true
    @State private var lost = false
    @State private var again = 0
    @State private var open: Opened?
    /// There is no more of it further down.
    @State private var low = true
    @State private var foot: CGFloat = 150
    /// How high its lane is.
    @State private var high: CGFloat = 58
    @State private var nearer = Nearer()
    @Environment(\.self) private var look
    @Environment(\.scenePhase) private var phase

    private var post: Post { tile.post }
    private var issue: String { post.id + (post.v ?? "") }
    private var isFilm: Bool { post.file?.kind == "video" }
    private var isPage: Bool { post.file?.kind == "html" || post.file?.kind == "pdf" }
    private var plays: Bool { tile.main && film != nil && !paused && phase == .active && !model.covered }
    private var head: CGFloat { insets.top + 62 }
    private var choice: (card: Card, option: Option, at: Int)? {
        model.choice(post).map { card, i in (card, (card.steps?.first?.options ?? card.options)[i], i) }
    }
    private var fit: Fit? {
        (film?.size ?? picture?.size).map { size in
            Fit(size, page: isPage, film: isFilm, whole: post.shot?.mark != nil || choice != nil, on: model.stage, head: head, foot: foot)
        }
    }

    var body: some View {
        whole
            // Beside it and not inside, where VoiceOver would not find it.
            .overlay(alignment: .bottom) { lane }
            .overlay(alignment: .bottomTrailing) {
                Onward().opacity(low || model.pinched ? 0 : 1).animation(.smooth(duration: 0.2), value: low)
                    .padding(.trailing, 20).padding(.bottom, post.isPicture ? foot - 50 : insets.bottom + 14)
                    .environment(\.colorScheme, post.isPicture ? .dark : look.colorScheme)
            }
            .fullScreenCover(item: $open) { FileView(file: $0.file, url: $0.url) }
            .task(id: "\(tile.ready)\(look.colorScheme)\(again)\(post.v ?? "")") { await load() }
            .onChange(of: tile.main, initial: true) { turned() }
            .onChange(of: plays) { sound() }
            // Who opens the microphone wants to be heard.
            .onChange(of: model.voice.listening) { if model.voice.listening, plays, model.loud { paused = true } }
            .onDisappear {
                film?.rewind()
                model.sound(post.id, false)
                spots.edges[post.id] = nil
                if tile.main { model.pinched = false }
            }
    }
    private var whole: some View {
        Group { if post.isPicture { seen } else { told } }
            .frame(width: model.stage.width, height: model.stage.height)
            .clipped()
            .modifier(Named(post: post, model: model, paused: isFilm ? paused : nil, opens: post.file != nil, tap: tap))
    }

    @ViewBuilder private var lane: some View {
        if let (card, option, at) = choice {
            CardLane(id: .option(at), card: DeckModel.lanes(post.id), label: option.label, sub: option.sub, risky: option.risky, star: at == card.recommended, subs: 4, canAsk: card.canAsk && card.steps == nil, model: model, spots: spots)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { high = $0 }
                .padding(.horizontal, 16).padding(.bottom, insets.bottom + 10)
                .environment(\.colorScheme, .dark)
                .opacity(model.pinched ? 0 : 1).animation(.smooth(duration: 0.15), value: model.pinched)
        }
    }

    private func turned() {
        paused = !(tile.main && UIAccessibility.isVideoAutoplayEnabled && !UIAccessibility.isVoiceOverRunning)
        guard !tile.main else { return }
        film?.rewind()
        model.pinched = false
    }
    private func sound() {
        if plays { film?.play() } else { film?.pause() }
        model.sound(post.id, plays, loud: Film.loud())
    }
    /// What does not fit moves with the finger, and from its edges the swipe is for the feed.
    private func long(top: CGFloat, foot: CGFloat, @ViewBuilder _ content: () -> some View) -> some View {
        let inside = content()
        return ScrollViewReader { reader in
            ScrollView {
                VStack(spacing: 0) {
                    inside
                    Color.clear.frame(height: 1).id(issue)
                }
            }
            .scrollBounceBehavior(.basedOnSize)
            .scrollDisabled(model.pinched)
            .scrollIndicatorsFlash(trigger: tile.main)
            .contentMargins(.top, top, for: .scrollIndicators).contentMargins(.bottom, foot, for: .scrollIndicators)
            .onScrollGeometryChange(for: Spots.Edge.self) { at in
                Spots.Edge(high: at.contentOffset.y + at.contentInsets.top < 1, low: at.contentOffset.y + at.containerSize.height > at.contentSize.height + at.contentInsets.bottom - 1)
            } action: { old, new in
                low = new.low
                var edge = new
                // The one that it has when it comes counts at once.
                if old != new, spots.edges[post.id] != nil { edge.since = ProcessInfo.processInfo.systemUptime }
                spots.edges[post.id] = edge
            }
            // Only a finger changes where it was left, and not its pieces as they come.
            .onScrollPhaseChange { _, phase in
                if phase == .interacting { spots.read.remove(issue) }
                if phase == .idle, let edge = spots.edges[post.id], edge.low, !edge.high { spots.read.insert(issue) }
            }
            // Who comes back finds it where they left it. Once is not enough: its pieces tell little by little how high they are.
            .task {
                for _ in 0..<20 where !Task.isCancelled && spots.read.contains(issue) {
                    if spots.edges[post.id]?.low != true { reader.scrollTo(issue, anchor: .bottom) }
                    try? await Task.sleep(for: .milliseconds(50))
                }
            }
            .ignoresSafeArea()
        }
    }

    private func load() async {
        // Only next to the screen: a player holds a decoder and its memory.
        if !tile.ready { film = nil }
        lost = false
        do {
            if isFilm {
                let url = try await model.pictures.url(post)
                if film == nil, tile.ready { film = try await Film(url) }
            } else if post.isPicture {
                picture = try await model.pictures.picture(post, parts: model.parts(of: post), look: look, room: CGSize(width: model.stage.width - 28, height: model.stage.height - head - foot))
            } else if let file = post.file, file.kind != "audio" {
                words = try await Block.read(model.pictures.url(post), markdown: file.kind == "markdown")
            }
        } catch is CancellationError {} catch { lost = true }
    }

    private func tap() {
        if isFilm, !lost { return paused.toggle() }
        if lost { return again += 1 }
        guard let file = post.file else { return }
        // A part of a page is a picture of its own.
        if let picture, file.kind == "image" || post.shot?.mark != nil { return open = Opened(file: Attachment(id: file.id, name: post.title.isEmpty ? file.name : post.title, kind: "image"), url: picture.url) }
        Task { if let url = try? await model.pictures.url(post) { open = Opened(file: file, url: url) } }
    }

    // A picture, a film or a page

    private var seen: some View {
        ZStack(alignment: .top) {
            Color.black
            if let behind = picture?.behind {
                Image(uiImage: behind).resizable().scaledToFill().frame(width: model.stage.width, height: model.stage.height).scaleEffect(1.2).overlay(.black.opacity(0.5))
            }
            if let fit {
                Group {
                    if fit.travel > 0, let picture {
                        long(top: head, foot: foot) {
                            Sheets(picture: picture, width: fit.size.width, round: isPage ? 14 : 0) { model.pictures.forget(post, look); lost = true }
                                // Made again, its pieces are others.
                                .id(picture.id)
                                // Its end stops over the shade of its words.
                                .padding(.top, fit.top).padding(.bottom, foot + 70)
                                .frame(maxWidth: .infinity)
                        }
                    } else {
                        Group {
                            if let film { Screening(player: film.player, fills: true) } else if let picture { Image(uiImage: picture.image).resizable() }
                        }
                        .frame(width: fit.size.width, height: fit.size.height)
                        .clipShape(.rect(cornerRadius: isPage ? 14 : 0))
                        .offset(y: fit.top)
                    }
                }
                // One longer than the screen would push the rest up.
                .frame(width: model.stage.width, height: model.stage.height, alignment: .top)
                .modifier(Near(nearer: nearer))
            }
            // The finger is for what is under it.
            over.allowsHitTesting(false).opacity(model.pinched ? 0 : 1).animation(.smooth(duration: 0.15), value: model.pinched)
        }
        .gesture(Pinch { hold in
            if model.pinched != (hold != nil) { model.pinched = hold != nil }
            nearer.follow(hold, on: model.stage, calm: model.calm)
        })
        .environment(\.colorScheme, .dark)
    }
    /// What is over the picture, and would be in the way of who looks closer.
    private var over: some View {
        ZStack(alignment: .top) {
            LinearGradient(colors: [.black.opacity(isPage ? 0.9 : 0.5), .black.opacity(isPage ? 0.6 : 0.25), .clear], startPoint: .top, endPoint: .bottom).frame(height: insets.top + 70)
            state.frame(height: model.stage.height * 0.8)
            VStack {
                Spacer(minLength: 0)
                caption
            }
        }
    }

    @ViewBuilder private var state: some View {
        if lost {
            VStack(spacing: 12) {
                Image(systemName: isFilm ? "video.slash" : "photo.badge.exclamationmark").font(.largeTitle).foregroundStyle(.muted)
                Text("Try again").strong().foregroundStyle(.text)
            }
            .accessibilityHidden(true)
        } else if fit == nil { ProgressView().tint(.white) }
        else if isFilm, paused { Image(systemName: "play.fill").font(.system(size: 68)).foregroundStyle(.white.opacity(0.9)).shadow(color: .black.opacity(0.4), radius: 12).accessibilityHidden(true) }
    }

    /// The picture goes on behind its words.
    private var under: Bool { fit.map { $0.travel > 0 } ?? false }
    private var caption: some View {
        VStack(alignment: .leading, spacing: 8) {
            who
            if post.shot?.star == true, choice == nil { Label("Recommended", systemImage: "star.fill").font(.callout).strong().foregroundStyle(.goText) }
            // What its lane says is not said twice.
            if !post.title.isEmpty, post.title != choice?.option.label { Text(post.title).font(.title2).fontWeight(.semibold).tracking(-0.4).foregroundStyle(.white).lineLimit(3) }
            if !post.text.isEmpty, post.text != choice?.option.sub { Text(post.text).font(.body).foregroundStyle(.white.opacity(0.85)).lineLimit(4) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.leading, 20).padding(.trailing, 28).padding(.top, 14).padding(.bottom, insets.bottom + (choice == nil ? 14 : high + 22))
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { foot = $0 }
        // The words of a page go by under these. What ends above them has no shade on it.
        .background {
            VStack(spacing: 0) {
                LinearGradient(colors: [.clear, .black.opacity(isPage ? 1 : 0.8)], startPoint: .top, endPoint: .bottom).frame(height: 70)
                Color.black.opacity(isPage ? 1 : 0.8)
            }
            .padding(.top, under ? -70 : 0)
        }
        .dynamicTypeSize(...DynamicTypeSize.accessibility2)
    }

    private var who: some View {
        HStack(spacing: 9) {
            Badge(by: post.by, name: post.agent)
            Text(post.agent).strong().lineLimit(1)
            TimelineView(.everyMinute) { _ in
                Text(post.age, format: .units(allowed: [.days, .hours, .minutes], width: .narrow, maximumUnitCount: 1)).opacity(0.75).monospacedDigit().fixedSize()
            }
            if post.again { Label("Updated", systemImage: "arrow.triangle.2.circlepath").labelStyle(.iconOnly).opacity(0.75) }
        }
        .font(.subheadline).foregroundStyle(post.isPicture ? .white : .text)
    }

    // Words

    private var told: some View {
        Group {
            if let file = post.file {
                long(top: head, foot: insets.bottom + 14) {
                    VStack(alignment: .leading, spacing: 0) {
                        lines
                        paper(file).padding(.top, 22)
                    }
                    .padding(.horizontal, 24).padding(.top, head + 22).padding(.bottom, insets.bottom + 24)
                }
                // Where it starts is known once it has its words.
                .id(words == nil)
                // It goes by under the buttons and the clock.
                .mask { VStack(spacing: 0) { LinearGradient(colors: [.clear, .black], startPoint: .init(x: 0.5, y: 0.55), endPoint: .bottom).frame(height: head + 12); Color.black } }
            } else {
                VStack(alignment: .leading, spacing: 0) { lines }.padding(.horizontal, 24).padding(.top, head + 22).padding(.bottom, insets.bottom + 14)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background { LinearGradient(colors: [Badge.tint(post.by).opacity(0.28), .clear], startPoint: .topLeading, endPoint: .center) }
        .background(.ink)
        .dynamicTypeSize(...DynamicTypeSize.accessibility2)
    }
    @ViewBuilder private var lines: some View {
        who
        if !post.figure.isEmpty {
            Text(post.figure).font(.system(size: 112, weight: .semibold)).tracking(-5).monospacedDigit().foregroundStyle(.text).lineLimit(1).minimumScaleFactor(0.35).padding(.top, 22)
        }
        Text(post.title).font(.system(size: post.figure.isEmpty ? 40 : 29, weight: .semibold)).tracking(post.figure.isEmpty ? -1 : -0.4).foregroundStyle(.text)
            .lineLimit(5).minimumScaleFactor(0.6).padding(.top, 18)
        if !post.text.isEmpty { Text(post.text).font(.title3).foregroundStyle(.body).minimumScaleFactor(0.6).padding(.top, 14) }
    }
    /// A document or code, all of it. Only what is in sight is made.
    private func paper(_ file: Attachment) -> some View {
        LazyVStack(alignment: .leading, spacing: file.kind == "markdown" ? 10 : 0) {
            Label(file.name, systemImage: file.icon).font(.callout).strong().foregroundStyle(.muted).lineLimit(1).truncationMode(.middle).padding(.bottom, words == nil ? 0 : 6)
            if let words {
                ForEach(words.indices, id: \.self) { n in
                    if case .text(let code) = words[n], file.kind != "markdown" { Text(verbatim: code).font(.code(.footnote)) } else { BlockView(block: words[n]) }
                }
            } else if file.kind != "audio" { ProgressView().frame(maxWidth: .infinity, minHeight: 80) }
        }
        .font(.callout).foregroundStyle(.body).tint(.goText)
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .background(.raised, in: .rect(cornerRadius: 22))
        // A link would take the tap that opens it.
        .allowsHitTesting(false)
    }

    private struct Named: ViewModifier {
        let post: Post
        let model: DeckModel
        /// Nothing for what is not a film.
        let paused: Bool?
        let opens: Bool
        let tap: () -> Void
        func body(content: Content) -> some View {
            content
                .contentShape(.rect)
                .onTapGesture { if opens { tap() } }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(label)
                .accessibilityValue(paused.map { $0 ? Text("Paused") : Text("Playing") } ?? Text(verbatim: ""))
                .accessibilityAddTraits(opens ? .isButton : .isStaticText)
                .accessibilityAction { if opens { tap() } }
                .accessibilityActions { Swipes(model: model) }
                .accessibilityIdentifier("post-\(post.title)")
        }
        private var label: Text {
            let words = [post.agent, post.figure, post.title, post.text].filter { !$0.isEmpty }.joined(separator: ". ")
            return words.isEmpty ? paused == nil ? Text("Picture") : Text("Video") : Text(verbatim: words)
        }
    }
}

/// There is more further down.
private struct Onward: View {
    var body: some View {
        Image(systemName: "chevron.down").font(.body.weight(.semibold)).foregroundStyle(.text)
            .frame(width: 36, height: 36).background(.raised, in: .circle).overlay { Circle().strokeBorder(.line) }
            .allowsHitTesting(false).accessibilityHidden(true)
    }
}
/// A long picture in its pieces. Only the ones around the screen are in memory.
private struct Sheets: View {
    let picture: Pictures.Picture
    let width: CGFloat
    let round: CGFloat
    /// A piece could not be drawn.
    let missed: () -> Void
    var body: some View {
        LazyVStack(spacing: 0) {
            let last = picture.rest.count
            ForEach(0...last, id: \.self) { n in
                let size = n == 0 ? picture.image.size : picture.rest[n - 1].size
                Group { if n == 0 { Image(uiImage: picture.image).resizable() } else { Piece(sheet: picture.rest[n - 1], missed: missed) } }
                    .frame(width: width, height: width * size.height / max(1, size.width))
                    .clipShape(.rect(topLeadingRadius: n == 0 ? round : 0, bottomLeadingRadius: n == last ? round : 0, bottomTrailingRadius: n == last ? round : 0, topTrailingRadius: n == 0 ? round : 0))
            }
        }
        .frame(width: width)
    }
    private struct Piece: View {
        let sheet: Pictures.Sheet
        let missed: () -> Void
        @State private var image: UIImage?
        var body: some View {
            ZStack { if let image { Image(uiImage: image).resizable() } else { Color.white.opacity(0.06) } }
                .task {
                    let new = await sheet.load()
                    // Out of sight again, it would stay in memory.
                    guard !Task.isCancelled else { return }
                    image = new
                    if new == nil { missed() }
                }
                .onDisappear { image = nil }
        }
    }
}
/// How much closer two fingers have brought a picture. It goes back when they let go.
@Observable final class Nearer {
    private(set) var scale: CGFloat = 1
    private(set) var anchor = UnitPoint.center
    private(set) var by = CGSize.zero

    func follow(_ pinch: Pinch.Hold?, on stage: CGSize, calm: Bool) {
        guard let pinch else {
            guard scale != 1 || by != .zero else { return }
            return withAnimation(calm ? nil : .spring(response: 0.32, dampingFraction: 0.9)) { (scale, by) = (1, .zero) }
        }
        anchor = UnitPoint(x: pinch.start.x / max(1, stage.width), y: pinch.start.y / max(1, stage.height))
        scale = min(8, max(1, pinch.scale))
        by = CGSize(width: pinch.now.x - pinch.start.x, height: pinch.now.y - pinch.start.y)
    }
}
private struct Near: ViewModifier {
    let nearer: Nearer
    func body(content: Content) -> some View { content.scaleEffect(nearer.scale, anchor: nearer.anchor).offset(nearer.by) }
}
/// Where a screen is. It follows the finger by itself, so that a drag does not make the screens again at every step.
struct Level: ViewModifier {
    let model: DeckModel
    /// Nothing for the end.
    let screen: Screen?
    func body(content: Content) -> some View {
        content.offset(y: model.level(of: screen))
            // One that is out of sight before and after does not cross the screen.
            .transaction(value: model.here) { if let screen, !model.moving.contains(screen) { $0.animation = nil } }
    }
}

/// What a question is about, small: it is one swipe back, and a tap goes there.
struct Mini: View {
    let post: Post
    let model: DeckModel
    @State private var picture: UIImage?
    @Environment(\.self) private var look
    var body: some View {
        Button { model.look(at: post) } label: {
            MiniPicture(image: picture, icon: post.file?.icon ?? "photo").frame(maxWidth: MiniPicture.size.width).frame(height: MiniPicture.size.height).clipShape(.rect(cornerRadius: 10)).contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(post.title.isEmpty ? Text("Picture") : Text(verbatim: post.title))
        .accessibilityIdentifier("mini-\(post.title)")
        .task(id: post.id) { picture = await model.mini(post, look: look) }
    }
}
struct MiniPicture: View {
    static let size = CGSize(width: 44, height: 58)
    let image: UIImage?
    let icon: String
    var body: some View {
        Color.raised
            .overlay(alignment: .top) { if let image { Image(uiImage: image).resizable().scaledToFill() } else { Image(systemName: icon).foregroundStyle(.muted).frame(maxHeight: .infinity) } }
            .clipped().accessibilityHidden(true)
    }
}

/// A small one, to go back to it.
struct Thumb: View {
    let post: Post
    let model: DeckModel
    @State private var picture: UIImage?
    @Environment(\.self) private var look

    var body: some View {
        Button { model.open(post) } label: {
            Color.raised
                .aspectRatio(9 / 15, contentMode: .fit)
                .overlay { if let picture { Image(uiImage: picture).resizable().scaledToFill() } else { words } }
                .overlay(alignment: .bottomLeading) { if picture != nil, post.file?.kind == "video" { Image(systemName: "play.fill").font(.footnote).foregroundStyle(.white).shadow(radius: 3).padding(7) } }
                .clipShape(.rect(cornerRadius: 10))
                .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(post.title.isEmpty ? post.agent : post.title)
        .accessibilityIdentifier("seen-\(post.title)")
        .task(id: post.id) { picture = await model.pictures.thumb(post, look: look) }
    }
    private var words: some View {
        Group {
            if !post.figure.isEmpty { Text(post.figure).font(.title3.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.5) }
            else { Text(post.title.isEmpty ? post.agent : post.title).font(.caption.weight(.semibold)).lineLimit(5) }
        }
        .foregroundStyle(.black.opacity(0.85)).padding(7)
        .frame(maxWidth: .infinity, maxHeight: .infinity).background(Badge.tint(post.by))
        .dynamicTypeSize(...DynamicTypeSize.xLarge)
    }
}
