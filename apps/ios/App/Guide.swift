import SwiftUI

/// A gesture, and the piece it is made on.
nonisolated enum Cue: Hashable { case push(LaneID, far: Bool), pull(LaneID), tap(Spot), up, down }

extension DeckModel {
    /// How a step is done on what is on screen now. Nothing if there is no place for it.
    func cue(_ step: Lesson.Step, folded: Bool) -> Cue? {
        guard !busy, composer == nil, creating == nil, details == nil, confirming == nil, !voice.listening else { return nil }
        if step == .undo { return toast?.step == nil ? nil : .tap(.undo) }
        if step == .next { return post == nil ? nil : .up }
        guard let card = shown else { return nil }
        let options = card.picker ? [] : card.options
        switch step {
        case .push: return options.firstIndex { !$0.risky }.map { .push(.option($0), far: false) }
        case .risky: return options.firstIndex(where: \.risky).map { .push(.option($0), far: true) }
        case .ask: return card.canAsk && !options.isEmpty ? .pull(.option(0)) : nil
        case .later: return folded ? .tap(.later(card: card.id)) : .up
        case .back: return !canGoBack ? nil : folded ? .tap(.back(card: card.id)) : .down
        case .details: return .tap(.media(card: card.id))
        case .voice: return deck?.voice == true ? .tap(.voice) : nil
        case .undo, .next: return nil
        }
    }
}

/// The gestures left out with Skip. The deck shows each one once, the first time there is a place for it.
enum Skipped {
    static var steps: [Lesson.Step] {
        get { (UserDefaults.standard.array(forKey: "skipped") as? [Int] ?? []).compactMap(Lesson.Step.init(rawValue:)) }
        set { UserDefaults.standard.set(newValue.map(\.rawValue), forKey: "skipped") }
    }
    /// The rarest first: they may not come back soon.
    static let order: [Lesson.Step] = [.undo, .back, .risky, .push, .later, .ask, .details, .voice, .next]

    /// Leaving a repeated tutorial brings back nothing that was already known.
    static func leave(at step: Lesson.Step?, first: Bool) {
        let left = step.map { Array(Lesson.Step.allCases[$0.at...]) } ?? []
        steps = first ? left : steps.filter(left.contains)
    }
    static func forget(_ move: Move) { if !steps.isEmpty { steps.removeAll { $0.move == move } } }
}

/// What the guide needs to know of the deck. Read with Observations and not in a body: one more view on the same
/// state can make SwiftUI draw the others in the middle of a change, and leave them with what there was before.
private nonisolated struct Scene: Equatable {
    var card: String?
    var toast: UUID?
    var busy = true
    var cues: [Lesson.Step: Cue] = [:]
    var step: Lesson.Step?
    var misses = 0
}

/// Over the deck: the hand that does the gesture until your finger takes over.
struct GuideLayer: View {
    let model: DeckModel
    let lesson: Lesson?
    let spots: Spots
    @State private var scene = Scene()
    @State private var awake = false
    @State private var last: Cue?
    @State private var misses = 0
    /// Outside the tutorial: the skipped gesture on show, and the card that already had one.
    @State private var tip: Lesson.Step?
    @State private var tipped: String?
    @Environment(\.scenePhase) private var phase

    private struct Wake: Equatable { let cue: Cue?, touched: Bool, misses: Int }
    private struct Moment: Equatable { let card: String?, toast: UUID?, busy: Bool, active: Bool }

    private var cue: Cue? { (scene.step ?? tip).flatMap { scene.cues[$0] } }

    private func look() -> Scene {
        let folded = model.shown.map { spots.scrolling.contains($0.id) } ?? false
        var cues: [Lesson.Step: Cue] = [:]
        for step in Lesson.Step.allCases { cues[step] = model.cue(step, folded: folded) }
        return Scene(card: model.shown?.id ?? model.post?.id, toast: model.toast?.id, busy: model.busy, cues: cues, step: lesson?.praising == true ? nil : lesson?.step, misses: lesson?.misses ?? 0)
    }

    var body: some View {
        ZStack {
            if awake, let place = cue.flatMap({ Place($0, card: scene.card ?? "", spots: spots) }), CGRect(origin: .zero, size: spots.size).contains(place.start) {
                ZStack {
                    if lesson != nil { Spotlight(place: place) }
                    Pointer(place: place)
                }
                .id(misses)
                .transition(.opacity)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
        .task { for await now in Observations({ look() }) { scene = now } }
        .task(id: Wake(cue: cue, touched: spots.touched, misses: scene.misses)) { await wake() }
        .onChange(of: Moment(card: scene.card, toast: scene.toast, busy: scene.busy, active: phase == .active), initial: true) { offer() }
        .onChange(of: spots.touched) { if spots.touched { learnt() } }
        .task(id: tip) {
            guard tip != nil else { return }
            try? await Task.sleep(for: .seconds(Pointer.cycle * 2))
            if !Task.isCancelled { learnt() }
        }
        .onAppear { if lesson == nil { model.did = Skipped.forget } }
    }

    /// At once for a new gesture or after a wrong one. After a touch it waits, in case the finger comes back.
    private func wake() async {
        guard let cue, !spots.touched else { return withAnimation(.easeOut(duration: 0.12)) { awake = false } }
        if cue == last, misses == scene.misses {
            try? await Task.sleep(for: .seconds(1.2))
            if Task.isCancelled { return }
        }
        last = cue
        misses = scene.misses
        switch cue {
        case .push(let lane, _), .pull(let lane): seek(.lane(lane, card: scene.card ?? ""))
        case .tap(let spot): seek(spot)
        case .up, .down: break
        }
        withAnimation(.easeOut(duration: 0.2)) { awake = true }
    }
    private func seek(_ spot: Spot) { spots.seek = .init(spot: spot, turn: (spots.seek?.turn ?? 0) + 1) }

    /// One for each card, and Undo while it lasts.
    private func offer() {
        // What covers the app, like the question about alerts, covers the hand too: another time.
        guard phase == .active else { tip = nil; tipped = nil; return }
        guard lesson == nil, tip == nil, !scene.busy, !UIAccessibility.isVoiceOverRunning else { return }
        let left = Skipped.steps
        guard !left.isEmpty, let step = Skipped.order.first(where: { left.contains($0) && scene.cues[$0] != nil }) else { return }
        if step != .undo {
            guard tipped != scene.card else { return }
            tipped = scene.card
        }
        tip = step
    }
    private func learnt() {
        guard let tip else { return }
        Skipped.forget(tip.move)
        self.tip = nil
    }
}

/// Where a gesture starts, how far it goes and the piece it moves.
nonisolated struct Place: Equatable {
    var start: CGPoint
    var move = CGSize.zero
    var target: CGRect
    var radius: CGFloat = 26
    /// Between the buttons over the card and its text.
    private static let top: CGFloat = 60

    @MainActor init?(_ cue: Cue, card: String, spots: Spots) {
        switch cue {
        case .push(let lane, let far):
            guard let frame = spots.frames[.lane(lane, card: card)] else { return nil }
            self = Place(lane: frame, far: far)
        case .pull(let lane):
            guard let frame = spots.frames[.lane(lane, card: card)] else { return nil }
            // From the edge and just far enough, not to cover the answer it is about.
            start = CGPoint(x: frame.maxX - 26, y: frame.midY)
            move.width = -(Reach.away + 16)
            target = frame.insetBy(dx: -4, dy: -4)
        case .tap(let spot):
            guard let frame = spots.frames[spot] else { return nil }
            if case .media = spot, frame.minY < Spots.head {
                target = CGRect(x: frame.minX + 10, y: Self.top, width: frame.width - 20, height: frame.maxY - Self.top)
                start = CGPoint(x: target.midX, y: target.midY)
            } else {
                target = frame.insetBy(dx: -5, dy: -5)
                radius = target.height / 2
                // Low, not to cover the name of the button.
                start = CGPoint(x: frame.midX, y: frame.maxY - 6)
            }
        case .up, .down:
            target = CGRect(x: 6, y: Self.top, width: spots.size.width - 12, height: spots.size.height - Self.top - 6)
            radius = 32
            // Over the lanes, and never shorter than a swipe.
            let low = (spots.frames[.lane(.option(0), card: card)]?.minY ?? spots.size.height * 0.6) - 24
            let far = min(190, max(Reach.away + 24, low - Self.top - 24))
            start = CGPoint(x: spots.size.width * 0.6, y: cue == .up ? low : low - far)
            move.height = cue == .up ? -far : far
        }
    }

    init(tap: CGPoint) { start = tap; target = .zero }

    /// Along a lane, from its knob.
    init(lane frame: CGRect, far: Bool = false) {
        start = CGPoint(x: frame.minX + min(frame.height, 100) / 2, y: frame.midY)
        move.width = (frame.width - Reach.knob) * (far ? 1 : 0.75)
        target = frame.insetBy(dx: -4, dy: -4)
    }
}

/// The piece stands out; the rest steps back.
private struct Spotlight: View {
    let place: Place
    var body: some View {
        Color.ink.opacity(0.65)
            // A whole card is full of text: it dims a little too, or the arrow gets lost in it.
            .overlay { shape.fill(.black.opacity(place.move.height == 0 ? 1 : 0.4)).blendMode(.destinationOut).frame(width: place.target.width, height: place.target.height).position(x: place.target.midX, y: place.target.midY) }
            .compositingGroup()
            .overlay { shape.strokeBorder(.text, lineWidth: 3).frame(width: place.target.width, height: place.target.height).position(x: place.target.midX, y: place.target.midY) }
    }
    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: place.radius) }
}

/// A hand that does the gesture over and over, and an arrow with its way and its length.
struct Pointer: View {
    static let cycle = 2.2
    let place: Place
    @Environment(\.accessibilityReduceMotion) private var calm

    private struct Pose { var way = 0.0; var press = 0.0; var seen = 1.0 }
    private var still: Bool { place.move == .zero }
    private var tint: Color { place.move.width < 0 ? .muted : .go }

    var body: some View {
        ZStack {
            if !still {
                Arrow(place: place).stroke(.ink, style: .init(lineWidth: 15, lineCap: .round, lineJoin: .round))
                Arrow(place: place).stroke(.text, style: .init(lineWidth: 7, lineCap: .round, lineJoin: .round))
            }
            if calm { hand(Pose(press: 1)) } else {
                KeyframeAnimator(initialValue: Pose(), repeating: true) { hand($0) } keyframes: { _ in
                    KeyframeTrack(\.press) {
                        LinearKeyframe(0, duration: 0.3)
                        CubicKeyframe(1, duration: 0.15)
                        LinearKeyframe(1, duration: still ? 0.45 : 1.25)
                        CubicKeyframe(0, duration: 0.2)
                        LinearKeyframe(0, duration: still ? 1.1 : 0.3)
                    }
                    KeyframeTrack(\.way) {
                        LinearKeyframe(0, duration: 0.45)
                        CubicKeyframe(1, duration: 0.95)
                        LinearKeyframe(1, duration: 0.5)
                        MoveKeyframe(0)
                        LinearKeyframe(0, duration: 0.3)
                    }
                    KeyframeTrack(\.seen) {
                        LinearKeyframe(1, duration: 1.75)
                        LinearKeyframe(still ? 1 : 0, duration: 0.15)
                        LinearKeyframe(1, duration: 0.3)
                    }
                }
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private func hand(_ pose: Pose) -> some View {
        let gone = CGSize(width: place.move.width * pose.way, height: place.move.height * pose.way)
        let tip = CGPoint(x: place.start.x + gone.width, y: place.start.y + gone.height)
        return ZStack {
            // The lane the finger has already painted: green is an answer, the other way is a question.
            Capsule().fill(tint.opacity(0.4)).frame(width: 44 + abs(gone.width), height: 44)
                .position(x: place.start.x + gone.width / 2, y: place.start.y)
                .opacity(place.move.width == 0 ? 0 : pose.press)
            Circle().fill(tint.opacity(0.55)).overlay { Circle().strokeBorder(.text, lineWidth: 3) }.frame(width: 44, height: 44)
                .scaleEffect(1.7 - 0.7 * pose.press).opacity(pose.press).position(tip)
            Image(systemName: "hand.point.up.fill").resizable().scaledToFit().frame(width: Self.size.width, height: Self.size.height)
                .foregroundStyle(.text)
                .shadow(color: .ink, radius: 0, x: 2.5).shadow(color: .ink, radius: 0, x: -2.5)
                .shadow(color: .ink, radius: 0, y: 2.5).shadow(color: .ink, radius: 0, y: -2.5)
                .shadow(color: .black.opacity(0.3), radius: 6, y: 3)
                .scaleEffect(1.18 - 0.18 * pose.press, anchor: Self.finger)
                .position(x: tip.x + Self.size.width * (0.5 - Self.finger.x), y: tip.y + Self.size.height * (0.5 - Self.finger.y))
        }
        .opacity(pose.seen)
    }
    private static let size = CGSize(width: 54, height: 68)
    /// Where the fingertip is in the symbol.
    private static let finger = UnitPoint(x: 0.37, y: 0.08)
}

/// Beside the path of the finger, where the hand does not cover it: on the edge of a lane, which has no text, or at the right of the card.
private nonisolated struct Arrow: Shape {
    let place: Place
    func path(in _: CGRect) -> Path {
        let across = place.move.width != 0
        let from = across ? CGPoint(x: place.start.x, y: place.target.minY) : CGPoint(x: place.target.maxX - 34, y: place.start.y)
        let to = CGPoint(x: from.x + place.move.width, y: from.y + place.move.height)
        let back: CGFloat = (across ? place.move.width : place.move.height) > 0 ? -14 : 14
        return Path { path in
            path.move(to: from)
            path.addLine(to: to)
            path.move(to: across ? CGPoint(x: to.x + back, y: to.y - 13) : CGPoint(x: to.x - 13, y: to.y + back))
            path.addLine(to: to)
            path.addLine(to: across ? CGPoint(x: to.x + back, y: to.y + 13) : CGPoint(x: to.x + 13, y: to.y + back))
        }
    }
}

extension View {
    /// The hand on a lane that is not in the deck.
    func pointed(_ on: Bool) -> some View {
        overlay { if on { GeometryReader { Pointer(place: Place(lane: CGRect(origin: .zero, size: $0.size))) } } }
    }
}
