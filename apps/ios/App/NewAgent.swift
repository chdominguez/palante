import SwiftUI

/// The task for a new agent and where it goes. What is written stays on the phone until an agent has it.
@Observable final class NewAgent: Identifiable {
    @ObservationIgnored private unowned let model: DeckModel
    /// One that did not start. It is put away when the box closes, and its words stay.
    let failed: Launch?
    private(set) var text: String
    private(set) var repo: String?
    /// A place that is not in the lists yet.
    private var extra: Repo?
    private(set) var brain: Brain?
    private(set) var sending = false
    private(set) var trouble: String?
    var picking = false
    var thinking = false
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
        extra = launch.map { Repo(id: $0.repo, name: $0.where) }
        brain = launch?.brain ?? model.programs?.chosen.first
        byHand = launch != nil
        wasListening = model.voice.listening
        if failed == nil { keep() }
    }

    private var known: Repo? { ((model.repos?.all ?? []) + (model.repos?.folders ?? []) + (extra.map { [$0] } ?? [])).first { $0.id == repo } }
    var place: String? { known?.name }
    var program: Program? { model.programs?.programs.first { $0.id == brain?.program } }
    var thinker: Model? { program?.models.first { $0.id == brain?.model } }
    /// The same task to the same place, which goes on where it was cut.
    var again: Bool { failed.map { $0.canRetry && repo == $0.repo && brain == $0.brain && words == $0.task } ?? false }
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
    func choose(_ id: String, new: Repo? = nil) {
        repo = id
        if let new { extra = new }
        byHand = true
        picking = false
    }
    /// With the effort that it had the last time.
    func choose(_ program: Program, _ thinker: Model?) {
        brain = Brain(program: program.id, model: thinker?.id, effort: model.programs?.chosen.first { $0.program == program.id && $0.model == thinker?.id }?.effort)
        thinking = false
    }
    func push(_ effort: String?) { brain?.effort = effort }
    func look(for name: String) async throws -> Found { try await model.service.project(name) }
    func loadPrograms() async {
        await model.loadPrograms()
        guard program == nil, let all = model.programs else { return }
        brain = all.chosen.first { chosen in all.programs.contains { $0.id == chosen.program } } ?? all.programs.first.map { Brain(program: $0.id) }
    }
    func load() async {
        guard await model.loadRepos() else { return trouble = String(localized: "Offline") }
        if known == nil { repo = model.repos?.recent.first }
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
            let made = again ? try await model.service.retryLaunch(failed!.id) : try await model.service.launch(repo, task: words, brain: brain)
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
            VStack(spacing: 10) { if !size.isAccessibilitySize { how }; foot }.fixedSize(horizontal: false, vertical: true).onGeometryChange(for: CGFloat.self) { $0.size.height } action: { heights[2] = $0 }
        }
        .padding(.horizontal, 16).padding(.top, 16).padding(.bottom, 12)
        .presentationDetents([.height(heights.reduce(56, +))])
        .presentationBackground(.raised)
        .presentationCornerRadius(34)
        .interactiveDismissDisabled(box.sending)
        .sheet(isPresented: $box.picking) { RepoPicker(box: box, model: model) }
        .sheet(isPresented: $box.thinking) { ModelPicker(box: box, model: model) }
        // The keyboard would cover half the screen of somebody who is talking.
        .onAppear { if !model.voice.listening { writing = true } }
        .task { await box.load() }
        .task { await box.loadPrograms() }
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
            // The keyboard and the largest text leave no room for it under the words.
            if size.isAccessibilitySize { how }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private var how: some View {
        if let program = box.program {
            HStack(spacing: 10) {
                Button { box.thinking = true } label: { pill("sparkles", box.thinker?.name ?? program.name) }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Model").accessibilityValue([program.name, box.thinker?.name].compactMap(\.self).joined(separator: ", ")).accessibilityIdentifier("choose-model")
                if let efforts = box.thinker?.efforts, !efforts.isEmpty {
                    let effort = box.brain?.effort
                    Menu {
                        Picker("Effort", selection: Binding { effort } set: { box.push($0) }) {
                            Text("Default").tag(String?.none)
                            ForEach(efforts, id: \.self) { Text(Say.effort($0)).tag(Optional($0)) }
                        }
                    } label: { pill("gauge.with.dots.needle.50percent", effort.map(Say.effort) ?? String(localized: "Effort")).fixedSize(horizontal: !size.isAccessibilitySize, vertical: false) }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Effort").accessibilityValue(effort.map(Say.effort) ?? String(localized: "Default")).accessibilityIdentifier("choose-effort")
                }
                Spacer(minLength: 0)
            }
        }
    }

    private func pill(_ symbol: String, _ text: String, height: CGFloat = 44) -> some View {
        HStack(spacing: 8) {
            Image(systemName: symbol).font(.footnote.weight(.semibold)).foregroundStyle(.muted)
            Text(text).lineLimit(1).truncationMode(.middle).frame(minWidth: 40).contentTransition(.opacity)
            Image(systemName: "chevron.down").font(.footnote.weight(.semibold)).foregroundStyle(.muted)
        }
        .strong().foregroundStyle(.text).padding(.horizontal, 16).frame(minHeight: height).background(.knob, in: .rect(cornerRadius: height / 3))
    }

    private var foot: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 10) { place; Spacer(minLength: 0); ear; go }
            VStack(spacing: 10) { HStack(spacing: 10) { place; Spacer(minLength: 0); ear }; go.frame(maxWidth: .infinity, alignment: .trailing) }
        }
    }

    private var place: some View {
        Button { box.picking = true } label: {
            pill(box.repo?.hasPrefix("new:") == true ? "folder.badge.plus" : "arrow.triangle.branch", box.place ?? String(localized: "Repo"), height: 52)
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
                    if repos.folders != nil {
                        NavigationLink { NewProject(box: box, name: search) } label: { Label("New project", systemImage: "folder.badge.plus").strong().foregroundStyle(.text).frame(minHeight: 36) }
                            .listRowBackground(Color.clear).accessibilityIdentifier("new-project")
                    }
                    let recent = repos.recent.compactMap { id in repos.repos.first { $0.id == id } }
                    if search.isEmpty, !recent.isEmpty { Section("Recent") { ForEach(recent) { row($0, "recent") } } }
                    Section { ForEach((plain(search).isEmpty ? repos.repos : repos.all).filter { matches($0.name) }) { row($0, "all") } } header: { if search.isEmpty, !recent.isEmpty { Text("All") } }
                    let folders = (repos.folders ?? []).filter { matches($0.name) }
                    if !folders.isEmpty { Section("Not added") { ForEach(folders) { row($0, "folder") } } }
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

    private func row(_ repo: Repo, _ list: String) -> some View {
        PickerRow(name: repo.name, on: repo.id == box.repo) { box.choose(repo.id) }.accessibilityIdentifier("\(list)-\(repo.name)")
    }
}

private func plain(_ text: some StringProtocol) -> String {
    text.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: nil).filter { $0.isLetter || $0.isNumber }
}

private struct PickerRow: View {
    let name: String
    var more: String?
    let on: Bool
    let choose: () -> Void

    var body: some View {
        Button(action: choose) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(name).lineLimit(2)
                    if let more { Text(more).font(.subheadline).fontWeight(.medium).foregroundStyle(.muted) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if on { Image(systemName: "checkmark").foregroundStyle(.goText) }
            }
            .strong().foregroundStyle(.text).frame(minHeight: 36).contentShape(.rect)
        }
        .listRowBackground(Color.clear)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// A name for a new project, or the path of a folder that is on the server. The folder is made when its agent starts.
private struct NewProject: View {
    let box: NewAgent
    @State var name: String
    @State private var found: Found?
    @State private var trouble: String?
    @State private var looking = false
    @FocusState private var writing: Bool

    private var said: String? {
        guard let found else { return trouble }
        return switch found.state {
        case .new: nil
        case .there, .listed: String(localized: "\(found.name) already exists")
        case .taken: String(localized: "\(found.name) is there, without git")
        case .missing: String(localized: "No such folder")
        case .invalid: String(localized: "Not a valid name")
        }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                TextField("Name or path", text: $name)
                    .font(.title3).strong().foregroundStyle(.text).tint(.goText)
                    .autocorrectionDisabled().textInputAutocapitalization(.never).submitLabel(.go)
                    .focused($writing).onSubmit { Task { await go() } }
                    .padding(.horizontal, 16).frame(minHeight: 52).background(.knob, in: .rect(cornerRadius: 18))
                    .accessibilityIdentifier("project-name")
                if let said { Text(said).strong().foregroundStyle(.text).accessibilityIdentifier("project-said") }
                Button { Task { await go() } } label: {
                    Text(found?.id == nil ? "Continue" : "Use it").font(.title3).strong()
                        .foregroundStyle(.ink).padding(.horizontal, 20).frame(minHeight: 52).background(.text, in: .rect(cornerRadius: 18)).opacity(looking ? 0.4 : 1)
                }
                .buttonStyle(.plain).disabled(looking).frame(maxWidth: .infinity, alignment: .trailing).accessibilityIdentifier("project-go")
            }
            .padding(16)
        }
        .background(.raised)
        .navigationTitle("New project")
        .onAppear { writing = true }
        .onChange(of: name) { (found, trouble) = (nil, nil) }
    }

    private func go() async {
        if let found, let id = found.id { return box.choose(id, new: Repo(id: id, name: found.name)) }
        guard !looking else { return }
        guard !name.trimmingCharacters(in: .whitespaces).isEmpty else { return writing = true }
        looking = true
        defer { looking = false }
        do {
            let asked = name, new = try await box.look(for: asked)
            guard asked == name else { return }
            if new.state == .new, let id = new.id { return box.choose(id, new: Repo(id: id, name: new.name)) }
            found = new
        } catch { trouble = Say.trouble(error) }
        writing = true
        if let said { AccessibilityNotification.Announcement(said).post() }
    }
}

private struct ModelPicker: View {
    let box: NewAgent
    let model: DeckModel
    @State private var search = ""
    @State private var at: String?
    @Environment(\.dismiss) private var dismiss

    private var programs: [Program] { model.programs?.programs ?? [] }
    private var words: [String] { search.split(separator: " ").map { plain($0) }.filter { !$0.isEmpty } }

    var body: some View {
        NavigationStack {
            List {
                if !words.isEmpty {
                    ForEach(programs) { program in
                        ForEach(program.models.filter { model in words.allSatisfy { plain("\(program.name) \(model.name)").contains($0) } }) { row(program, $0, "found", more: program.name) }
                    }
                } else if let program = programs.first(where: { $0.id == at ?? box.brain?.program }) {
                    let recent = program.models.count > 8 ? (model.programs?.chosen ?? []).filter { $0.program == program.id }.compactMap { chosen in program.models.first { $0.id == chosen.model } }.prefix(4) : []
                    if program.needsModel != true { row(program, nil, "all") }
                    if !recent.isEmpty { Section("Recent") { ForEach(recent) { row(program, $0, "recent") } } }
                    Section { ForEach(program.models.filter { $0.old != true }) { row(program, $0, "all") } } header: { if !recent.isEmpty { Text("All") } }
                    let old = program.models.filter { $0.old == true }
                    if !old.isEmpty { Section("Older") { ForEach(old) { row(program, $0, "old") } } }
                }
            }
            .id(at)
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .safeAreaInset(edge: .top, spacing: 0) { if words.isEmpty { tabs } }
            .background(.raised)
            .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .always))
            .autocorrectionDisabled().textInputAutocapitalization(.never)
            .navigationTitle("Model")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Close", systemImage: "xmark") { dismiss() } } }
        }
        .presentationBackground(.raised)
    }

    private var tabs: some View {
        ScrollViewReader { scroll in
            ScrollView(.horizontal) {
                HStack(spacing: 8) {
                    ForEach(programs) { program in
                        let on = program.id == at ?? box.brain?.program
                        Button { at = program.id } label: {
                            Text(program.name).strong().foregroundStyle(on ? .ink : .text).lineLimit(1).padding(.horizontal, 16).frame(minHeight: 44).background(on ? Color.text : .knob, in: .rect(cornerRadius: 16))
                        }
                        .buttonStyle(.plain).accessibilityAddTraits(on ? .isSelected : []).accessibilityIdentifier("program-\(program.name)").id(program.id)
                    }
                }
                .padding(.horizontal, 16).padding(.vertical, 8)
            }
            .scrollIndicators(.hidden)
            .background(.raised)
            .onAppear { scroll.scrollTo(box.brain?.program, anchor: .center) }
        }
    }

    private func row(_ program: Program, _ model: Model?, _ list: String, more: String? = nil) -> some View {
        PickerRow(name: model?.name ?? String(localized: "Default"), more: more, on: box.brain?.program == program.id && box.brain?.model == model?.id) { box.choose(program, model) }
            .accessibilityIdentifier("\(list)-\(model?.name ?? "default")")
    }
}
