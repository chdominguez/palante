import SwiftUI

struct DeckView: View {
    let model: DeckModel
    /// Inside the tutorial, without the way to the settings.
    var lesson: Lesson?
    var openSettings: () -> Void = {}
    @State var spots = Spots()
    @Namespace private var zoom
    @Environment(\.accessibilityReduceMotion) private var calm
    @Environment(\.scenePhase) private var phase
    @Environment(\.colorScheme) private var scheme

    /// For the tests, which cannot change the setting of the phone: -calm YES
    private static var still: Bool {
        #if DEBUG
        UserDefaults.standard.bool(forKey: "calm")
        #else
        false
        #endif
    }

    var body: some View {
        @Bindable var model = model
        GeometryReader { room in
            ZStack {
                Color.ink
                if model.ended { ending(Inside(room: room)).transition(.opacity) }
                ForEach(model.tiles) { tile in
                    TileView(tile: tile, model: model, insets: room.safeAreaInsets)
                        .modifier(Seated(model: model, post: tile.id))
                        .allowsHitTesting(tile.main)
                        .accessibilityHidden(!tile.main)
                        .transition(.identity)
                }
                ForEach(model.cards) { card in
                    let top = card.id == model.shown?.id
                    CardView(card: card, model: model, spots: spots, head: Spots.head, zoom: zoom, insets: room.safeAreaInsets)
                        .modifier(Inside(room: room))
                        .coordinateSpace(.named("card"))
                        .modifier(Level(model: model, card: card.id))
                        .allowsHitTesting(top)
                        .accessibilityHidden(!top)
                        .transition(.identity)
                }
                if model.pulls { DropView(model: model).frame(maxHeight: .infinity, alignment: .bottom).transition(.identity) }
            }
            .accessibilityScrollAction { edge in
                switch edge {
                case .bottom: model.forward()
                case .top: model.backward()
                case .leading: model.turn(by: -1)
                case .trailing: model.turn(by: 1)
                }
            }
            .frame(maxWidth: 560)
            .clipped()
            .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { spots.origin = $0.origin; spots.size = $0.size; model.stage = $0.size }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .contentShape(.rect)
            // With something on screen that is no question, the end under it takes no swipe.
            .gesture(CardPan(scrolls: { model.post == nil && spots.scrolls(model.shown.map(model.place), at: $0, down: $1) }, touched: touch, handle: pan))
            .onGeometryChange(for: CGSize.self) { $0.size } action: { model.size = $0 }
            .ignoresSafeArea()
        }
        .overlay(alignment: .top) {
            TopBar(model: model, spots: spots, openSettings: lesson == nil ? openSettings : nil).frame(maxWidth: 560).environment(\.colorScheme, pictured ? .dark : scheme)
                // A film has its title up there. They come back when it is paused.
                .opacity(watching ? 0 : 1).animation(.smooth(duration: 0.2), value: watching)
                .allowsHitTesting(!watching).accessibilityHidden(watching)
        }
        .overlay(alignment: .top) { ToastView(model: model, spots: spots).frame(maxWidth: 560) }
        .overlay { GuideLayer(model: model, lesson: lesson, spots: spots).frame(maxWidth: 560).ignoresSafeArea() }
        .background(.ink)
        .takes(model.deck?.canAttach == true && !model.teaching, corner: 44, model.take)
        // On a wide screen the clock is beside the card.
        .onChange(of: pictured && !model.covered && model.size.width <= 560, initial: true) { WhiteClock.show($1) }
        .sheet(item: $model.composer, onDismiss: model.closeComposer) { ComposerView(model: model, last: $0) }
        .sheet(item: $model.creating, onDismiss: { Task { await model.refresh() } }) { NewAgentView(box: $0, model: model) }
        .sheet(isPresented: $model.looking, onDismiss: { Task { await model.refresh() } }) { NowView(model: model) }
        .fullScreenCover(item: $model.details, onDismiss: model.closedDetails) { card in
            DetailView(title: card.question, thread: card.thread, files: card.files ?? [], teaching: model.teaching) { try await model.detail(card) }
                .opens(card.files ?? []) { try await model.service.file($0, of: card.id) }.navigationTransition(.zoom(sourceID: card.id, in: zoom))
        }
        .confirmationDialog(asking, isPresented: Binding { model.confirming != nil } set: { if !$0 { model.confirming = nil } }, titleVisibility: .visible) {
            if let lane = model.confirming { Button(label(lane)) { model.confirming = nil; Task { await model.push(lane) } } }
        }
        .environment(\.hears, Hears { model.sound(DeckModel.file, $0 != nil, loud: $0 == true) })
        .onChange(of: calm, initial: true) { model.calm = calm || Self.still }
        .task(id: phase) {
            guard phase == .active else { return model.voice.hush() }
            await model.refresh()
            if !model.loud { model.voice.resume() }
            while !Task.isCancelled { await model.follow() }
        }
        .onDisappear {
            model.voice.hush()
            WhiteClock.show(false)
        }
    }

    /// What is behind the buttons is dark, whatever the phone is in.
    private var pictured: Bool { model.main?.isPicture == true }
    /// A film that has the screen for itself, or anything that two fingers bring nearer.
    private var watching: Bool { model.pinched || model.post != nil && model.playing != nil }
    private var asking: String { model.confirming.map { "\(label($0))?" } ?? "" }
    private func label(_ lane: LaneID) -> String {
        switch lane {
        case .option(let i): model.option(i)?.label ?? ""
        case .next: model.shown.flatMap(model.half).map(model.goOn) ?? ""
        case .other: ""
        }
    }

    @ViewBuilder private func ending(_ inside: Inside) -> some View {
        if model.deck == nil {
            if let trouble = model.trouble { TroubleView(trouble: trouble, model: model, openSettings: openSettings).modifier(inside) }
            else { RamView(scene: .wait).frame(maxWidth: 180).accessibilityRepresentation { ProgressView() } }
        } else {
            EndView(model: model, spots: spots).modifier(inside).modifier(Level(model: model, card: nil))
        }
    }

    private func touch(_ at: CGPoint?) {
        spots.touched = at != nil
        model.touch(at.flatMap { spots.lane(of: model.shown.map(model.place), at: $0)?.0 })
    }
    private func pan(_ phase: CardPan.Phase) {
        switch phase {
        case .began(let vertical, let at):
            let lane = spots.lane(of: model.shown.map(model.place), at: at)
            width = lane?.1 ?? 0
            model.began(vertical: vertical, lane: lane?.0)
        case .moved(let by): model.moved(by, width: width)
        case .ended(let cancelled, let speed, let rested): model.ended(cancelled: cancelled, speed: speed, rested: rested)
        }
    }
    @State private var width: CGFloat = 0
}

/// As big as what is free of bars, and told so: the padding asks for the least it can be, and a card makes all its layouts to answer, at every change.
private struct Inside: ViewModifier {
    let room: GeometryProxy
    func body(content: Content) -> some View {
        let insets = room.safeAreaInsets
        content.frame(width: max(0, min(560 - insets.leading - insets.trailing, room.size.width)), height: room.size.height).safeAreaPadding(insets)
    }
}

/// The look of `symbolEffect(.pulse)`, drawn by the system: that one wakes the app for every frame.
private struct Hourglass: UIViewRepresentable {
    func makeUIView(context: Context) -> UIImageView {
        let view = UIImageView(image: UIImage(systemName: "hourglass"))
        view.preferredSymbolConfiguration = UIImage.SymbolConfiguration(textStyle: .callout).applying(UIImage.SymbolConfiguration(weight: .semibold))
        view.tintColor = .muted
        view.setContentHuggingPriority(.required, for: .horizontal)
        view.setContentHuggingPriority(.required, for: .vertical)
        let pulse = CABasicAnimation(keyPath: "opacity")
        pulse.fromValue = 1
        pulse.toValue = 0.3
        pulse.duration = 1
        pulse.autoreverses = true
        pulse.repeatCount = .infinity
        pulse.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
        pulse.isRemovedOnCompletion = false // the background would stop it
        pulse.preferredFrameRateRange = CAFrameRateRange(minimum: 10, maximum: 30, preferred: 30)
        view.layer.add(pulse, forKey: "pulse")
        return view
    }
    func updateUIView(_ view: UIImageView, context: Context) {}
}

private struct TopBar: View {
    let model: DeckModel
    let spots: Spots
    let openSettings: (() -> Void)?

    var body: some View {
        GlassEffectContainer(spacing: 10) {
            HStack(spacing: 10) {
                if let deck = model.deck {
                    HStack(spacing: 8) {
                        Image(systemName: "rectangle.stack.fill").foregroundStyle(.muted)
                        Text(deck.cards.count, format: .number).font(.title3).strong().monospacedDigit().contentTransition(.numericText())
                        if deck.waiting > 0 {
                            HStack(spacing: 4) {
                                Hourglass()
                                Text(deck.waiting, format: .number).monospacedDigit()
                            }
                            .foregroundStyle(.muted)
                        }
                    }
                    .foregroundStyle(.text)
                    .fixedSize() // the glass squeezes it and cuts the last number
                    .pill()
                    .animation(.snappy, value: deck.cards.count)
                    .contentShape(.capsule)
                    .onTapGesture { look() }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("Cards")
                    .accessibilityAddTraits(canLook ? .isButton : [])
                    .accessibilityAction { look() }
                    .accessibilityValue(deck.waiting > 0 ? deck.working == nil ? Text("\(deck.cards.count), \(deck.waiting) waiting for agents") : Text("\(deck.cards.count), \(deck.waiting) working") : Text(verbatim: "\(deck.cards.count)"))
                    .accessibilityIdentifier("count")
                }
                if let notice {
                    Label(notice, systemImage: "exclamationmark.triangle.fill").lineLimit(1).foregroundStyle(.caution).pill()
                }
                Spacer(minLength: 0)
                let create = openSettings != nil && model.deck?.canCreate == true
                if create { CreateButton(model: model) }
                if let deck = model.deck, deck.voice { VoiceButton(voice: model.voice, short: create || notice != nil).floating(.voice, in: spots) }
                if let openSettings { RoundButton(icon: "gearshape.fill", label: "Settings", action: openSettings).accessibilityIdentifier("settings") }
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 8)
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
    }

    /// Not in the tutorial, nor with a server that has no such list.
    private var canLook: Bool { openSettings != nil && model.deck?.working != nil }
    private func look() { if canLook { model.looking = true } }

    /// The deck stays readable without the server, so this is only a mark on it.
    private var notice: String? {
        guard let deck = model.deck else { return nil }
        if let trouble = model.trouble { return Say.trouble(trouble) }
        return deck.error.isEmpty ? nil : String(localized: "No agents")
    }
}

/// A tap opens the box to write, and holding it opens the box listening.
private struct CreateButton: View {
    let model: DeckModel
    @State private var pressed = false
    var body: some View {
        Image(systemName: "plus").font(.title3.weight(.semibold)).foregroundStyle(.ink).frame(width: 44, height: 44).background(.text, in: .circle)
            .opacity(pressed ? 0.7 : 1)
            .contentShape(.circle)
            .onTapGesture { model.create() }
            .onLongPressGesture(minimumDuration: 0.35) {
                guard model.deck?.voice == true else { return model.create() }
                Haptics.ready(risky: false)
                model.create(listening: true)
            } onPressingChanged: { pressed = $0 }
            .accessibilityElement()
            .accessibilityLabel("New agent").accessibilityAddTraits(.isButton)
            .accessibilityAction { model.create() }
            .accessibilityActions { if model.deck?.voice == true { Button("Dictate") { model.create(listening: true) } } }
            .accessibilityIdentifier("new")
    }
}

private struct VoiceButton: View {
    let voice: Voice
    let short: Bool
    var body: some View {
        Button(action: voice.toggle) {
            HStack(spacing: 8) {
                HStack(spacing: 2.5) {
                    ForEach([0.5, 0.9, 0.65, 1, 0.55], id: \.self) { share in
                        Capsule().frame(width: 2.5, height: 6 + 14 * share * (voice.listening ? voice.level : 0.45))
                    }
                }
                .frame(height: 20)
                .animation(.linear(duration: 0.08), value: voice.level)
                if !short { Text("Auto voice").lineLimit(1) }
            }
            .font(.callout).strong()
            .foregroundStyle(voice.listening ? .ink : .text)
            .padding(.horizontal, 16).frame(minHeight: 44)
            .contentShape(.capsule)
        }
        .buttonStyle(.plain)
        .glassEffect(voice.listening ? .regular.tint(.text).interactive() : .regular.interactive(), in: .capsule)
        .accessibilityLabel("Auto voice")
        .accessibilityAddTraits(voice.listening ? [.isToggle, .isSelected] : .isToggle)
        .accessibilityIdentifier("voice")
    }
}

private struct ToastView: View {
    let model: DeckModel
    let spots: Spots
    var body: some View {
        if let toast = model.toast {
            HStack(spacing: 14) {
                if let name = toast.running {
                    HStack(spacing: 6) {
                        Image(systemName: "checkmark")
                        Text(name).lineLimit(1).truncationMode(.middle)
                        Text("is running").lineLimit(1).fixedSize()
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityElement(children: .ignore).accessibilityLabel(toast.text).accessibilityIdentifier("running")
                } else { Text(toast.text).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading) }
                if let step = toast.step {
                    Button { Task { await model.back(step) } } label: {
                        HStack(spacing: 8) {
                            // The time left to change your mind.
                            TimelineView(.animation(minimumInterval: 1 / 30)) { now in
                                let left = max(0, toast.until.timeIntervalSince(now.date) / (model.deck?.undoSeconds ?? 5))
                                Circle().trim(from: 0, to: min(1, left)).stroke(style: .init(lineWidth: 3, lineCap: .round)).rotationEffect(.degrees(-90)).frame(width: 16, height: 16)
                            }
                            Text("Undo")
                        }
                        .foregroundStyle(.text).padding(.horizontal, 14).frame(minHeight: 44).background(.ink, in: .capsule)
                    }
                    .buttonStyle(.plain)
                    .floating(.undo, in: spots)
                    .accessibilityIdentifier("undo")
                }
            }
            .font(.callout).strong().foregroundStyle(.ink)
            .padding(.leading, 20).padding(.trailing, 7).padding(.vertical, 7).frame(minHeight: 58)
            .background(.text, in: .capsule)
            .shadow(color: .black.opacity(0.2), radius: 16, y: 6)
            .padding(.horizontal, 12).padding(.top, 2)
            .dynamicTypeSize(...DynamicTypeSize.accessibility1)
            .modifier(SwipeUp(calm: model.calm, done: model.hideToast))
            .id(toast.id)
            .transition(.move(edge: .top).combined(with: .opacity))
        }
    }
}

/// Follows the finger up, and goes back to its place after a short swipe.
private struct SwipeUp: ViewModifier {
    let calm: Bool
    let done: () -> Void
    @State private var lift: CGFloat = 0
    func body(content: Content) -> some View {
        content
            .offset(y: lift)
            .gesture(CardPan { phase in
                switch phase {
                case .began: break
                case .moved(let by): lift = min(0, by.height)
                case .ended(let cancelled, _, _):
                    if !cancelled, lift < -20 { done() }
                    // Also after it is done: the tutorial keeps the notice.
                    withAnimation(calm ? nil : .snappy) { lift = 0 }
                }
            })
            .accessibilityAction(.escape, done)
    }
}
