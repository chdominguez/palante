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

/// Where a picture goes. It is as wide as the screen, or covers it when that loses next to nothing.
nonisolated struct Fit: Equatable {
    var size: CGSize
    /// Its top edge with the screen for itself, and with a question over the rest.
    var full: CGFloat
    var risen: CGFloat
    /// How much of a long one goes by before its end is seen.
    var travel: CGFloat = 0

    /// `foot` is what its words take, and `room` what a question leaves free.
    init(_ picture: CGSize, page: Bool = false, part: Bool = false, on screen: CGSize, head: CGFloat, foot: CGFloat, room: CGFloat?) {
        let margin: CGFloat = page ? 14 : 0, wide = screen.width - 2 * margin, low = screen.height - foot
        size = CGSize(width: wide, height: wide * picture.height / max(1, picture.width))
        // One of several ways to do something is compared better whole and smaller than going by. Any other page is for reading.
        if part, size.height > low - head, size.height * 0.65 <= low - head { size = CGSize(width: size.width * (low - head) / size.height, height: low - head) }
        let under = page ? nil : Film.under(picture, on: screen, least: 130)
        if under == 0 {
            let scale = max(screen.width / picture.width, screen.height / picture.height)
            size = CGSize(width: picture.width * scale, height: picture.height * scale)
            full = 0
        } else if under != nil { full = 0 }
        else if size.height <= low - head { full = head + (low - head - size.height) / 2 }
        else if !page, size.height <= screen.height { full = 0 }
        else {
            full = page ? head : 0
            travel = size.height - (low - full)
        }
        risen = full
        guard let room else { return }
        let top: CGFloat = 54
        if size.height <= room - top { risen = top + (room - top - size.height) / 2 }
        else if travel == 0 { risen = -(size.height - room) * 0.24 }
    }
}

/// One thing of the feed. It is the same view alone and over its question, so a film goes on as the question comes up.
struct TileView: View {
    let tile: DeckModel.Tile
    let model: DeckModel
    let insets: EdgeInsets
    @State private var picture: Pictures.Picture?
    @State private var film: Film?
    @State private var words: String?
    @State private var paused = true
    @State private var lost = false
    @State private var again = 0
    @State private var open: Opened?
    /// How much of a long picture has gone by, 0 to 1.
    @State private var gone: CGFloat = 0
    @State private var foot: CGFloat = 150
    @State private var nearer = Nearer()
    @Environment(\.self) private var look
    @Environment(\.scenePhase) private var phase

    private var post: Post { tile.post }
    private var isFilm: Bool { post.file?.kind == "video" }
    private var isPage: Bool { post.file?.kind == "html" || post.file?.kind == "pdf" }
    private var plays: Bool { tile.main && film != nil && !paused && phase == .active && !model.covered }
    private var head: CGFloat { insets.top + 62 }
    private var fit: Fit? {
        (film?.size ?? picture?.image.size).map { size in
            Fit(size, page: isPage, part: post.shot?.mark != nil, on: model.stage, head: head, foot: foot, room: model.asking(post.id).map { model.room(over: $0) + 20 })
        }
    }

    var body: some View {
        whole
            .fullScreenCover(item: $open) { FileView(file: $0.file, url: $0.url) }
            .task(id: "\(tile.ready)\(look.colorScheme)\(again)\(post.v ?? "")") { await load() }
            .task(id: roams) { await roam() }
            .onChange(of: tile.main, initial: true) { turned() }
            .onChange(of: plays) { sound() }
            // Who opens the microphone wants to be heard.
            .onChange(of: model.voice.listening) { if model.voice.listening, plays, model.loud { paused = true } }
            .onDisappear {
                film?.rewind()
                model.sound(post.id, false)
                if tile.main { model.pinched = false }
            }
    }
    private var whole: some View {
        Group { if post.isPicture { seen } else { told } }
            .frame(width: model.stage.width, height: model.stage.height)
            .clipped()
            .modifier(Named(post: post, model: model, paused: isFilm ? paused : nil, opens: post.file != nil, tap: tap))
    }

    private func turned() {
        paused = !(tile.main && UIAccessibility.isVideoAutoplayEnabled && !UIAccessibility.isVoiceOverRunning)
        guard !tile.main else { return }
        film?.rewind()
        gone = 0
        model.pinched = false
    }
    private func sound() {
        if plays { film?.play() } else { film?.pause() }
        model.sound(post.id, plays, loud: Film.loud())
    }
    private var roams: Bool { tile.main && (fit?.travel ?? 0) > 0 && !model.pinched }
    private func roam() async {
        guard roams, let travel = fit?.travel, !model.calm, !UIAccessibility.isVoiceOverRunning else { return }
        try? await Task.sleep(for: .seconds(1))
        guard !Task.isCancelled else { return }
        // Slow enough to read it, and never so long that nobody waits for the end.
        let time: Double = min(14, max(2, Double(travel * (1 - gone)) / 130))
        withAnimation(.easeInOut(duration: time)) { gone = 1 }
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
                let url = try await model.pictures.url(post)
                // Enough for a screen.
                words = try String(decoding: FileHandle(forReadingFrom: url).read(upToCount: 4000) ?? Data(), as: UTF8.self)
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
                    if let film { Screening(player: film.player, fills: true) } else if let picture { Image(uiImage: picture.image).resizable() }
                }
                .frame(width: fit.size.width, height: fit.size.height)
                .clipShape(.rect(cornerRadius: isPage ? 14 : 0))
                .modifier(Cut(more: picture?.more == true))
                .modifier(Rising(model: model, post: post.id, full: fit.full, risen: fit.risen + gone * shift(fit)))
                .modifier(Passing(gone: gone, travel: fit.travel, nearer: nearer))
                // One longer than the screen would push the rest up.
                .frame(width: model.stage.width, height: model.stage.height, alignment: .top)
                .modifier(Near(nearer: nearer))
            }
            over.opacity(model.pinched ? 0 : 1).animation(.smooth(duration: 0.15), value: model.pinched)
        }
        .gesture(Pinch { hold in
            if model.pinched != (hold != nil) {
                model.pinched = hold != nil
                // It stays where it is while it is looked at, and then goes on from there.
                if model.pinched { gone = nearer.gone }
            }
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
            .modifier(Leaving(model: model, post: post.id))
            if let card = model.asking(post.id), labelled(card) {
                Text(post.title).font(.callout).strong().foregroundStyle(.white).lineLimit(1).padding(.horizontal, 14).frame(height: 36).background(.black.opacity(0.6), in: .capsule)
                    .padding(.horizontal, 16)
                    .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                    .offset(y: model.room(over: card) - 48)
                    .modifier(Coming(model: model, post: post.id)).accessibilityHidden(true)
            }
        }
    }
    /// Over its question a long one goes on until its end is seen in what is left.
    private func shift(_ fit: Fit) -> CGFloat {
        guard fit.travel > 0, let card = model.asking(post.id) else { return 0 }
        // Above its name.
        return model.room(over: card) + (labelled(card) ? -56 : 6) - (model.stage.height - foot)
    }
    /// One of several says which it is.
    private func labelled(_ card: String) -> Bool { model.about(card).count > 1 && !post.title.isEmpty }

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

    private var caption: some View {
        VStack(alignment: .leading, spacing: 8) {
            who
            if post.shot?.star == true { Label("Recommended", systemImage: "star.fill").font(.callout).strong().foregroundStyle(.goText) }
            if !post.title.isEmpty { Text(post.title).font(.title2).fontWeight(.semibold).tracking(-0.4).foregroundStyle(.white).lineLimit(3) }
            if !post.text.isEmpty { Text(post.text).font(.body).foregroundStyle(.white.opacity(0.85)).lineLimit(4) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.leading, 20).padding(.trailing, 28).padding(.top, 14).padding(.bottom, insets.bottom + 14)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { foot = $0 }
        // The words of a page go by under these.
        .background { LinearGradient(colors: [.clear, .black.opacity(isPage ? 0.95 : 0.8)], startPoint: .top, endPoint: isPage ? .init(x: 0.5, y: 0.35) : .center).padding(.top, -70) }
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
        VStack(alignment: .leading, spacing: 0) {
            // All of it, before any of the file: there is no other place to read it.
            VStack(alignment: .leading, spacing: 0) { lines }.layoutPriority(1)
            if let file = post.file { paper(file).padding(.top, 22) }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 24).padding(.top, head + 22).padding(.bottom, post.file == nil ? insets.bottom + 14 : 0)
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
    /// The first lines of a document, or of code.
    private func paper(_ file: Attachment) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Label(file.name, systemImage: file.icon).font(.callout).strong().foregroundStyle(.muted).lineLimit(1).truncationMode(.middle)
            if let words {
                if file.kind == "markdown" { Prose(words) } else { Text(words).font(.code(.footnote)).foregroundStyle(.body).frame(maxWidth: .infinity, alignment: .leading) }
            } else if file.kind != "audio" { ProgressView().frame(maxWidth: .infinity, minHeight: 80) }
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(18)
        .frame(maxWidth: .infinity, minHeight: file.kind == "audio" ? nil : 0, maxHeight: file.kind == "audio" ? nil : .infinity, alignment: .topLeading)
        .background(.raised).clipShape(.rect(topLeadingRadius: 22, bottomLeadingRadius: file.kind == "audio" ? 22 : 0, bottomTrailingRadius: file.kind == "audio" ? 22 : 0, topTrailingRadius: 22))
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

// Each of these follows the finger by itself, so that a drag does not make the screens again at every step.

/// The end of a page that goes on when it is opened.
private struct Cut: ViewModifier {
    let more: Bool
    func body(content: Content) -> some View {
        if more {
            content
                .mask { VStack(spacing: 0) { Color.black; LinearGradient(colors: [.black, .clear], startPoint: .top, endPoint: .bottom).frame(height: 90) } }
                .overlay(alignment: .bottom) {
                    Image(systemName: "arrow.up.left.and.arrow.down.right").font(.body.weight(.semibold)).foregroundStyle(.text)
                        .frame(width: 44, height: 44).background(.raised, in: .circle).padding(.bottom, 8).accessibilityHidden(true)
                }
        } else { content }
    }
}
/// From its place on the whole screen to the one over a question.
private struct Rising: ViewModifier {
    let model: DeckModel
    let post: String
    let full: CGFloat
    let risen: CGFloat
    func body(content: Content) -> some View { content.offset(y: full + (risen - full) * model.seat(of: post).rise) }
}
private struct Leaving: ViewModifier {
    let model: DeckModel
    let post: String
    func body(content: Content) -> some View { content.opacity(1 - min(1, 2 * model.seat(of: post).rise)) }
}
private struct Coming: ViewModifier {
    let model: DeckModel
    let post: String
    func body(content: Content) -> some View { content.opacity(model.seat(of: post).rise) }
}
/// How much closer two fingers have brought a picture. It goes back when they let go.
@Observable final class Nearer {
    private(set) var scale: CGFloat = 1
    private(set) var anchor = UnitPoint.center
    private(set) var by = CGSize.zero
    /// How much of a long one has gone by on screen, also halfway.
    @ObservationIgnored var gone: CGFloat = 0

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
private struct Passing: ViewModifier, Animatable {
    var gone: CGFloat
    let travel: CGFloat
    let nearer: Nearer
    var animatableData: CGFloat {
        get { gone }
        set { gone = newValue }
    }
    func body(content: Content) -> some View {
        nearer.gone = gone
        return content.offset(y: -travel * gone)
    }
}
struct Seated: ViewModifier {
    let model: DeckModel
    let post: String
    func body(content: Content) -> some View {
        let seat = model.seat(of: post)
        content.offset(x: seat.x, y: seat.y)
            // One that is out of sight before and after does not cross the screen.
            .transaction(value: model.here) { if !model.moving.contains(post) { $0.animation = nil } }
    }
}
struct Level: ViewModifier {
    let model: DeckModel
    /// Nothing for the end.
    let card: String?
    func body(content: Content) -> some View { content.offset(y: card.map(model.level) ?? model.endLevel) }
}

/// Which one of what it is about is over a question.
struct Dots: View {
    let count: Int
    let at: Int
    var body: some View {
        HStack(spacing: 5) {
            ForEach(0..<count, id: \.self) { Capsule().fill($0 == at ? Color.text : .muted.opacity(0.5)).frame(width: $0 == at ? 18 : 6, height: 6) }
        }
        .frame(maxWidth: .infinity)
        .accessibilityHidden(true)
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
