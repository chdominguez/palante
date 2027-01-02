import SwiftUI

/// One answer. The knob goes with the finger and paints the lane; pulled the other way it uncovers the question.
struct LaneView: View {
    enum Look { case option, other, send }
    /// What changes while a finger is on it.
    struct Push {
        /// Points the knob is from its place. Right is an answer, left a question.
        var push: CGFloat = 0
        /// How fast it goes, -1 to 1.
        var swell: CGFloat = 0
        /// How much of its moment at the end a risky one has been held, 0 to 1.
        var hold: CGFloat = 0
        /// A finger is on it.
        var held = false
        var ready = false
        /// At its end, and answered.
        var sent = false
        /// Pushed a good way and not sent.
        var returned = false
        var nudges = 0
    }

    let label: String
    var sub: String?
    var look = Look.option
    var risky = false
    var star = false
    /// Words that were heard and wait here.
    var said = false
    /// They were written, not heard.
    var typed = false
    /// A box to mark, one of several.
    var tick = false
    var chosen = false
    var lines: Int? = 2
    /// How many lines of what it means.
    var subs = 2
    /// What it looks like, at its end.
    var picture: MiniPicture?
    /// Read by what is drawn over the lane, and not here: a card measures itself again in all its sizes when one of its parts could change its own.
    let now: () -> Push

    @State private var width: CGFloat = 340
    /// How wide its words are, and the room they have.
    @State private var words: CGFloat = 0
    @State private var room: CGFloat = 0
    @ScaledMetric(relativeTo: .title3) private var scaled = 44
    /// The words need the room more than it does.
    private var knob: CGFloat { min(scaled, 64) }

    var body: some View {
        LaneWords(lane: self, knob: knob, wide: { words = $0 }, room: { room = $0 })
            .hidden()
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .overlay { LaneNow(lane: self, width: width, words: words, room: room, knob: knob) }
            // It goes with its card as one piece: inside, nothing takes part in the flight.
            .geometryGroup()
    }
}

/// The words of a lane and its marks: all that takes room in it.
private struct LaneWords: View {
    static let gap: CGFloat = 7
    let lane: LaneView
    let knob: CGFloat
    var ink = Color.text
    var soft = Color.muted
    var slide: CGFloat = 0
    var marks = 1.0
    var wide: ((CGFloat) -> Void)?
    var room: ((CGFloat) -> Void)?
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        // With the largest text the marks go under the words, or no word would fit.
        let row = size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 12))
        row {
            VStack(alignment: .leading, spacing: 1) {
                Text(lane.label).font(.title3).strong().foregroundStyle(ink).lineLimit(lane.said ? 4 : lane.lines).minimumScaleFactor(0.85)
                if let sub = lane.sub, !sub.isEmpty { Text(sub).font(.subheadline).foregroundStyle(soft).lineLimit(lane.subs) }
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { wide?($0) }
            .frame(maxWidth: .infinity, alignment: .leading)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { room?($0) }
            .offset(x: slide)
            if lane.risky || lane.star || (lane.chosen && !lane.tick) {
                HStack(spacing: 12) {
                    if lane.risky { Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(soft == .muted ? .caution : soft) }
                    if lane.chosen, !lane.tick { Image(systemName: "checkmark").strong().foregroundStyle(soft == .muted ? .goText : soft) }
                    if lane.star { Image(systemName: "star.fill").foregroundStyle(soft == .muted ? .goText : soft) }
                }
                .opacity(marks)
            }
            if let picture = lane.picture { picture.frame(width: MiniPicture.size.width, height: MiniPicture.size.height).clipShape(.rect(cornerRadius: 15)).padding(.trailing, Self.gap - 18).opacity(marks) }
        }
        .padding(.leading, Self.gap + knob + 14)
        .padding(.trailing, 18)
        .padding(.vertical, Self.gap)
        .frame(minHeight: knob + Self.gap * 2)
    }
}

/// The only thing that is made again while the finger moves.
private struct LaneNow: View {
    let lane: LaneView
    let width: CGFloat, words: CGFloat, room: CGFloat, knob: CGFloat
    var body: some View { LaneDrawing(lane: lane, now: lane.now(), width: width, words: words, room: room, knob: knob) }
}

private struct LaneDrawing: View {
    let lane: LaneView
    let now: LaneView.Push
    let width: CGFloat, words: CGFloat, room: CGFloat, knob: CGFloat
    private var push: CGFloat { now.push }
    private var ready: Bool { now.ready }
    private var sent: Bool { now.sent }
    private var risky: Bool { lane.risky }
    private var said: Bool { lane.said }
    private var tick: Bool { lane.tick }
    private var chosen: Bool { lane.chosen }
    private var look: LaneView.Look { lane.look }
    @Environment(\.accessibilityReduceMotion) private var calm
    private var gap: CGFloat { LaneWords.gap }
    private var end: CGFloat { max(0, width - knob - gap * 2) }
    private var shape: RoundedRectangle { .rect(cornerRadius: gap + 15) }
    /// Letting go answers, or it already did.
    private var on: Bool { sent || (ready && push > 0) }

    /// Where the words start, and how far the knob can take them before it.
    private var start: CGFloat { gap + knob + 14 }
    private var spare: CGFloat { max(0, room - words) }
    /// The knob pushes the words, and when they fit behind it they go there at once: they are never left cut in half.
    /// Long ones have no room before it, and go behind sooner.
    private var passed: Bool { sent || push > min(words + 24, max(24, spare)) }

    /// What the lane looks like in one frame. Everything that moves is a number here, so nothing goes at its own pace.
    private struct Pose {
        /// Where the knob is, to the right, and what it has uncovered to the left.
        var x: CGFloat, pull: CGFloat
        /// Coming back it goes past its place, and there is a wall.
        var dent: CGFloat
        var swell: CGFloat
        /// How much the end has caught the knob, and a finger holds it. They go a little past 1.
        var caught: CGFloat, held: CGFloat
        /// The blow against the end, and the light that comes back from it.
        var hit: Hit
        /// How much the words have gone from before the knob to behind it, and where they are.
        var behind: CGFloat, slide: CGFloat
        var hold: CGFloat
        var flood: CGFloat { min(1, max(0, caught)) }
    }
    private struct Hit { var blow = 0.0, light = 0.0 }

    var body: some View {
        KeyframeAnimator(initialValue: Hit(), trigger: sent) { hit in
            Moving(at: AnimatablePair(now.push, now.swell)) { at in
                Moving(at: on ? 1 : 0) { (caught: CGFloat) in
                    Moving(at: now.held && !calm ? 1 : 0) { (held: CGFloat) in
                        Moving(at: passed ? 1 : 0) { (behind: CGFloat) in
                            Moving(at: now.hold) { lane(pose(at.first, at.second, caught, held, hit, behind, $0)).transaction { $0.animation = nil } }
                        }
                        .animation(.smooth(duration: 0.16), value: passed)
                    }
                    .animation(.spring(duration: 0.2, bounce: 0.4), value: now.held)
                }
                .animation(calm ? .smooth(duration: 0.15) : .spring(duration: 0.26, bounce: 0.35), value: on)
            }
        } keyframes: { _ in
            let on = sent && !calm
            KeyframeTrack(\.blow) {
                CubicKeyframe(on ? 1 : 0, duration: Hand.blow)
                SpringKeyframe(0, duration: 0.4, spring: .init(duration: 0.28, bounce: 0.5))
            }
            KeyframeTrack(\.light) {
                LinearKeyframe(on ? 1 : 0, duration: 0.2)
                MoveKeyframe(0)
            }
        }
        .keyframeAnimator(initialValue: 0.0, trigger: now.nudges) { view, x in view.offset(x: x) } keyframes: { _ in
            SpringKeyframe(calm ? 0 : 16, duration: 0.12)
            SpringKeyframe(0, duration: 0.3, spring: .bouncy)
        }
        // Once the knob is back, or it would be over it.
        .overlay(alignment: .trailing) {
            ZStack { if now.returned { unsent } }.animation(.smooth(duration: 0.15).delay(now.returned ? 0.2 : 0), value: now.returned)
        }
    }

    private func pose(_ at: CGFloat, _ swell: CGFloat, _ caught: CGFloat, _ held: CGFloat, _ hit: Hit, _ behind: CGFloat, _ hold: CGFloat) -> Pose {
        let free = sent ? end : min(end, max(0, at))
        // A risky one is caught whole: it took long enough to get there.
        let x = free + (end - free) * (risky ? 1 : 0.35) * caught * (free > 0 ? 1 : 0)
        let pull = push < 0 ? max(0, -at) : 0, ahead = min(free, spare)
        return Pose(x: min(end, x), pull: pull, dent: push < 0 ? 0 : max(0, -at), swell: swell, caught: caught, held: held, hit: hit,
                    behind: behind, slide: ahead + (gap + 11 - start - ahead) * behind, hold: hold)
    }

    private func lane(_ now: Pose) -> some View {
        content(ink: said ? .ink : look == .other ? .muted : .text, soft: .muted, now)
            .background(said ? Color.text : Color.card)
            .overlay { if now.x > 0 { painted(now) } }
            .overlay(alignment: .trailing) { if now.pull > 0 { question(now.pull) } }
            .overlay(alignment: .leading) { handle(now) }
            .clipShape(shape)
            .overlay { shape.strokeBorder(.line) }
            .offset(x: now.hit.blow * 7)
    }

    private func content(ink: Color, soft: Color, _ now: Pose) -> some View {
        // The knob comes to rest where the marks are.
        LaneWords(lane: lane, knob: knob, ink: ink, soft: soft, slide: now.slide, marks: 1 - now.flood).fixedSize(horizontal: false, vertical: true).offset(x: -now.pull)
    }

    /// The same lane in the colour of the answer, uncovered as far as the knob goes, and whole once it is caught.
    private func painted(_ now: Pose) -> some View {
        let front = now.x + knob + gap * 2
        return content(ink: .onGo, soft: .onGo, now)
            .background { if now.hit.light > 0 { light(now.hit.light) } }
            // A risky one turns green from its start while it is held, and is not sent before that is done.
            .background(alignment: .leading) { if risky { Color.go.frame(width: front * max(now.hold, now.flood)) } }
            .background(risky && !sent && now.hold < 1 ? Color.cautionFill.mix(with: .go, by: now.flood) : .go)
            .clipShape(Front(at: front + (width + 40 - front) * now.flood, swell: now.swell))
            .opacity(min(1, now.x / 10))
            .accessibilityHidden(true)
    }

    @ViewBuilder private func handle(_ now: Pose) -> some View {
        let long = 1 + 0.26 * abs(now.swell), dent = min(0.3, now.dent / 30), blow = now.hit.blow * 0.26
        Group { if tick { mark(now) } else { grip(now) } }
            .scaleEffect(1 + 0.06 * now.held + 0.08 * now.caught)
            .scaleEffect(x: long, y: 2 - long * 0.6 - 0.4)
            .scaleEffect(x: 1 - blow, y: 1 + blow * 0.5, anchor: .trailing)
            .scaleEffect(x: 1 - dent, y: 1 + dent * 0.4, anchor: .leading)
            .offset(x: now.x - now.pull)
            .padding(.leading, gap)
    }

    private func mark(_ now: Pose) -> some View {
        Image(systemName: "checkmark")
            .font(.callout.weight(.bold)).foregroundStyle(.onGo).opacity(chosen ? 1 : 0)
            .frame(width: knob * 0.64, height: knob * 0.64)
            .background(chosen ? Color.go : .clear, in: .rect(cornerRadius: 9))
            .overlay { if !chosen { RoundedRectangle(cornerRadius: 9).strokeBorder(now.x > 0 ? Color.onGo : .muted, lineWidth: 2) } }
            .frame(width: knob, height: knob)
    }

    private func grip(_ now: Pose) -> some View {
        let bright = look == .other && !said, moved = min(1, now.x / 10)
        return ZStack {
            Image(systemName: look == .other ? (said && !lane.typed ? "mic.fill" : "pencil") : "chevron.right.2")
                .offset(x: 16 * now.flood).opacity(1 - now.flood * 1.6)
            Image(systemName: "checkmark").scaleEffect(0.3 + 0.7 * max(0, now.caught)).opacity(now.flood)
        }
        .font(.body.weight(.bold))
        .foregroundStyle((bright || said ? Color.ink : .text).mix(with: risky && !on ? .cautionFill : .go, by: moved))
        .frame(width: knob, height: knob)
        .background((said ? Color.clear : bright ? .text : .knob).mix(with: .onGo, by: moved), in: .rect(cornerRadius: 15))
    }

    private var unsent: some View {
        Text("Not sent").font(.callout).strong().foregroundStyle(.onGo).lineLimit(1)
            .padding(.horizontal, 12).frame(minHeight: 32)
            .background(.cautionFill, in: .capsule)
            .padding(.trailing, 11)
            .accessibilityHidden(true)
    }

    private func light(_ way: CGFloat) -> some View {
        LinearGradient(colors: [.white.opacity(0), .white.opacity(0.5), .white.opacity(0)], startPoint: .leading, endPoint: .trailing)
            .frame(width: 120)
            .offset(x: (width / 2 + 60) * (1 - 2 * way))
            .opacity(1 - way * way)
    }

    private func question(_ pull: CGFloat) -> some View {
        Image(systemName: "questionmark.bubble.fill")
            .font(.title2)
            .foregroundStyle(.ink.opacity(ready ? 1 : 0.55))
            .scaleEffect(ready && pull > 0 ? 1.15 : 1)
            .animation(.bouncy(duration: 0.2), value: ready)
            .frame(width: pull)
            .frame(maxHeight: .infinity)
            .background(.text)
            .clipped()
            .accessibilityHidden(true)
    }
}

/// Draws its content with the values of each frame of an animation, and not only the ones it goes to.
private struct Moving<Value: VectorArithmetic, Content: View>: View, Animatable {
    var at: Value
    @ViewBuilder let content: (Value) -> Content
    var animatableData: Value { get { at } set { at = newValue } }
    var body: some View { content(at) }
}

/// The edge of the paint: round around the knob, longer the faster it goes, and hollow on the way back.
private nonisolated struct Front: Shape {
    let at: CGFloat
    let swell: CGFloat
    func path(in box: CGRect) -> Path {
        let mid = box.height / 2, tip = at + 12 * swell, edge = at - 18 - 34 * swell
        return Path { path in
            path.move(to: .zero)
            path.addLine(to: CGPoint(x: edge, y: 0))
            path.addCurve(to: CGPoint(x: tip, y: mid), control1: CGPoint(x: edge + (tip - edge) * 0.6, y: 0), control2: CGPoint(x: tip, y: mid * 0.35))
            path.addCurve(to: CGPoint(x: edge, y: box.height), control1: CGPoint(x: tip, y: mid * 1.65), control2: CGPoint(x: edge + (tip - edge) * 0.6, y: box.height))
            path.addLine(to: CGPoint(x: 0, y: box.height))
        }
    }
}
