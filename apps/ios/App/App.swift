import SwiftUI

@main struct App: SwiftUI.App {
    static let name = Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String ?? ""
    static let version = Bundle.main.object(forInfoDictionaryKey: "AppVersion") as? String ?? ""
    /// In the repository the build comes from. Nil when it does not know which one.
    static let policy = (Bundle.main.object(forInfoDictionaryKey: "RepoURL") as? String).flatMap { $0.isEmpty ? nil : URL(string: "\($0)/blob/main/docs/privacy.md") }

    @UIApplicationDelegateAdaptor private var notices: Notices

    init() {
        // What was opened the last time.
        for old in [Server.files, Local.folder, Pictures.folder] { try? FileManager.default.removeItem(at: old) }
        #if DEBUG
        // For the tests: as if it had just been installed.
        if CommandLine.arguments.contains("-fresh") { UserDefaults.standard.removePersistentDomain(forName: Bundle.main.bundleIdentifier!) }
        #endif
    }

    private var look: ColorScheme? {
        #if DEBUG
        // For the tests: -look dark
        if UserDefaults.standard.string(forKey: "look") == "dark" { return .dark }
        #endif
        return nil
    }

    var body: some Scene {
        WindowGroup { RootView().preferredColorScheme(look) }
            .backgroundTask(.appRefresh(Alerts.task)) { await Alerts.look() }
    }
}

struct RootView: View {
    @AppStorage("server") private var server = ""
    @AppStorage("taught") private var taught = false
    @State private var learning = false

    var body: some View {
        ZStack {
            if !taught {
                if learning { TutorialView { taught = true }.transition(.opacity) } else { WelcomeView { learning = true }.transition(.opacity) }
            } else if let service {
                HomeView(service: service).id(server).transition(.opacity)
            } else {
                ConnectView { server = $0.absoluteString }.transition(.opacity)
            }
        }
        .animation(.smooth(duration: 0.3), value: learning)
        .animation(.smooth(duration: 0.3), value: taught)
        .animation(.smooth(duration: 0.3), value: server)
    }

    private var service: (any DeckService)? {
        #if DEBUG
        // For the tests: -server sample, or feed, words, song, reel, long, letter, steps, crowd, work, late, few, offline and unreachable
        switch server {
        case "sample": return SampleDeck()
        case "long": return SampleDeck([.long])
        case "steps": return SampleDeck([.export, SampleDeck.colour])
        case "crowd": return SampleDeck([.crowd])
        case "work", "late":
            let deck = SampleDeck()
            deck.work = .sample(late: server == "late")
            return deck
        case "story": return SampleDeck([.story, SampleDeck.colour])
        case "letter": return SampleDeck([.letter, SampleDeck.colour])
        case "film": return SampleDeck([.film, SampleDeck.colour])
        case "feed":
            let deck = SampleDeck([.spring, .film, SampleDeck.colour, .crowd])
            deck.posts = Post.samples
            deck.work = .sample(late: false)
            return deck
        case "reel":
            let deck = SampleDeck([.reel, SampleDeck.colour])
            deck.posts = Post.reel
            return deck
        case "words":
            let deck = SampleDeck([SampleDeck.colour])
            deck.posts = Post.long
            return deck
        case "song":
            let deck = SampleDeck([SampleDeck.colour])
            deck.posts = [.song]
            return deck
        case "few":
            let deck = SampleDeck()
            deck.year = .few
            return deck
        case "loose": return SampleDeck([.loose])
        case "finished": return SampleDeck([.finished])
        case "offline", "unreachable":
            let deck = SampleDeck()
            deck.broken = server == "offline" ? .offline : .unreachable
            return deck
        default: break
        }
        #endif
        return URL(string: server).flatMap { server.isEmpty ? nil : Server($0) }
    }
}

struct HomeView: View {
    @State private var model: DeckModel
    @State private var settings = false
    @Environment(Notices.self) private var notices
    @Environment(\.scenePhase) private var phase

    init(service: any DeckService) { _model = State(initialValue: DeckModel(service)) }

    var body: some View {
        DeckView(model: model) { settings = true }
            #if DEBUG
            // For the tests: -drag YES puts something on screen that a finger can take and let go over a card.
            .overlay(alignment: .leading) { if UserDefaults.standard.bool(forKey: "drag") { Image(systemName: "photo").frame(width: 60, height: 60).background(.caution).onDrag(SampleDeck.screenshot).accessibilityIdentifier("drag-me") } }
            #endif
            .sheet(isPresented: $settings) { SettingsView(model: model) }
            .onChange(of: settings) { model.away = settings }
            .onChange(of: model.deck) { if let deck = model.deck, model.service is Server { Alerts.saw(deck) } }
            .onChange(of: model.trouble) { if model.trouble == .signIn { Alerts.clear() } }
            .onChange(of: phase) { if phase == .background { Alerts.schedule() } }
            // Again when the server starts to send them, as with a new key, while the app is open.
            .task(id: [model.deck != nil, model.deck?.push == true]) {
                // Asked once there is a deck to be told about.
                if let deck = model.deck, model.service is Server {
                    if Alerts.on, await !Alerts.ask(), deck.push == true { await Alerts.tell("they are not allowed in the settings of iOS") }
                    Alerts.register(deck)
                }
            }
            .task(id: notices.tapped) {
                guard let notice = notices.tapped else { return }
                await model.open(notice)
                notices.tapped = nil
            }
    }
}

struct SettingsView: View {
    let model: DeckModel
    @AppStorage("server") private var server = ""
    @AppStorage("alerts") private var alerts = true
    @AppStorage("sound") private var sound = true
    @State private var learning = false
    @State private var moving = false
    @State private var denied = false
    @State private var year: String?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    var body: some View {
        NavigationStack {
            Form {
                Section("Server") {
                    Button { moving = true } label: {
                        HStack {
                            Text(URL(string: server)?.host() ?? server).font(.code(.callout)).foregroundStyle(.text).lineLimit(1).truncationMode(.middle)
                            Spacer()
                            Text("Change").foregroundStyle(.goText)
                        }
                    }
                    if model.deck?.signOut == true, let service = model.service as? Server {
                        Button("Disconnect", role: .destructive) { Task { await service.signOut(); Alerts.clear(); dismiss(); server = "" } }
                    }
                }
                Section {
                    Toggle("Alerts for new cards", isOn: $alerts).tint(.goText)
                    Toggle("Sound", isOn: $sound).tint(.goText)
                    if denied { Button("Allow in Settings") { openURL(URL(string: UIApplication.openNotificationSettingsURLString)!) } }
                    Button("Repeat the tutorial") { learning = true }.foregroundStyle(.text).accessibilityIdentifier("tutorial")
                }
                if let years = model.deck?.recaps, !years.isEmpty {
                    Section("Recap") {
                        ForEach(years, id: \.self) { one in
                            Button { year = one } label: {
                                HStack {
                                    Text(one).foregroundStyle(.text)
                                    Spacer()
                                    Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.muted)
                                }
                            }
                            .accessibilityIdentifier("recap-\(one)")
                        }
                    }
                }
                Section {
                    if let policy = App.policy { Link("Privacy policy", destination: policy).foregroundStyle(.text) }
                    LabeledContent("Version", value: App.version)
                }
            }
            .strong()
            .scrollContentBackground(.hidden)
            .background(.ink)
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Close", systemImage: "xmark") { dismiss() } } }
        }
        .task(id: alerts) {
            if alerts, model.service is Server { denied = await !Alerts.ask() } else { denied = false }
            if let deck = model.deck, model.service is Server { Alerts.saw(deck); Alerts.register(deck) }
        }
        .fullScreenCover(isPresented: Binding { year != nil } set: { if !$0 { year = nil } }) { if let year { RecapView(year: year, model: model) } }
        .fullScreenCover(isPresented: $learning) { TutorialView { learning = false } }
        .fullScreenCover(isPresented: $moving) { ConnectView(close: { moving = false }) { moving = false; server = $0.absoluteString } }
    }
}
