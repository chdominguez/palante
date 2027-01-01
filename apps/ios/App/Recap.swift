import SwiftUI

/// What the server counts of a year. Its JSON has more, for others.
nonisolated struct Recap: Codable, Equatable, Sendable {
    enum Kind: String, Codable, Sendable { case accept, deny, choose, reply }
    struct Share: Codable, Equatable, Sendable { var offered = 0; var taken = 0 }
    /// `at` is like 2026-12, and `from` the place of its first decision in the flock.
    struct Month: Codable, Equatable, Sendable { var at: String; var decisions: Int; var from: Int }
    struct Day: Codable, Equatable, Sendable { var at: String; var decisions: Int }
    struct No: Codable, Equatable, Sendable { var at: Double; var repo: String; var question: String; var answer: String }

    var period: String
    var decisions = 0
    var accepted = 0
    var denied = 0
    var chosen = 0
    var replied = 0
    var asked = 0
    var recommended = Share()
    // Not there for a year without decisions.
    var flock: [Kind]?
    var month: Month?
    var day: Day?
    var hour: Int?
    var no: No?

    func isBest(_ i: Int) -> Bool { month.map { ($0.from..<$0.from + $0.decisions).contains(i) } ?? false }

    /// The day or the month that 2026-12-31 or 2026-12 are, in the calendar of the phone.
    static func date(_ text: String) -> Date {
        let parts = text.split(separator: "-").compactMap { Int($0) }
        return Calendar(identifier: .gregorian).date(from: DateComponents(year: parts.first, month: parts.dropFirst().first, day: parts.dropFirst(2).first, hour: 12)) ?? .now
    }
}

/// A horn of radius 1 that grows from its tip, full of rams that walk to its mouth.
nonisolated enum Horn {
    struct Place { var x, y, size, angle: Double }
    private static let sweep = 1.9 * 2 * Double.pi
    private static let growth = log(1 / 0.17) / sweep
    /// The inner edge, which leaves a line between one turn and the one before.
    private static let inner = exp(-growth * 2 * .pi) * 1.07

    /// One for each of `count`, the first at the tip. The mouth looks to `mouth`, in degrees.
    static func places(_ count: Int, mouth: Double) -> [Place] {
        guard count > 0 else { return [] }
        let middle = (1 + inner) / 2, band = 1 - inner
        let rows = max(1, Int((Double(count) * band / (sweep * middle)).squareRoot().rounded()))
        let columns = (count + rows - 1) / rows, step = sweep / Double(columns)
        return (0..<count).map { i in
            // The mouth is always full: what is missing of a row is at the tip.
            let cell = i + rows * columns - count
            let turn = mouth * .pi / 180 - sweep + (Double(cell / rows) + 0.5) * step
            let radius = exp(growth * (turn - mouth * .pi / 180)), r = radius * (inner + band * (Double(cell % rows) + 0.5) / Double(rows))
            return Place(x: r * cos(turn), y: r * sin(turn), size: radius * min(band / Double(rows), step * middle * 1.15), angle: turn + .pi / 2)
        }
    }

    static func outline(mouth: Double) -> Path {
        let end = mouth * .pi / 180
        func edge(_ share: Double) -> [CGPoint] {
            (0...160).map { let turn = -sweep * (1 - Double($0) / 160), r = share * exp(growth * turn); return CGPoint(x: r * cos(end + turn), y: r * sin(end + turn)) }
        }
        return Path { $0.addLines(edge(1) + edge(inner).reversed()); $0.closeSubpath() }
    }
}

enum Coat: CaseIterable {
    case plain, yes, no, dim, asks

    var skin: Color {
        switch self {
        case .yes: Color(red: 0.118, green: 0.557, blue: 0.263)
        case .no: Color(red: 0.639, green: 0.373, blue: 0)
        default: .ramSkin
        }
    }
    var horn: Color {
        switch self {
        case .yes: .go
        case .no: .cautionFill
        default: .ramHorn
        }
    }
}

/// The head of a ram, to be drawn many times. The one that asks looks at you.
private struct MiniRam: View {
    let coat: Coat
    static let side = 100.0
    var body: some View {
        ZStack {
            if coat == .asks {
                let fit = CGAffineTransform(scaleX: Self.side / 904, y: Self.side / 904).translatedBy(x: -60, y: -43)
                let mirror = fit.translatedBy(x: 1024, y: 0).scaledBy(x: -1, y: 1)
                RamParts.ear.applying(fit).fill(.ramFar)
                RamParts.ear.applying(mirror).fill(.ramFar)
                RamParts.faceFront.applying(fit).fill(coat.skin)
                RamParts.horns.applying(fit).fill(coat.horn)
                RamParts.nose.applying(fit).fill(coat.horn)
                ForEach([398.0, 632], id: \.self) { eye($0, 508).applying(fit).fill(.ramEye) }
            } else {
                let fit = CGAffineTransform(scaleX: Self.side / 870, y: Self.side / 870).translatedBy(x: -80, y: -80)
                RamParts.face.applying(fit).fill(coat.skin)
                RamParts.horn.applying(fit).fill(coat.horn)
                eye(671, 467).applying(fit).fill(coat == .plain || coat == .dim ? .ramEye : .white)
            }
        }
        .frame(width: Self.side, height: Self.side)
        .opacity(coat == .dim ? 0.26 : 1)
    }
    private func eye(_ x: Double, _ y: Double) -> Path { Path(ellipseIn: CGRect(x: x - 27, y: y - 27, width: 54, height: 54)) }
}

/// The horn with a ram for each decision, alone or on the head of the icon.
struct HornView: View {
    let count: Int
    var head = false
    var grown = 1.0
    let coat: (Int) -> Coat

    private static let world = CGRect(x: 150, y: 100, width: 740, height: 835)

    var body: some View {
        let mouth = head ? -13.0 : -23
        Canvas { g, size in
            let outline = Horn.outline(mouth: mouth), box = head ? Self.world : outline.boundingRect
            let scale = min(size.width / box.width, size.height / box.height)
            var map = CGAffineTransform(translationX: size.width / 2, y: size.height / 2).scaledBy(x: scale, y: scale).translatedBy(x: -box.midX, y: -box.midY)
            if head {
                g.fill(RamParts.face.applying(map), with: .color(.ramSkin))
                // Its own horn leaves the place to the other one.
                g.fill(RamParts.horn.applying(map), with: .color(.ink))
                g.fill(Path(ellipseIn: CGRect(x: 175, y: 205, width: 450, height: 450)).applying(map), with: .color(.ink))
                g.fill(Path(ellipseIn: CGRect(x: 644, y: 440, width: 54, height: 54)).applying(map), with: .color(.ramEye))
                map = map.translatedBy(x: 436, y: 402).scaledBy(x: 345, y: 345)
            }
            g.fill(outline.applying(map), with: .color(.raised.opacity(0.7)))
            g.concatenate(map)
            let coats = Dictionary(uniqueKeysWithValues: Coat.allCases.compactMap { coat in g.resolveSymbol(id: coat).map { (coat, $0) } })
            let wave = max(1, Double(count) * 0.15)
            for (i, place) in Horn.places(count, mouth: mouth).enumerated() {
                let up = min(1, (grown * (Double(count) + wave) - Double(i)) / wave)
                guard up > 0, let ram = coats[coat(i)] else { continue }
                var one = g
                one.translateBy(x: place.x, y: place.y)
                one.rotate(by: .radians(place.angle))
                let side = place.size * up
                one.draw(ram, in: CGRect(x: -side / 2, y: -side / 2, width: side, height: side))
            }
        } symbols: {
            ForEach(Coat.allCases, id: \.self) { MiniRam(coat: $0).tag($0) }
        }
        .accessibilityHidden(true)
    }
}

/// Rams in rows, with their number above.
private struct Pen: View {
    let count: Int
    let label: LocalizedStringKey
    let coat: Coat
    var tint = Color.text
    var large = false
    let side: Double
    let width: Double
    var grown = 1.0

    static let head = 62.0
    static func height(_ count: Int, side: Double, width: Double) -> Double { Double((count + columns(side, width) - 1) / columns(side, width)) * side * 1.04 }
    private static func columns(_ side: Double, _ width: Double) -> Int { max(1, Int(width / side)) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(count, format: .number).font(.system(size: large ? 46 : 34)).strong().tracking(-1).monospacedDigit().foregroundStyle(tint)
                Text(label).font(.body).foregroundStyle(.text)
            }
            .lineLimit(1).minimumScaleFactor(0.6)
            .padding(.bottom, 4)
            .frame(height: Self.head, alignment: .bottom)
            .accessibilityElement(children: .combine)
            Canvas { g, _ in
                guard let ram = g.resolveSymbol(id: coat) else { return }
                let columns = Self.columns(side, width)
                // A no looks the other way.
                if coat == .no { g.translateBy(x: Double(columns) * side, y: 0); g.scaleBy(x: -1, y: 1) }
                for i in 0..<Int((Double(count) * grown).rounded()) {
                    let column = coat == .no ? columns - 1 - i % columns : i % columns
                    g.draw(ram, in: CGRect(x: Double(column) * side, y: Double(i / columns) * side * 1.04, width: side, height: side).insetBy(dx: side * 0.02, dy: side * 0.02))
                }
            } symbols: { MiniRam(coat: coat).tag(coat) }
            .frame(width: width, height: Self.height(count, side: side, width: width))
            .accessibilityHidden(true)
        }
    }
}

struct RecapView: View {
    let year: String
    let model: DeckModel
    @State private var recap: Recap?
    @State private var trouble: Trouble?
    @State private var page = Page.total
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var calm

    enum Page: CaseIterable {
        case total, month, noes, flock, sum
        var scheme: ColorScheme { self == .flock || self == .sum ? .light : .dark }
    }
    private var pages: [Page] { recap.map { recap in Page.allCases.filter { ($0 != .noes || recap.denied > 0) && ($0 != .month || recap.month != nil) } } ?? [] }

    var body: some View {
        ZStack {
            Color.ink
            if let recap {
                TabView(selection: $page) {
                    ForEach(pages, id: \.self) { one in
                        Growing(on: page == one) { RecapPage(page: one, recap: recap, grown: $0) }
                            .padding(.horizontal, 20)
                            // The dots are at the bottom.
                            .padding(.bottom, 44)
                            .frame(maxWidth: 560, maxHeight: .infinity)
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                            .background(.ink)
                            .contentShape(.rect)
                            .onTapGesture { if let i = pages.firstIndex(of: one), i + 1 < pages.count { withAnimation(calm ? nil : .smooth) { page = pages[i + 1] } } }
                            .environment(\.colorScheme, one.scheme)
                            .tag(one)
                    }
                }
                .tabViewStyle(.page(indexDisplayMode: .never))
            } else if let trouble {
                VStack(spacing: 20) {
                    Label(Say.trouble(trouble), systemImage: "exclamationmark.triangle.fill").foregroundStyle(.caution)
                    Button("Try again") { Task { await load() } }.buttonStyle(SolidButton())
                }
                .padding(28)
            } else { ProgressView() }
        }
        .ignoresSafeArea()
        .overlay(alignment: .bottom) {
            // The ones of the system are white, also on white.
            HStack(spacing: 9) { ForEach(pages, id: \.self) { Circle().fill(.text.opacity($0 == page ? 1 : 0.25)).frame(width: 7, height: 7) } }
                .padding(.bottom, 14).accessibilityHidden(true)
        }
        .overlay(alignment: .topTrailing) { RoundButton(icon: "xmark", label: "Close") { dismiss() }.padding(.trailing, 14).padding(.top, 8).accessibilityIdentifier("close") }
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .preferredColorScheme(page.scheme)
        .task { await load() }
    }

    private func load() async {
        trouble = nil
        do { recap = try await model.service.recap(year) } catch { trouble = error as? Trouble == .offline ? .offline : .unreachable }
    }
}

/// Runs once, the first time its page is the one on screen.
private struct Growing<Content: View>: View {
    let on: Bool
    @ViewBuilder let content: (Double) -> Content
    @State private var start: Date?
    @State private var done = false
    @Environment(\.accessibilityReduceMotion) private var calm
    private let length = 1.3

    var body: some View {
        TimelineView(.animation(paused: calm || done || !on)) { now in
            content(calm || done ? 1 : start.map { 1 - pow(1 - min(1, max(0, now.date.timeIntervalSince($0) / length)), 3) } ?? 0)
        }
        .task(id: on) {
            guard on, !done else { return }
            start = .now
            try? await Task.sleep(for: .seconds(length))
            if !Task.isCancelled { done = true }
        }
    }
}

private struct RecapPage: View {
    let page: RecapView.Page
    let recap: Recap
    let grown: Double

    private func so(_ count: Int) -> Int { Int((Double(count) * grown).rounded()) }

    var body: some View {
        switch page {
        case .total:
            VStack(spacing: 0) {
                HornView(count: recap.decisions, head: true, grown: grown) { _ in .plain }.padding(.top, 60).padding(.bottom, 24)
                Big(count: so(recap.decisions))
                Text(recap.decisions == 1 ? "decision in \(recap.period)" : "decisions in \(recap.period)").font(.title3).foregroundStyle(.muted)
            }
            .frame(maxWidth: .infinity)
            .accessibilityElement(children: .combine)
        case .month:
            if let month = recap.month, let day = recap.day {
                VStack(spacing: 0) {
                    HornView(count: recap.decisions, grown: grown) { recap.isBest($0) ? .yes : .dim }.padding(.top, 60).padding(.bottom, 24)
                    Pair(first: so(month.decisions), says: String(localized: "in \(Recap.date(month.at).formatted(.dateTime.month(.wide)))"), tint: .text,
                         second: so(day.decisions), and: Recap.date(day.at).formatted(.dateTime.weekday(.wide).day()), other: .goText)
                }
            }
        case .noes:
            VStack(spacing: 0) {
                HornView(count: recap.decisions, grown: grown) { recap.flock?[$0] == .deny ? .no : .dim }.padding(.top, 60).padding(.bottom, 20)
                if let no = recap.no { bubble(no) }
                Pair(first: so(recap.denied), says: recap.denied == 1 ? String(localized: "no") : String(localized: "noes"), tint: .caution, second: so(recap.accepted), and: recap.accepted == 1 ? String(localized: "yes") : String(localized: "yeses"), other: .text)
            }
        case .flock: GeometryReader { pens($0.size) }.padding(.top, 52)
        case .sum: Sum(recap: recap)
        }
    }

    private func bubble(_ no: Recap.No) -> some View {
        HStack(spacing: 16) {
            MiniRam(coat: .no).scaleEffect(0.64).frame(width: 64, height: 64).scaleEffect(x: -1).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text(verbatim: "\(no.repo.isEmpty ? "" : "\(no.repo) · ")\(Date(timeIntervalSince1970: no.at / 1000).formatted(.dateTime.day().month(.abbreviated)))").font(.footnote).foregroundStyle(.muted).lineLimit(1)
                Text(no.question).font(.body).strong().foregroundStyle(.text).lineLimit(3)
                Text(no.answer).font(.callout).strong().foregroundStyle(.caution).lineLimit(2)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(18)
        .fixedSize(horizontal: false, vertical: true)
        .background(.raised, in: .rect(cornerRadius: 26))
        .accessibilityElement(children: .combine)
    }

    private func pens(_ room: CGSize) -> some View {
        let half = (room.width - 20) / 2
        // Those that are none are not there.
        let all: [[(Int, LocalizedStringKey, Coat, Color)]] = [
            [(recap.accepted, recap.accepted == 1 ? "yes" : "yeses", .yes, .goText)], [(recap.denied, recap.denied == 1 ? "no" : "noes", .no, .caution)],
            [(recap.chosen, recap.chosen == 1 ? "choice" : "choices", .plain, .text), (recap.replied, "your way", .plain, .text)],
            [(recap.asked, recap.asked == 1 ? "question" : "questions", .asks, .text)],
        ]
        let rows = all.map { $0.filter { $0.0 > 0 } }.filter { !$0.isEmpty }
        let width = { (row: [(Int, LocalizedStringKey, Coat, Color)]) in row.count > 1 ? half : room.width }
        // As large as they all fit.
        let side = stride(from: 96.0, to: 3, by: -0.5).first { side in
            rows.reduce(0) { sum, row in sum + Pen.head + row.map { Pen.height($0.0, side: side, width: width(row)) }.max()! } <= room.height
        } ?? 3
        return VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                HStack(alignment: .top, spacing: 20) {
                    ForEach(Array(row.enumerated()), id: \.offset) { _, pen in
                        Pen(count: pen.0, label: pen.1, coat: pen.2, tint: pen.3, large: pen.2 == .yes || pen.2 == .no, side: side, width: width(row), grown: grown)
                    }
                }
            }
        }
    }
}

private struct Big: View {
    let count: Int
    var tint = Color.text
    var body: some View {
        Text(count, format: .number).font(.system(size: 104)).strong().tracking(-4).monospacedDigit().foregroundStyle(tint).lineLimit(1).minimumScaleFactor(0.5)
    }
}

/// A large number and a small one, on the same lines.
private struct Pair: View {
    let first: Int, says: String, tint: Color
    let second: Int, and: String, other: Color
    var body: some View {
        Grid(alignment: .leading, verticalSpacing: 0) {
            GridRow(alignment: .lastTextBaseline) {
                Big(count: first, tint: tint).accessibilityLabel(Text(verbatim: "\(first) \(says)")).frame(maxWidth: .infinity, alignment: .leading)
                Text(second, format: .number).font(.system(size: 40)).strong().tracking(-1).monospacedDigit().foregroundStyle(other).gridColumnAlignment(.trailing).accessibilityLabel(Text(verbatim: "\(second) \(and)"))
            }
            GridRow(alignment: .lastTextBaseline) {
                Text(says).font(.title3)
                Text(and).font(.body)
            }
            .foregroundStyle(.muted).lineLimit(1).accessibilityHidden(true)
        }
    }
}

/// Everything on one page, and the picture of it to share.
private struct Sum: View {
    let recap: Recap
    @State private var picture: Image?

    var body: some View {
        VStack(spacing: 20) {
            Poster(recap: recap)
            if let picture {
                ShareLink(item: picture, preview: SharePreview(recap.period, image: picture)) { Label("Share", systemImage: "square.and.arrow.up") }
                    .buttonStyle(SolidButton()).accessibilityIdentifier("share-recap")
            } else { Color.clear.frame(height: 60) }
        }
        .task {
            let drawing = ImageRenderer(content: Poster(recap: recap).padding(24).frame(width: 402, height: 715).background(.ink).environment(\.colorScheme, .light))
            drawing.scale = 3
            picture = drawing.uiImage.map { Image(uiImage: $0) }
        }
    }
}

private struct Poster: View {
    let recap: Recap

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(recap.period).font(.system(size: 40)).strong().tracking(-1).foregroundStyle(.text).frame(height: 60).accessibilityAddTraits(.isHeader)
            HornView(count: recap.decisions, head: true) { recap.isBest($0) ? .yes : .dim }.frame(maxWidth: .infinity).padding(.bottom, 20)
            Grid(alignment: .leading, horizontalSpacing: 20, verticalSpacing: 14) {
                GridRow {
                    cell(recap.decisions.formatted(), recap.decisions == 1 ? "decision" : "decisions")
                    cell(recap.accepted.formatted(), recap.accepted == 1 ? "yes" : "yeses")
                }
                GridRow {
                    cell(recap.denied.formatted(), recap.denied == 1 ? "no" : "noes")
                    cell(recap.asked.formatted(), recap.asked == 1 ? "question" : "questions")
                }
                GridRow {
                    if recap.recommended.offered > 0 { cell((Double(recap.recommended.taken) / Double(recap.recommended.offered)).formatted(.percent.precision(.fractionLength(0))), "as recommended") }
                    if let hour = recap.hour, let time = Calendar.current.date(bySettingHour: hour, minute: 0, second: 0, of: .now) { cell(time.formatted(.dateTime.hour().minute()), "your hour") }
                }
            }
        }
    }

    private func cell(_ value: String, _ label: LocalizedStringKey) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(value).font(.system(size: 42)).strong().tracking(-1.5).monospacedDigit().foregroundStyle(.text)
            Text(label).font(.callout).foregroundStyle(.muted)
        }
        .lineLimit(1).minimumScaleFactor(0.5)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}
