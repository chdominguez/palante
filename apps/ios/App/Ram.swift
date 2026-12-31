import SwiftUI

/// The ram of the icon, for the moments without a card.
struct RamView: View {
    let scene: RamScene
    @State private var start = Date.now
    @State private var seen = false
    @State private var late = false
    @Environment(\.accessibilityReduceMotion) private var calm
    @Environment(\.scenePhase) private var phase

    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 30, paused: calm || !seen || phase != .active)) { now in
            Canvas { context, size in
                scene.draw(calm ? scene.still : now.date.timeIntervalSince(start), in: context, size: size)
            }
        }
        .aspectRatio(RamScene.size, contentMode: .fit)
        .onAppear { seen = true }
        .onDisappear { seen = false }
        // A short wait shows nothing, rather than a ram that comes and goes.
        .opacity(scene == .wait && !late ? 0 : 1)
        .task {
            try? await Task.sleep(for: .seconds(0.6))
            withAnimation(.easeOut(duration: 0.25)) { late = true }
        }
        .accessibilityHidden(true)
    }
}

/// Each scene is a function of the time alone, and ends as it begins.
/// The units are the ones of the drawings: the ram is about 800 wide and stands at `ground`.
enum RamScene: CaseIterable {
    case welcome, clear, offline, unreachable, wait

    static let size = CGSize(width: 1200, height: 1000)
    private static let ground = 895.0

    var length: Double {
        switch self {
        case .welcome: 5.2
        case .clear: 6.4
        case .offline: 7.6
        case .unreachable: 6.8
        case .wait: 4.4
        }
    }
    /// The moment to show when nothing may move.
    var still: Double {
        switch self {
        case .welcome: 2.8
        case .clear, .wait: 0
        case .offline: 2.2
        case .unreachable: 3.1
        }
    }

    func draw(_ time: Double, in context: GraphicsContext, size: CGSize) {
        let scale = min(size.width / Self.size.width, size.height / Self.size.height)
        let world = CGAffineTransform(translationX: size.width / 2, y: size.height / 2).scaled(scale).moved(-475, -515)
        let t = time.truncatingRemainder(dividingBy: length)
        switch self {
        case .welcome: welcome(t, context, world)
        case .clear: clear(t, context, world.moved(0, 70))
        case .offline: offline(t, context, world)
        case .unreachable: unreachable(t, context, world.moved(475, Self.ground).scaled(0.9).moved(-662, -Self.ground))
        case .wait: wait(t, context, world)
        }
    }

    // MARK: The scenes

    /// Paws the ground, lowers the head and charges. The ground is what moves, so it never leaves.
    private func welcome(_ t: Double, _ g: GraphicsContext, _ w: CGAffineTransform) {
        let go = hold(t, 2.05, 2.3, 3.55, 3.85), low = hold(t, 0.95, 1.35, 3.55, 4.15)
        let back = hold(t, 1.75, 2.05, 2.08, 2.3), brake = hold(t, 3.5, 3.72, 3.85, 4.3)
        let turns = 5 * ease(t, 2.05, 3.85)
        var feet = Self.gallop(turns, 96 * go, 66 * go)
        for start in [1.0, 1.4] where t > start && t < start + 0.42 {
            let up = pulse(t, start, start + 0.34), sweep = ease(t, start, start + 0.34) - ease(t, start + 0.3, start + 0.42)
            feet[0].x += 30 * up - 55 * sweep
            feet[0].y -= 52 * up
        }
        for i in feet.indices { feet[i].x += 34 * brake }
        var pose = Pose(feet: feet)
        pose.x = 62 * go - 46 * back - 6 * brake
        pose.y = 10 * low + 20 * back + go * (12 * wave(2 * turns) - 14) + 14 * brake
        pose.pitch = 3 * low + 2 * back + go * 4 * wave(turns + 0.1) - 7 * brake
        pose.nod = 36 * low + go * 3 * wave(turns) - 6 * brake
        pose.reach = 8 * go
        pose.tail = 14 * go * wave(turns + 0.3) - 10 * low + 10 * pulse(t, 4.5, 4.8)
        pose.shut = blinks(t, 0.35, 4.55)
        ground(g, w, run: turns * 420)
        for at in [1.17, 1.57] { dust(t - at, 560, g, w) }
        for at in [2.12, 2.45, 2.8, 3.15] { dust(t - at, 252, g, w) }
        for at in [3.58, 3.72] { dust(t - at, 640, ahead: true, g, w) }
        if go > 0.5 {
            for (y, long, late) in [(455.0, 80.0, 0.0), (560, 110, 0.35), (665, 70, 0.7)] {
                let k = (turns + late).truncatingRemainder(dividingBy: 1), x = 74 - 90 * k
                if k < 0.75 { stroke(Path { $0.move(to: CGPoint(x: x - long * go, y: y)); $0.addLine(to: CGPoint(x: x, y: y)) }, 9, .ramHorn, g, w) }
            }
        }
        ram(pose, g, w)
    }

    /// Lies down, breathes, opens an eye for a while and flicks the ear.
    private func clear(_ t: Double, _ g: GraphicsContext, _ w: CGAffineTransform) {
        let breath = (wave(t / 3.2 - 0.25) + 1) / 2, awake = hold(t, 2.55, 2.7, 4.6, 4.75)
        let wag = [0.5, 0.94, 4.95].reduce(0) { $0 + pulse(t, $1, $1 + 0.22) - pulse(t, $1 + 0.22, $1 + 0.44) }
        let flick = [1.5, 1.74, 3.1, 5.6].reduce(0) { $0 + pulse(t, $1, $1 + 0.2) }
        ground(g, w.moved(0, -78))
        let body = w.scaled(1 + 0.006 * breath, 1 + 0.024 * breath, at: CGPoint(x: 430, y: 815))
        fill(RamParts.lieTail, .ramSkin, g, body.turned(13 * wag, at: CGPoint(x: 130, y: 640)))
        fill(RamParts.lie, .ramSkin, g, body)
        fill(RamParts.lieLines, .ramHorn, g, body)
        let neck = w.moved(0, -11 * breath).turned(1.6 * breath - 1 - 3 * hold(t, 2.6, 3, 4.3, 4.9), at: CGPoint(x: 560, y: 640))
        throat(body, CGPoint(x: 700, y: 612), neck, CGPoint(x: 698, y: 560), 100, g)
        head(awake < 0.5 ? .happy : .open(shut: max(1 - awake, blinks(t, 3.45, 3.8))), ear: 38 * flick - 34, g, neck.moved(331, 100).scaled(0.626))
    }

    /// Looks to one side, to you and to the other side. The second half is the first one in a mirror.
    private func offline(_ t: Double, _ g: GraphicsContext, _ w: CGAffineTransform) {
        let h = t.truncatingRemainder(dividingBy: length / 2), up = hold(h, 0.2, 0.5, 1.1, 1.35)
        var pose = Pose()
        pose.y = 7 * pulse(h, 1.3, 1.65) + 12 * (pulse(h, 1.75, 2.1) + pulse(h, 2.95, 3.3)) - 3 * up
        pose.nod = -10 * up
        pose.reach = 6 * up
        pose.facing = hold(h, 1.3, 1.55, 3.45, 3.7)
        pose.turn = hold(h, 1.75, 2.05, 2.95, 3.25)
        pose.shut = blinks(h, 0.8, 1.82, 2.7)
        pose.ears = (28 * pulse(h, 2.12, 2.35), 28 * pulse(h, 2.4, 2.63))
        pose.tail = 12 * wave(2 * h) * hold(h, 0.4, 0.6, 1, 1.2)
        pose.feet[0].y = -34 * (pulse(h, 0.5, 0.75) + pulse(h, 0.75, 1))
        ground(g, w)
        // It changes sides while it stands facing you, when both are the same.
        let side = (h < 2.8 ? 1.0 : -1) * (t < length / 2 ? 1 : -1)
        ram(pose, g, w.scaled(side, 1, at: CGPoint(x: 475, y: 0)))
    }

    /// Butts a server that does not move, and sits there seeing spirals.
    private func unreachable(_ t: Double, _ g: GraphicsContext, _ w: CGAffineTransform) {
        let hit = 1.42, off = 1.54, sit = 1.88, up = 5.2, wall = 1060.0
        ground(g, w, from: -25, to: 1300)
        block(lit: (t * 7 / length).truncatingRemainder(dividingBy: 1) < 0.5, g, w.moved(wall, 0))
        if t >= sit, t < up {
            let s = t - sit, daze = hold(t, sit, sit + 0.25, 4.55, 4.8), land = pulse(t, sit, sit + 0.3)
            let body = w.moved(-5, Self.ground).scaled(0.774 * (1 + 0.07 * land), 0.774 * (1 - 0.09 * land)).moved(0, -888)
            fill(RamParts.sit, .ramSkin, g, body)
            fill(RamParts.sitLines, .ramHorn, g, body)
            fill(RamParts.sitHooves, .ramHorn, g, body)
            let shake = pulse(t, 4.65, 5.15) * wave(5 * (t - 4.65))
            let neck = body.turned(7 * daze * wave(s / 1.5) + 9 * shake, at: CGPoint(x: 420, y: 560))
            throat(body, CGPoint(x: 603, y: 600), neck, CGPoint(x: 603, y: 520), 100, g)
            head(t < 4.7 ? .dizzy(turn: 360 * s / 1.1) : .open(shut: blinks(t, 4.82)), g, neck.moved(207, 40).scaled(0.646))
            if daze > 0 {
                for i in 0..<3 {
                    let a = s / 1.7 + Double(i) / 3, near = wave(a)
                    stroke(Self.spiral, 9, near > 0 ? .ramHorn : .ramFar, g, body.moved(480 + 250 * wave(a + 0.25), 40 + 40 * near).turned(-360 * s / 1.7).scaled((1.15 + 0.25 * near) * daze))
                }
            }
            return
        }
        let before = t < hit, low = hold(t, 0.55, 0.95, off, sit), back = hold(t, 0.7, 1.12, 1.14, hit)
        let dash = before ? pow(max(0, (t - 1.14) / (hit - 1.14)), 2) : 1 - ease(t, off, sit)
        let rump = t < sit ? ease(t, off, sit + 0.02) : 1 - ease(t, up - 0.06, up + 0.4)
        let squash = pulse(t, hit - 0.01, off + 0.04), walk = hold(t, up + 0.05, up + 0.2, up + 0.8, up + 0.95)
        var pose = Pose(feet: t < sit ? Self.gallop((min(t, hit) - 1.14) * 3.2, 80 * dash, 46 * dash) : Self.steps((t - up) * 2.2, 22 * walk, 26 * walk, [0, 0.5, 0.5, 0.02]))
        pose.x = 95 * dash - 66 * back - 5 * squash
        pose.y = 12 * low + 16 * back + 10 * squash + 42 * rump
        pose.pitch = 4 * low + 2 * back - 17 * rump
        pose.nod = 46 * low - (t < sit ? 16 * ease(t, off, sit) : 0)
        pose.shut = max(blinks(t, 0.2, 6.2), t < sit ? ease(t, hit - 0.06, hit) : 0)
        pose.tail = -10 * low
        ram(pose, g, w.scaled(1 - 0.05 * squash, 1 + 0.03 * squash, at: CGPoint(x: wall, y: Self.ground)))
        let k = (t - hit) / 0.3
        if k >= 0, k < 1 {
            for angle in [-98.0, -66, -34] {
                let ray = w.moved(wall + 4, 412).turned(angle)
                stroke(Path { $0.move(to: CGPoint(x: 34 + 62 * k, y: 0)); $0.addLine(to: CGPoint(x: 88 + 36 * k, y: 0)) }, 14 * (1 - k) + 2, .ramSkin, g, ray)
            }
        }
    }

    /// A short walk on the spot.
    private func wait(_ t: Double, _ g: GraphicsContext, _ w: CGAffineTransform) {
        let turns = t / 1.1
        var pose = Pose(feet: Self.steps(turns, 46, 34, [0, 0.5, 0.25, 0.75]))
        pose.y = 5 * wave(2 * turns + 0.25)
        pose.nod = 2.6 * wave(2 * turns + 0.37)
        pose.tail = 7 * wave(turns)
        pose.shut = blinks(t, 2)
        ground(g, w, run: turns * 210)
        ram(pose, g, w)
    }

    // MARK: The ram

    private struct Pose {
        var x = 0.0, y = 0.0, pitch = 0.0, nod = 0.0, reach = 0.0, tail = 0.0, shut = 0.0
        /// The head and the body: 0 in profile, 1 to you.
        var facing = 0.0, turn = 0.0
        var ears = (0.0, 0.0)
        /// How far each foot is from its place: fore, far fore, hind, far hind.
        var feet = [CGPoint](repeating: .zero, count: 4)
    }

    private enum Eye { case open(shut: Double), happy, dizzy(turn: Double) }

    private struct Leg {
        let hip: CGPoint, knee: CGPoint, foot: CGPoint, bend: Double, upper: Path, lower: Path, hoof: Path
        static let fore = Leg(hip: CGPoint(x: 602, y: 685), knee: CGPoint(x: 600, y: 775), foot: CGPoint(x: 612, y: 893), bend: -1,
                              upper: RamParts.foreUpper, lower: RamParts.foreLower, hoof: RamParts.foreHoof)
        static let hind = Leg(hip: CGPoint(x: 228, y: 655), knee: CGPoint(x: 212, y: 745), foot: CGPoint(x: 222, y: 889), bend: 1,
                              upper: RamParts.hindUpper, lower: RamParts.hindLower, hoof: RamParts.hindHoof)
    }

    private static func steps(_ turns: Double, _ long: Double, _ high: Double, _ late: [Double]) -> [CGPoint] {
        late.map { CGPoint(x: long * wave(turns + $0 + 0.25), y: -high * max(0, -wave(turns + $0))) }
    }
    private static func gallop(_ turns: Double, _ long: Double, _ high: Double) -> [CGPoint] { steps(turns, long, high, [0, 0.13, 0.5, 0.63]) }

    private func ram(_ pose: Pose, _ g: GraphicsContext, _ world: CGAffineTransform) {
        // Turning, the body gets narrower until the one seen from the front takes over. The face keeps its width.
        let face = 676 - 201 * pose.turn, thin = 1 - 0.8 * pose.turn
        if pose.turn >= 0.5 {
            let middle = 525 - 50 * pose.turn, m = world.moved(middle, 0).scaledBy(x: 0.82 * (0.7 + 0.3 * pose.turn), y: 0.97).moved(-512, 893 / 0.97 - 932)
            fill(RamParts.chestHind, .ramFar, g, m)
            fill(RamParts.chest, .ramSkin, g, m)
            fill(RamParts.chestHooves, .ramHorn, g, m)
            throat(world, CGPoint(x: middle, y: 520), world, CGPoint(x: face, y: 330 + pose.y), 165, g)
            return front(pose, g, world.moved(face, 44 + pose.y).scaled(0.45).moved(-515, 0))
        }
        let w = world.moved(face - 475 - 201 * thin, 0).scaled(thin, 1, at: CGPoint(x: 475, y: 0)).moved(pose.x, 0)
        let body = CGAffineTransform.identity.moved(0, pose.y).turned(pose.pitch, at: CGPoint(x: 430, y: 620))
        leg(.hind, pose.feet[3], away: CGPoint(x: 92, y: -10), body, g, w)
        leg(.fore, pose.feet[1], away: CGPoint(x: -88, y: -10), body, g, w)
        let b = body.concatenating(w)
        fill(RamParts.tail, .ramSkin, g, b.turned(pose.tail, at: CGPoint(x: 175, y: 480)))
        fill(RamParts.body, .ramSkin, g, b)
        leg(.hind, pose.feet[2], body, g, w)
        leg(.fore, pose.feet[0], body, g, w)
        let neck = b.turned(pose.nod, at: CGPoint(x: 610, y: 460)).moved(pose.reach, 0)
        if pose.facing < 0.5 {
            throat(b, CGPoint(x: 566, y: 420), neck, CGPoint(x: 600, y: 400), 170, g)
            head(.open(shut: pose.shut), g, neck.moved(430, 50).scaled(0.5).scaled(1 - 0.38 * ease(pose.facing, 0, 0.5), 1, at: CGPoint(x: 512, y: 0)))
        } else {
            throat(b, CGPoint(x: 600, y: 450), neck, CGPoint(x: 664, y: 330), 165, g)
            front(pose, g, neck.moved(676, 44).scaled(0.45 * (0.7 + 0.3 * ease(pose.facing, 0.5, 1)) / thin, 0.45).moved(-515, 0))
        }
    }

    /// Two bones from the hip, which goes with the body, to the foot, which stays where it is put.
    private func leg(_ leg: Leg, _ step: CGPoint, away: CGPoint? = nil, _ body: CGAffineTransform, _ g: GraphicsContext, _ w: CGAffineTransform) {
        let off = away ?? .zero
        let hip = CGPoint(x: leg.hip.x + off.x, y: leg.hip.y + off.y).applying(body)
        let foot = CGPoint(x: leg.foot.x + off.x + step.x, y: leg.foot.y + off.y + step.y)
        let a = leg.hip.distance(to: leg.knee), b = leg.knee.distance(to: leg.foot), c = min(hip.distance(to: foot), (a + b) * 0.999)
        let thigh = hip.angle(to: foot) + leg.bend * acos(max(-1, min(1, (a * a + c * c - b * b) / (2 * a * c))))
        let knee = CGPoint(x: hip.x + a * cos(thigh), y: hip.y + a * sin(thigh))
        let shin = w.moved(knee.x, knee.y).rotated(by: knee.angle(to: foot) - leg.knee.angle(to: leg.foot)).moved(-leg.knee.x, -leg.knee.y)
        fill(leg.lower, away == nil ? .ramSkin : .ramFar, g, shin)
        fill(leg.hoof, away == nil ? .ramHorn : .ramFar, g, shin)
        fill(leg.upper, away == nil ? .ramSkin : .ramFar, g, w.moved(hip.x, hip.y).rotated(by: thigh - leg.hip.angle(to: leg.knee)).moved(-leg.hip.x, -leg.hip.y))
    }

    /// The head of the icon, as it is there.
    private func head(_ look: Eye, ear: Double? = nil, _ g: GraphicsContext, _ m: CGAffineTransform) {
        fill(RamParts.face, .ramSkin, g, m)
        if let ear { fill(RamParts.ear, .ramFar, g, m.moved(330, 620).turned(ear).scaled(1.6).moved(-372, -635)) }
        fill(RamParts.horn, .ramHorn, g, m)
        eye(look, g, m.moved(671, 467))
    }

    private func front(_ pose: Pose, _ g: GraphicsContext, _ m: CGAffineTransform) {
        let mirror = m.moved(1024, 0).scaledBy(x: -1, y: 1), root = CGPoint(x: 372, y: 630)
        fill(RamParts.jaw, .ramHorn, g, m)
        fill(RamParts.ear, .ramFar, g, m.turned(pose.ears.0, at: root))
        fill(RamParts.ear, .ramFar, g, mirror.turned(pose.ears.1, at: root))
        fill(RamParts.faceFront, .ramSkin, g, m)
        fill(RamParts.horns, .ramHorn, g, m)
        fill(RamParts.nose, .ramHorn, g, m)
        for x in [398.0, 632] { eye(.open(shut: pose.shut), g, m.moved(x, 508)) }
    }

    private func eye(_ look: Eye, _ g: GraphicsContext, _ m: CGAffineTransform) {
        switch look {
        case .open(let shut): fill(Self.dot(0, 0, 27), .ramEye, g, m.scaledBy(x: 1, y: max(0.14, 1 - shut)))
        case .happy: stroke(Path { $0.addArc(center: CGPoint(x: 0, y: 10), radius: 26, startAngle: .degrees(194), endAngle: .degrees(346), clockwise: false) }, 12, .ramEye, g, m)
        case .dizzy(let turn): stroke(Self.spiral, 9, .ramEye, g, m.turned(turn))
        }
    }

    private static let spiral = Path { path in
        let points = (4...43).map { i in
            let a = Double(i) / 43 * 3.1 * .pi
            return CGPoint(x: (4 + 2.9 * a) * cos(a), y: (4 + 2.9 * a) * sin(a))
        }
        path.addLines(points)
    }

    // MARK: The rest

    /// Marks on the ground, which run to the left as the ram goes. They repeat every 420 and fade at the ends.
    private func ground(_ g: GraphicsContext, _ w: CGAffineTransform, run: Double = 0, from: Double = -60, to: Double = 1010) {
        for i in -1..<5 {
            for (x, y, long) in [(0.0, 0.0, 92.0), (150, 26, 46), (262, 8, 66)] {
                let left = x + Double(i) * 420 - run.truncatingRemainder(dividingBy: 420), middle = left + long / 2
                let shown = max(0, min(1, (middle - from) / 170)) * max(0, min(1, (to - middle) / 170))
                if shown > 0 { fill(Path(roundedRect: CGRect(x: left, y: Self.ground + 18 + y, width: long, height: 9), cornerRadius: 4.5), .ramFar.opacity(0.55 * shown), g, w) }
            }
        }
    }

    private func dust(_ age: Double, _ x: Double, ahead: Bool = false, _ g: GraphicsContext, _ w: CGAffineTransform) {
        let k = age / 0.55
        guard k > 0, k < 1 else { return }
        for (far, high, size) in [(40.0, 8.0, 26.0), (92, 34, 19), (120, 2, 13)] {
            fill(Self.dot(x + (ahead ? 1 : -1) * far * (0.4 + k), Self.ground - high * k - size * 0.6, size * (0.6 + 0.8 * k)), .ramHorn.opacity(0.95 * (1 - k)), g, w)
        }
    }

    private func block(lit: Bool, _ g: GraphicsContext, _ w: CGAffineTransform) {
        fill(Path(roundedRect: CGRect(x: 0, y: 395, width: 250, height: 505), cornerRadius: 44), .muted.opacity(0.24), g, w)
        for i in 0..<5 { fill(Path(roundedRect: CGRect(x: 53 + i * 32, y: 640, width: 16, height: 190), cornerRadius: 8), .muted.opacity(0.35), g, w) }
        fill(Self.dot(182, 470, 17), .caution.opacity(lit ? 1 : 0.3), g, w)
    }

    /// Fills what opens between the body and a head that turns.
    private func throat(_ body: CGAffineTransform, _ from: CGPoint, _ neck: CGAffineTransform, _ to: CGPoint, _ width: Double, _ g: GraphicsContext) {
        g.stroke(Path { $0.move(to: from.applying(body)); $0.addLine(to: to.applying(neck)) }, with: .color(.ramSkin), style: StrokeStyle(lineWidth: width * body.size, lineCap: .round))
    }

    private static func dot(_ x: Double, _ y: Double, _ r: Double) -> Path { Path(ellipseIn: CGRect(x: x - r, y: y - r, width: 2 * r, height: 2 * r)) }
    private func fill(_ path: Path, _ color: Color, _ g: GraphicsContext, _ m: CGAffineTransform) { g.fill(path.applying(m), with: .color(color)) }
    private func stroke(_ path: Path, _ width: Double, _ color: Color, _ g: GraphicsContext, _ m: CGAffineTransform) {
        g.stroke(path.applying(m), with: .color(color), style: StrokeStyle(lineWidth: width * m.size, lineCap: .round, lineJoin: .round))
    }
}

// MARK: Time

/// 0 before `a`, 1 after `b`, softly between.
private func ease(_ t: Double, _ a: Double, _ b: Double) -> Double { let x = max(0, min(1, (t - a) / (b - a))); return x * x * (3 - 2 * x) }
/// Up between `a` and `b`, down between `c` and `d`.
private func hold(_ t: Double, _ a: Double, _ b: Double, _ c: Double, _ d: Double) -> Double { ease(t, a, b) - ease(t, c, d) }
/// Up and down again between `a` and `b`.
private func pulse(_ t: Double, _ a: Double, _ b: Double) -> Double { t > a && t < b ? sin(.pi * (t - a) / (b - a)) : 0 }
private func blinks(_ t: Double, _ at: Double...) -> Double { at.map { pulse(t, $0, $0 + 0.18) }.max() ?? 0 }
/// A sine that takes turns instead of radians.
private func wave(_ turns: Double) -> Double { sin(2 * .pi * turns) }

private extension CGAffineTransform {
    /// Each one happens inside the ones before it.
    func moved(_ x: Double, _ y: Double) -> Self { translatedBy(x: x, y: y) }
    func scaled(_ s: Double) -> Self { scaledBy(x: s, y: s) }
    func scaled(_ x: Double, _ y: Double, at p: CGPoint = .zero) -> Self { moved(p.x, p.y).scaledBy(x: x, y: y).moved(-p.x, -p.y) }
    func turned(_ degrees: Double, at p: CGPoint = .zero) -> Self { moved(p.x, p.y).rotated(by: degrees * .pi / 180).moved(-p.x, -p.y) }
    var size: Double { abs(a * d - b * c).squareRoot() }
}

private extension CGPoint {
    func distance(to p: CGPoint) -> Double { hypot(p.x - x, p.y - y) }
    func angle(to p: CGPoint) -> Double { atan2(p.y - y, p.x - x) }
}
