import SwiftUI

/// The task for a new agent and where it goes. What is written stays on the phone until an agent has it.
@Observable final class NewAgent: Identifiable {
    @ObservationIgnored private unowned let model: DeckModel
    /// One that did not start. It is put away when the box closes, and its words stay.
    let failed: Launch?
    private(set) var text: String
    private(set) var repo: String?
    private(set) var sending = false
    private(set) var trouble: String?
    var picking = false
    /// Words that were waiting already when this one came back.
    @ObservationIgnored private let kept: String
    @ObservationIgnored private let wasListening: Bool
    @ObservationIgnored private var byHand: Bool
    @ObservationIgnored private var done = false

    static var draft: String {
        get { UserDefaults.standard.string(forKey: "task") ?? "" }
        set { UserDefaults.standard.set(newValue.isEmpty ? nil : newValue, forKey: "task") }
    }

    init(_ model: DeckModel, back launch: Launch? = nil) {
        self.model = model
        failed = launch?.state == .failed ? launch : nil
        kept = launch == nil ? "" : Self.draft
        text = launch?.task ?? Self.draft
        repo = launch?.repo ?? model.repos?.recent.first
        byHand = launch != nil
        wasListening = model.voice.listening
        if failed == nil { keep() }
    }

    var place: String? { model.repos?.all.first { $0.id == repo }?.name ?? (repo == failed?.repo ? failed?.where : nil) }
    /// The same task to the same place, which goes on where it was cut.
    var again: Bool { failed.map { $0.canRetry && repo == $0.repo && words == $0.task } ?? false }
    var reason: String? {
        trouble ?? failed.map { $0.unsure ? String(localized: "It may be running already") : String(localized: "Didn't start: \($0.error)") }
    }
    private var words: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    private func keep() { Self.draft = [kept, words].filter { !$0.isEmpty }.joined(separator: "\n\n") }

    func write(_ text: String) {
        guard text != self.text else { return }
        self.text = text
        if failed == nil { keep() }
    }
    func choose(_ id: String) {
        repo = id
        byHand = true
        picking = false
    }
    func load() async {
        guard await model.loadRepos() else { return trouble = String(localized: "Offline") }
        if !(model.repos?.all.contains { $0.id == repo } ?? false) { repo = model.repos?.recent.first }
    }
    /// A repo named aloud is only proposed, and never over one chosen by hand.
    func hear(_ said: Dictated) {
        guard !done else { return }
        write("\(text) \(said.text)".trimmingCharacters(in: .whitespaces))
        guard let named = said.repo, named != repo, !byHand else { return }
        withAnimation(model.calm ? nil : .snappy) { repo = named }
        Haptics.nudge()
        if let place { AccessibilityNotification.Announcement(place).post() }
    }

    func submit() async {
        guard !sending else { return }
        sending = true
        defer { sending = false }
        trouble = nil
        // The last words may still be on their way.
        await model.voice.finish()
        guard !done else { return }
        guard !words.isEmpty else { return Haptics.failed() }
        guard let repo else { return picking = true }
        do {
            let made = again ? try await model.service.retryLaunch(failed!.id) : try await model.service.launch(repo, task: words)
            if let failed, failed.id != made.id { _ = try? await model.service.undoLaunch(failed.id) }
            Self.draft = kept
            done = true
            Haptics.done()
            model.created(made)
        } catch {
            Haptics.failed()
            trouble = Say.trouble(error)
        }
    }

    /// The box is gone, by its button or by the finger.
    func closed() {
        if !done, let failed {
            keep()
            Task { [service = model.service] in _ = try? await service.undoLaunch(failed.id) }
        }
        done = true
        if wasListening != model.voice.listening { wasListening ? model.voice.hark() : model.voice.hush() }
    }
}

struct NewAgentView: View {
    @Bindable var box: NewAgent
    let model: DeckModel
    @FocusState private var writing: Bool
    /// Of the head, the words and the foot. The words scroll when the keyboard leaves no room for all of them.
    @State private var heights: [CGFloat] = [44, 84, 52]
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            head.onGeometryChange(for: CGFloat.self) { $0.size.height } action: { heights[0] = $0 }
            ScrollView {
                words.onGeometryChange(for: CGFloat.self) { $0.size.height } action: { heights[1] = $0 }
            }
            .scrollBounceBehavior(.basedOnSize)
            foot.fixedSize(horizontal: false, vertical: true).onGeometryChange(for: CGFloat.self) { $0.size.height } action: { heights[2] = $0 }
        }
        .padding(.horizontal, 16).padding(.top, 16).padding(.bottom, 12)
        .presentationDetents([.height(heights.reduce(56, +))])
        .presentationBackground(.raised)
        .presentationCornerRadius(34)
        .interactiveDismissDisabled(box.sending)
        .sheet(isPresented: $box.picking) { RepoPicker(box: box, model: model) }
        // The keyboard would cover half the screen of somebody who is talking.
        .onAppear { if !model.voice.listening { writing = true } }
        .task { await box.load() }
    }

    private var head: some View {
        HStack(spacing: 10) {
            Image(systemName: "plus").accessibilityHidden(true)
            Text("New agent").lineLimit(1).frame(maxWidth: .infinity, alignment: .leading).accessibilityAddTraits(.isHeader)
            Button { dismiss() } label: {
                Image(systemName: "xmark").font(.body.weight(.semibold)).foregroundStyle(.text).frame(width: 44, height: 44).background(.knob, in: .circle)
            }
            .buttonStyle(.plain).accessibilityLabel("Close").accessibilityIdentifier("close-new")
        }
        .strong().foregroundStyle(.muted)
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 14) {
            if let reason = box.reason {
                Label(reason, systemImage: "exclamationmark.triangle.fill").strong().foregroundStyle(.caution).lineLimit(4).accessibilityIdentifier("reason")
            }
            VStack(alignment: .leading, spacing: 4) {
                TextField("Task", text: Binding { box.text } set: { box.write($0) }, axis: .vertical)
                    .font(.title2).strong().foregroundStyle(.text).tint(.goText).lineLimit(size.isAccessibilitySize ? 2...3 : 3...7)
                    .focused($writing)
                    .accessibilityIdentifier("task")
                let live = model.voice.said(in: box)
                if !live.isEmpty { Text(live).font(.title2).strong().foregroundStyle(.muted).lineLimit(3).truncationMode(.head).accessibilityHidden(true) }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var foot: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 10) { place; Spacer(minLength: 0); ear; go }
            VStack(spacing: 10) { HStack(spacing: 10) { place; Spacer(minLength: 0); ear }; go.frame(maxWidth: .infinity, alignment: .trailing) }
        }
    }

    private var place: some View {
        Button { box.picking = true } label: {
            HStack(spacing: 8) {
                Image(systemName: "arrow.triangle.branch").font(.footnote.weight(.semibold)).foregroundStyle(.muted)
                Text(box.place ?? String(localized: "Repo")).lineLimit(1).truncationMode(.middle).frame(minWidth: 40).contentTransition(.opacity)
                Image(systemName: "chevron.down").font(.footnote.weight(.semibold)).foregroundStyle(.muted)
            }
            .strong().foregroundStyle(.text).padding(.horizontal, 16).frame(minHeight: 52).background(.knob, in: .rect(cornerRadius: 18))
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Repo").accessibilityValue(box.place ?? "").accessibilityIdentifier("repo")
    }

    @ViewBuilder private var ear: some View {
        if model.deck?.voice == true {
            let on = model.voice.listening
            Button { writing = false; model.voice.dictate() } label: {
                Image(systemName: on ? "waveform" : "mic.fill").font(.title3.weight(.semibold))
                    .scaleEffect(y: on && !model.calm ? 1 + 0.6 * model.voice.level : 1)
                    .animation(.linear(duration: 0.08), value: model.voice.level)
                    .foregroundStyle(on ? .onGo : .text).frame(width: 52, height: 52).background(on ? Color.go : .knob, in: .circle)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Dictate").accessibilityAddTraits(on ? [.isToggle, .isSelected] : .isToggle).accessibilityIdentifier("dictate")
        }
    }

    private var go: some View {
        Button { Task { await box.submit() } } label: {
            Text(box.again ? "Retry" : "Create").font(.title3).strong().lineLimit(1).fixedSize()
                .foregroundStyle(.ink).padding(.horizontal, 20).frame(minHeight: 52).background(.text, in: .rect(cornerRadius: 18))
                .opacity(box.sending ? 0.4 : 1)
        }
        .buttonStyle(.plain).disabled(box.sending).accessibilityIdentifier("create")
    }
}

private struct RepoPicker: View {
    let box: NewAgent
    let model: DeckModel
    @State private var search = ""
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                if let repos = model.repos {
                    let recent = repos.recent.compactMap { id in repos.repos.first { $0.id == id } }
                    if search.isEmpty, !recent.isEmpty { Section("Recent") { ForEach(recent) { row($0, "recent") } } }
                    Section { ForEach((plain(search).isEmpty ? repos.repos : repos.all).filter { matches($0.name) }) { row($0, "all") } } header: { if search.isEmpty, !recent.isEmpty { Text("All") } }
                } else if box.reason == nil { ProgressView().frame(maxWidth: .infinity).listRowBackground(Color.clear) }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .background(.raised)
            .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .always))
            .autocorrectionDisabled().textInputAutocapitalization(.never)
            .navigationTitle("Repo")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Close", systemImage: "xmark") { dismiss() } } }
        }
        .presentationBackground(.raised)
        .task { if model.repos == nil { await box.load() } }
    }

    private func matches(_ name: String) -> Bool {
        plain(search).isEmpty || plain(name).contains(plain(search))
    }

    private func plain(_ text: String) -> String {
        text.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: nil).filter { $0.isLetter || $0.isNumber }
    }

    private func row(_ repo: Repo, _ list: String) -> some View {
        Button { box.choose(repo.id) } label: {
            HStack {
                Text(repo.name).lineLimit(2).frame(maxWidth: .infinity, alignment: .leading)
                if repo.id == box.repo { Image(systemName: "checkmark").foregroundStyle(.goText) }
            }
            .strong().foregroundStyle(.text).frame(minHeight: 36).contentShape(.rect)
        }
        .listRowBackground(Color.clear)
        .accessibilityAddTraits(repo.id == box.repo ? .isSelected : [])
        .accessibilityIdentifier("\(list)-\(repo.name)")
    }
}
