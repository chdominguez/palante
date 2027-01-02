import SwiftUI

/// Nothing left to see: who is at work, what waits and what went by.
struct EndView: View {
    let model: DeckModel
    let spots: Spots
    @State private var now: Now?
    @State private var open: Now.Row?

    private var active: Bool { model.here == nil && !model.covered }
    private var rows: [Now.Row] { (now?.rows ?? []).filter { $0.state != .waiting } }

    var body: some View {
        ViewThatFits(in: .vertical) {
            list.frame(maxHeight: .infinity, alignment: .top)
            ScrollView { list }
                .onScrollGeometryChange(for: Bool.self) { $0.contentOffset.y + $0.contentInsets.top < 1 } action: { spots.high = $1; model.browsing = !$1 }
                .onScrollGeometryChange(for: Bool.self) { $0.visibleRect.maxY > $0.contentSize.height + $0.contentInsets.bottom - 1 } action: { spots.low = $1 }
                .onAppear {
                    spots.mark("end", scrolls: true)
                    // A new one starts at its top, wherever the one before was left.
                    spots.high = true
                    spots.low = false
                }
                .onDisappear {
                    spots.mark("end", scrolls: false)
                    model.browsing = false
                }
        }
        .fullScreenCover(item: $open) { row in DetailView(title: row.name) { try await model.service.said(row.agent) } }
        .task(id: active) {
            guard !model.teaching else { return }
            while active, !Task.isCancelled {
                if let new = try? await model.service.now() { now = new }
                try? await Task.sleep(for: .seconds(5))
            }
        }
    }

    private var list: some View {
        let history = model.history
        return VStack(alignment: .leading, spacing: 0) {
            if rows.isEmpty, history.isEmpty { RamView(scene: .clear).frame(maxWidth: 260).frame(maxWidth: .infinity).padding(.bottom, 20) }
            Text("All clear").font(.largeTitle).fontWeight(.semibold).tracking(-0.8).foregroundStyle(.text)
                .accessibilityAddTraits(.isHeader).accessibilityActions { Swipes(model: model) }.accessibilityIdentifier("all-clear")
            VStack(alignment: .leading, spacing: 0) {
                ForEach(rows) { row in
                    if row.agent.isEmpty { NowRow(row: row) } else { Button { open = row } label: { NowRow(row: row) }.buttonStyle(.plain).accessibilityIdentifier("row-\(row.name)") }
                    Divider().overlay(Color.line)
                }
            }
            .padding(.top, 8)
            VStack(alignment: .leading, spacing: 4) {
                ForEach(model.deck?.later ?? []) { card in
                    Button { Task { await model.bring(card.id) } } label: { row("clock", card.question, card.title, .muted).contentShape(.rect) }.buttonStyle(.plain)
                }
                if let kept = model.deck?.kept, kept > 0 { KeptButton(count: kept) { model.openKept() } }
                ForEach((model.deck?.done ?? []).prefix(5)) { row("checkmark", $0.answer, $0.title, .goText) }
            }
            .padding(.top, 12)
            if !history.isEmpty {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 4), spacing: 6) { ForEach(history) { Thumb(post: $0, model: model) } }.padding(.top, 22)
            }
        }
        .padding(.horizontal, 20).padding(.top, 92).padding(.bottom, 24)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func row(_ icon: String, _ text: String, _ title: String, _ tint: Color) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 14) {
            Image(systemName: icon).font(.body.weight(.semibold)).foregroundStyle(tint).frame(width: 24)
            VStack(alignment: .leading, spacing: 2) {
                Text(text).font(.body).strong().foregroundStyle(tint == .muted ? .muted : .text).lineLimit(2)
                Text(title).font(.code(.footnote)).foregroundStyle(.muted).lineLimit(1)
            }
        }
        .frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

/// The end pulled up: the edge of the screen stretches like water until a drop comes off, and letting go then opens the box of a new agent.
struct DropView: View {
    let model: DeckModel

    var body: some View {
        // Past its point it gives less and less. Without motion it is only there, where it would end.
        let far = model.stretch, up = model.calm ? 1 : far > 1 ? 1 + (1 - exp(1 - far)) * 0.25 : far
        Color.clear
            .glassEffect(.regular, in: Drop(up: up, free: model.calm || model.caught ? 1 : 0))
            .overlay(alignment: .bottom) {
                Image(systemName: "plus").font(.title3.weight(.semibold)).foregroundStyle(model.caught ? .ink : .text)
                    .frame(width: 44, height: 44)
                    .background { Circle().fill(.text).scaleEffect(model.caught ? 1 : 0.01).opacity(model.caught ? 1 : 0) }
                    .scaleEffect(0.5 + 0.5 * min(1, up))
                    .offset(y: 22 - Drop.height(up))
                    .offset(y: model.caught ? -Drop.leap : 0)
            }
            .frame(height: 260)
            .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            .opacity(min(1, far * 5))
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}

/// From the bottom edge of its frame. `up` is 1 where it comes off, and `free` how far it is off, 0 to 1.
nonisolated struct Drop: Shape {
    var up: CGFloat
    var free: CGFloat
    var animatableData: AnimatablePair<CGFloat, CGFloat> {
        get { .init(up, free) }
        set { (up, free) = (newValue.first, newValue.second) }
    }
    static let leap: CGFloat = 10
    /// Of its middle, over the edge.
    static func height(_ up: CGFloat) -> CGFloat { 150 * up - 24 }

    func path(in rect: CGRect) -> Path {
        let grown = min(1, max(0, up)), x = rect.midX, edge = rect.maxY, r = 12 + 20 * grown + 4 * free
        // Out of sight, so that the glass shows no line along the edge.
        let under = edge + 24, y = edge - Self.height(up) - Self.leap * free
        return Path { path in
            guard free <= 0 else {
                path.addEllipse(in: CGRect(x: x - r, y: y - r, width: 2 * r, height: 2 * r))
                // What stays behind goes flat.
                let left = 34 * (1 - min(1, free))
                guard left > 1 else { return }
                path.move(to: CGPoint(x: x - 76, y: under))
                path.addCurve(to: CGPoint(x: x, y: edge - left), control1: CGPoint(x: x - 34, y: under), control2: CGPoint(x: x - 18, y: edge - left))
                path.addCurve(to: CGPoint(x: x + 76, y: under), control1: CGPoint(x: x + 18, y: edge - left), control2: CGPoint(x: x + 34, y: under))
                path.closeSubpath()
                return
            }
            let foot = 46 + 44 * grown, neck = r * 0.95 + (4 - r * 0.95) * grown * grown, waist = (y + r + edge) / 2 + 4
            path.move(to: CGPoint(x: x - foot, y: under))
            path.addCurve(to: CGPoint(x: x - neck, y: waist), control1: CGPoint(x: x - foot * 0.4, y: under), control2: CGPoint(x: x - neck, y: (waist + edge) / 2))
            path.addCurve(to: CGPoint(x: x - r, y: y), control1: CGPoint(x: x - neck, y: waist + (y - waist) * 0.45), control2: CGPoint(x: x - r, y: y + r * 0.75))
            path.addArc(center: CGPoint(x: x, y: y), radius: r, startAngle: .degrees(180), endAngle: .degrees(0), clockwise: false)
            path.addCurve(to: CGPoint(x: x + neck, y: waist), control1: CGPoint(x: x + r, y: y + r * 0.75), control2: CGPoint(x: x + neck, y: waist + (y - waist) * 0.45))
            path.addCurve(to: CGPoint(x: x + foot, y: under), control1: CGPoint(x: x + neck, y: (waist + edge) / 2), control2: CGPoint(x: x + foot * 0.4, y: under))
            path.closeSubpath()
        }
    }
}

/// No deck to show yet: why, and the way out.
struct TroubleView: View {
    let trouble: Trouble
    let model: DeckModel
    let openSettings: () -> Void
    @AppStorage("server") private var address = ""

    var body: some View {
        VStack(spacing: 0) {
            Spacer()
            RamView(scene: trouble == .offline ? .offline : .unreachable).frame(maxWidth: 300)
            Text(title).font(.title).fontWeight(.semibold).tracking(-0.4).foregroundStyle(.text).multilineTextAlignment(.center).padding(.top, 24)
                .accessibilityAddTraits(.isHeader)
            if let server = model.service as? Server {
                Text(server.origin.host() ?? "").font(.code(.subheadline)).foregroundStyle(.muted).lineLimit(1).truncationMode(.middle).padding(.top, 8)
                if trouble == .unreachable, server.origin.host()?.hasSuffix(".ts.net") == true {
                    Text("Is Tailscale on?").foregroundStyle(.muted).padding(.top, 4)
                }
            }
            Spacer()
            if trouble == .signIn, let server = model.service as? Server {
                SignIn(server: server) { Task { await model.refresh() } }.padding(.bottom, 10)
                Button("Connect again") { address = "" }.buttonStyle(SolidButton())
            } else { Button("Try again") { Task { await model.refresh() } }.buttonStyle(SolidButton()) }
            Button("Settings", action: openSettings).strong().foregroundStyle(.muted).frame(minHeight: 52)
        }
        .padding(.horizontal, 28).padding(.vertical, 16)
    }

    private var title: LocalizedStringKey {
        switch trouble {
        case .offline: "Offline"
        case .signIn: "Signed out"
        case .forbidden: "Not allowed"
        case .stranger, .closed, .expired: "No deck at this address"
        case .unreachable, .failed, .tooLarge: "Server not answering"
        }
    }
}

/// The whole message, with its checks and its diff.
struct DetailView: View {
    let title: String
    var thread: [Exchange] = []
    var files: [Attachment] = []
    var teaching = false
    let read: () async throws -> Detail
    @State private var detail: Detail?
    @State private var lost = false
    @State private var waiting = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Text(title).font(.title2).fontWeight(.semibold).foregroundStyle(.text).padding(.trailing, 56).padding(.horizontal, 20).accessibilityAddTraits(.isHeader)
                ForEach(Array(thread.enumerated()), id: \.offset) { Reply(said: $1).padding(.horizontal, 16) }
                if !files.isEmpty { FileChips(files: files).padding(.horizontal, 20) }
                if let detail {
                    Prose(detail.text, files: files).padding(.horizontal, 20)
                    if let pull = detail.pull { PullView(pull: pull, all: true) }
                } else if lost {
                    Label("Offline", systemImage: "exclamationmark.triangle.fill").foregroundStyle(.caution).padding(.horizontal, 20)
                } else { ProgressView().frame(maxWidth: .infinity).padding(40) }
            }
            .padding(.top, 20).padding(.bottom, 40)
            .frame(maxWidth: 700)
            .frame(maxWidth: .infinity)
            .textSelection(.enabled)
        }
        .background(.ink)
        .overlay(alignment: .topTrailing) { RoundButton(icon: "xmark", label: "Close") { dismiss() }.padding(.trailing, 14).padding(.top, 8).accessibilityIdentifier("close") }
        .overlay { if waiting { GeometryReader { Pointer(place: Place(tap: CGPoint(x: $0.size.width - 36, y: 48))) } } }
        .task {
            guard teaching else { return }
            // Time to read before the way out.
            try? await Task.sleep(for: .seconds(1.5))
            withAnimation { waiting = true }
        }
        .task {
            do { detail = try await read() } catch { lost = true }
        }
    }
}

/// Your own words, for an answer or a question. Pushed like any other lane.
struct ComposerView: View {
    let model: DeckModel
    /// What it was about, to go on showing it while the sheet leaves.
    @State var last: DeckModel.Composer
    @FocusState private var writing: Bool
    @State private var height: CGFloat = 280

    private var now: DeckModel.Composer { model.composer ?? last }

    var body: some View {
        let text = Binding { now.text } set: { model.composer?.text = $0 }
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 10) {
                Image(systemName: now.mode == .ask ? "questionmark.bubble.fill" : "pencil")
                Text(now.about).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                Button { model.closeComposer() } label: {
                    Image(systemName: "xmark").font(.body.weight(.semibold)).foregroundStyle(.text).frame(width: 44, height: 44).background(.knob, in: .circle)
                }
                .buttonStyle(.plain).accessibilityLabel("Close")
            }
            .strong().foregroundStyle(.muted)
            TextField(now.mode == .ask ? "Ask" : "Something else", text: text, axis: .vertical)
                .font(.title2).strong().foregroundStyle(.text).tint(.goText).lineLimit(3...7)
                .focused($writing)
                .accessibilityIdentifier("words")
            EnclosureRow(files: now.files)
            HStack(spacing: 10) {
                if model.deck?.canAttach == true, !model.teaching { ClipButton(files: now.files) }
                SendLane(label: now.go, id: "send", pointed: model.teaching, missed: { model.missed?() }) { await model.submit() }
            }
        }
        .padding(.horizontal, 16).padding(.top, 16).padding(.bottom, model.teaching ? 44 : 12)
        .fixedSize(horizontal: false, vertical: true)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
        .frame(maxHeight: .infinity, alignment: .top)
        .takes(model.deck?.canAttach == true && !model.teaching, corner: 34) { now.files.add($0); return true }
        .presentationDetents([.height(height)])
        .presentationBackground(.raised)
        .presentationCornerRadius(34)
        .interactiveDismissDisabled(now.sending)
        // The tutorial has already written it.
        .onAppear { writing = !model.teaching }
        .onChange(of: "\(now.sending)\(now.text)") { last = now }
    }
}
