import AuthenticationServices
import AVFoundation
import CryptoKit
import SwiftUI
import VisionKit

/// The first thing on screen: the way in is already a push.
struct WelcomeView: View {
    let begin: () -> Void
    @State private var push: CGFloat = 0
    @State private var width: CGFloat = 340
    @State private var sent = false
    @State private var nudges = 0
    private var ready: Bool { Reach.pushed(push, width: width, risky: false) }

    var body: some View {
        VStack(spacing: 0) {
            Spacer()
            Image(.welcome).resizable().scaledToFit().frame(maxWidth: 360, maxHeight: 380).accessibilityHidden(true)
            Spacer()
            Text(App.name).font(.system(.largeTitle, weight: .semibold)).tracking(-1).foregroundStyle(.text).accessibilityAddTraits(.isHeader)
            Text("Your agents ask, you push").font(.title3).foregroundStyle(.muted).padding(.top, 6).padding(.bottom, 36)
            LaneView(label: String(localized: "Start"), look: .send, push: push, ready: ready, sent: sent, nudges: nudges)
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
                .contentShape(.rect)
                .onTapGesture { nudges += 1; Haptics.nudge() }
                .gesture(CardPan(sideways: true, handle: pan))
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Start").accessibilityAddTraits(.isButton).accessibilityAction(.default, go)
                .accessibilityIdentifier("start")
        }
        .multilineTextAlignment(.center)
        .padding(.horizontal, 20).padding(.bottom, 24)
        .frame(maxWidth: 560).frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(.ink)
        // Nobody knows yet that lanes are pushed.
        .task { while !Task.isCancelled { try? await Task.sleep(for: .seconds(2.2)); if push == 0, !sent { nudges += 1 } } }
    }

    private func pan(_ phase: CardPan.Phase) {
        switch phase {
        case .began: Haptics.prepare()
        case .moved(let by):
            let before = ready
            push = min(max(0, by.width), width - Reach.knob)
            if ready != before { ready ? Haptics.ready(risky: false) : Haptics.unready() }
        case .ended(let cancelled):
            let done = ready && !cancelled
            withAnimation(.spring(response: 0.34, dampingFraction: 0.78)) { push = 0 }
            if done { go() }
        }
    }
    private func go() {
        sent = true
        Haptics.done()
        Task { try? await Task.sleep(for: .milliseconds(260)); begin() }
    }
}

/// Which server: its QR code, or its address, and who you are if it asks.
struct ConnectView: View {
    var close: (() -> Void)?
    let connected: (URL) -> Void
    @State private var text = UserDefaults.standard.string(forKey: "server") ?? ""
    @State private var trouble: LocalizedStringKey?
    @State private var busy = false
    @State private var scanning = false
    @State private var blind = false
    @State private var locked: Server?
    @FocusState private var writing: Bool
    @Environment(\.openURL) private var openURL

    private var camera: Bool {
        #if DEBUG
        // For the pictures: -camera YES
        if UserDefaults.standard.bool(forKey: "camera") { return true }
        #endif
        return DataScannerViewController.isSupported
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                Text("Your server").font(.largeTitle).fontWeight(.semibold).tracking(-0.8).foregroundStyle(.text).accessibilityAddTraits(.isHeader)
                Text("On your computer, open the deck and press \(Image(systemName: "iphone"))").font(.title3).foregroundStyle(.muted).padding(.top, 8)
                if camera, !blind {
                    Button { Task { await scan() } } label: { Label("Scan QR code", systemImage: "qrcode.viewfinder") }
                        .buttonStyle(SolidButton()).disabled(busy).padding(.top, 28).accessibilityIdentifier("scan")
                }
                if blind {
                    HStack {
                        Label("Camera is off", systemImage: "video.slash.fill").strong().foregroundStyle(.muted)
                        Spacer()
                        Button("Allow in Settings") { openURL(URL(string: UIApplication.openSettingsURLString)!) }.strong().foregroundStyle(.goText).frame(minHeight: 44)
                    }
                    .font(.callout).padding(.top, 28)
                }
                Text("Address").font(.subheadline).foregroundStyle(.muted).padding(.top, 28).padding(.bottom, 8).accessibilityHidden(true)
                HStack(spacing: 8) {
                    TextField(text: $text, prompt: Text(verbatim: "https://deck.example.com").foregroundStyle(.muted)) { Text("Address") }
                        .font(.code(.body)).foregroundStyle(.text).tint(.goText)
                        .keyboardType(.URL).textContentType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled().submitLabel(.go)
                        .focused($writing).onSubmit(connect)
                        .accessibilityIdentifier("address")
                    if text.isEmpty {
                        PasteButton(payloadType: String.self) { found in
                            guard let first = found.first else { return }
                            Task { @MainActor in text = first; connect() }
                        }
                        .labelStyle(.titleOnly).buttonBorderShape(.capsule)
                        // Its label is always white.
                        .tint(Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? .knob : .text }))
                    }
                }
                .padding(.leading, 18).padding(.trailing, 10).frame(minHeight: 60)
                .background(.card, in: .rect(cornerRadius: 22))
                .overlay { RoundedRectangle(cornerRadius: 22).strokeBorder(trouble != nil ? .caution : writing ? .text : .line, lineWidth: writing || trouble != nil ? 2 : 1) }
                if let trouble {
                    Label(trouble, systemImage: "exclamationmark.triangle.fill").font(.callout).strong().foregroundStyle(.caution).padding(.top, 12).accessibilityIdentifier("trouble")
                }
                if let locked { SignIn(server: locked) { connected(locked.origin) }.padding(.top, 24) }
                else if !text.isEmpty {
                    Button(action: connect) { if busy { ProgressView().tint(.ink) } else { Text("Connect") } }
                        .buttonStyle(SolidButton()).disabled(busy).padding(.top, 24).accessibilityIdentifier("connect")
                }
            }
            .padding(.horizontal, 20).padding(.top, 72)
            .frame(maxWidth: 560).frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(.ink)
        .overlay(alignment: .topTrailing) { if let close { RoundButton(icon: "xmark", label: "Close", action: close).padding(14) } }
        .onAppear { writing = text.isEmpty && !camera }
        .onChange(of: text) { trouble = nil; locked = nil }
        .sheet(isPresented: $scanning) { Scanner { scanning = false; text = $0; connect() }.ignoresSafeArea().presentationDragIndicator(.visible) }
    }

    private func scan() async {
        guard await AVCaptureDevice.requestAccess(for: .video), DataScannerViewController.isAvailable else {
            blind = true
            writing = text.isEmpty
            return
        }
        scanning = true
    }

    private func connect() {
        guard !busy, !text.isEmpty else { return }
        guard let origin = Server.address(text) else { trouble = "Not an address"; return }
        let code = Server.code(text)
        // What it gives lasts, so it does not travel in the clear.
        if code != nil, origin.scheme == "http", origin.host() != "localhost" { trouble = "It has to be https"; return }
        if code == nil { text = origin.absoluteString }
        writing = false
        busy = true
        Task {
            // Changing the text clears what the last try said.
            defer { busy = false }
            let server = Server(origin)
            do {
                if let code {
                    try await server.pair(code: code, name: UIDevice.current.name)
                    // It is spent: from here on, trying again takes the token.
                    text = origin.absoluteString
                }
                do { _ = try await server.deck() } catch Trouble.signIn where code == nil && Keys.read(origin) != nil {
                    // Removed on the server: only the address counts now, as in a new phone.
                    Keys.forget(origin)
                    _ = try await server.deck()
                }
                Haptics.done()
                connected(origin)
            } catch Trouble.signIn { locked = server } catch {
                Haptics.failed()
                trouble = switch error as? Trouble {
                case .offline: "Offline"
                case .unreachable: origin.host()?.hasSuffix(".ts.net") == true ? "Server not answering. Is Tailscale on?" : "Server not answering"
                case .forbidden: "Not allowed"
                case .expired: "Code expired. Get a new one"
                case .closed where code != nil: "Update the server"
                default: "No deck at this address"
                }
            }
        }
    }
}

/// The accounts the server takes. The system browser does the trip, and the app comes back with a code only it can use.
struct SignIn: View {
    let server: Server
    let done: () -> Void
    @State private var names: [String] = []
    @State private var trouble: LocalizedStringKey?
    @Environment(\.webAuthenticationSession) private var browser

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let trouble { Label(trouble, systemImage: "exclamationmark.triangle.fill").font(.callout).strong().foregroundStyle(.caution) }
            ForEach(names, id: \.self) { name in
                Button { Task { await go(name) } } label: {
                    HStack(spacing: 12) {
                        Image(name).resizable().scaledToFit().frame(width: 24, height: 24)
                        Text("Continue with \(["github": "GitHub", "google": "Google"][name] ?? name)")
                    }
                }
                .buttonStyle(SolidButton()).accessibilityIdentifier("with-\(name)")
            }
        }
        .task {
            do { names = try await server.accounts() } catch Trouble.offline { trouble = "Offline" } catch Trouble.unreachable { trouble = "Server not answering" } catch {
                // Behind Tailscale there are no accounts.
            }
        }
    }

    private func go(_ name: String) async {
        trouble = nil
        let verifier = Data(SymmetricKey(size: .bits256).withUnsafeBytes(Array.init)).urlSafe
        let digest = Data(SHA256.hash(data: Data(verifier.utf8))).urlSafe
        do {
            let back = try await browser.authenticate(using: URL(string: "\(server.origin.absoluteString)/auth/\(name)?app=\(digest)")!, callback: .customScheme("agentdeck"), additionalHeaderFields: [:])
            guard let code = URLComponents(url: back, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "code" })?.value else { trouble = "Not allowed"; return }
            try await server.signIn(code: code, verifier: verifier, name: UIDevice.current.name)
            done()
        } catch ASWebAuthenticationSessionError.canceledLogin {} catch { trouble = "Not allowed" }
    }
}

private extension Data {
    var urlSafe: String { base64EncodedString().replacing("+", with: "-").replacing("/", with: "_").replacing("=", with: "") }
}

private struct Scanner: UIViewControllerRepresentable {
    let found: (String) -> Void
    func makeCoordinator() -> Reader { Reader(found: found) }
    func makeUIViewController(context: Context) -> DataScannerViewController {
        let scanner = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])], isHighlightingEnabled: true)
        scanner.delegate = context.coordinator
        return scanner
    }
    func updateUIViewController(_ scanner: DataScannerViewController, context: Context) { try? scanner.startScanning() }

    final class Reader: NSObject, DataScannerViewControllerDelegate {
        let found: (String) -> Void
        private var done = false
        init(found: @escaping (String) -> Void) { self.found = found }
        func dataScanner(_ scanner: DataScannerViewController, didAdd items: [RecognizedItem], allItems: [RecognizedItem]) {
            for case .barcode(let code) in items { if let text = code.payloadStringValue, Server.address(text) != nil, !done { done = true; scanner.stopScanning(); found(text) } }
        }
    }
}
