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
                .onAppear {
                    spots.mark("end", scrolls: true)
                    // A new one starts at its top, wherever the one before was left.
                    spots.high = true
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
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 4), spacing: 6) { ForEach(history.prefix(32)) { Thumb(post: $0, model: model) } }.padding(.top, 22)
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
    @State private var push: CGFloat = 0
    @State private var width: CGFloat = 340
    @State private var nudges = 0
    @State private var height: CGFloat = 280

    private var now: DeckModel.Composer { model.composer ?? last }
    private var ready: Bool { Reach.pushed(push, width: width, risky: false) }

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
                LaneView(label: now.go, look: .send, push: push, ready: ready, sent: now.sending, nudges: nudges)
                    .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
                    .contentShape(.rect)
                    .onTapGesture { nudges += 1; Haptics.nudge() }
                    .pointed(model.teaching && push == 0 && !now.sending)
                    .gesture(CardPan(sideways: true, handle: pan))
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(now.go).accessibilityAddTraits(.isButton)
                    .accessibilityAction { Task { await model.submit() } }
                    .accessibilityIdentifier("send")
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

    private func pan(_ phase: CardPan.Phase) {
        switch phase {
        case .began: Haptics.prepare()
        case .moved(let by):
            let before = ready
            push = min(max(0, by.width), width - Reach.knob)
            if ready != before { ready ? Haptics.ready(risky: false) : Haptics.unready() }
        case .ended(let cancelled, _):
            let go = ready && !cancelled
            withAnimation(.spring(response: 0.34, dampingFraction: 0.78)) { push = 0 }
            if go { Task { await model.submit() } } else if !cancelled { model.missed?() }
        }
    }
}
