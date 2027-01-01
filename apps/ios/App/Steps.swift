import SwiftUI

/// What runs the agents on the computer.
enum Host: LocalizedStringKey, CaseIterable, Identifiable {
    case orca = "Orca", t3 = "T3 Code", other = "Other"
    var id: Self { self }
}

/// From nothing to a code on the screen of the computer.
struct StepsView: View {
    @State private var host = Host.orca
    @State private var copied = false
    @Environment(\.dynamicTypeSize) private var size

    /// The build knows where it was cloned from. Without that, whoever built it has the clone.
    private var command: String {
        let repo = Bundle.main.object(forInfoDictionaryKey: "RepoURL") as? String ?? ""
        return (repo.isEmpty ? "node setup.js" : "git clone \(repo) palante; node palante/setup.js") + (host == .t3 ? " t3" : "")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Picker("Agents in", selection: $host) { ForEach(Host.allCases) { Text($0.rawValue) } }.pickerStyle(.segmented)
            step(1, "This phone has to reach your computer") {
                Link(destination: URL(string: "https://apps.apple.com/app/tailscale/id1470499037")!) {
                    Text("The easy way: Tailscale on both").strong().foregroundStyle(.goText).multilineTextAlignment(.leading).frame(minHeight: 44).contentShape(.rect)
                }
                // Its touch area reaches into the gap below.
                .padding(.bottom, -12)
            }
            step(2, host == .orca ? "Paste this in a terminal of Orca" : "Paste this in a terminal") { terminal.padding(.top, 8) }
            switch host {
            case .orca: step(3, "In Orca, press the phone") { OrcaPanel().padding(.top, 8) }
            case .t3, .other: step(3, "The code comes out there") { EmptyView() }
            }
        }
    }

    private func step(_ number: Int, _ title: LocalizedStringKey, @ViewBuilder _ content: () -> some View) -> some View {
        let row = size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout(alignment: .top, spacing: 12))
        return row {
            Text(number, format: .number).font(.callout).strong().monospacedDigit().foregroundStyle(.text)
                .padding(4).frame(minWidth: 30, minHeight: 30).background(.knob, in: .rect(cornerRadius: 10))
            VStack(alignment: .leading, spacing: 0) {
                Text(title).strong().foregroundStyle(.text).fixedSize(horizontal: false, vertical: true)
                    .frame(minHeight: 30).accessibilityAddTraits(.isHeader)
                content()
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var terminal: some View {
        VStack(spacing: 0) {
            Text(verbatim: command).font(.code(.footnote)).foregroundStyle(.body).textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading).padding(14).accessibilityIdentifier("command")
            Rectangle().fill(.line).frame(height: 1)
            let row = size.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 0)) : AnyLayout(HStackLayout(spacing: 0))
            row {
                Button {
                    UIPasteboard.general.string = command
                    copied = true
                    Haptics.done()
                    AccessibilityNotification.Announcement(String(localized: "Copied")).post()
                } label: {
                    Label(copied ? "Copied" : "Copy", systemImage: copied ? "checkmark" : "doc.on.doc").modifier(Half())
                }
                .accessibilityIdentifier("copy")
                ShareLink(item: command) { Label("Share", systemImage: "square.and.arrow.up").modifier(Half()) }.accessibilityIdentifier("share")
            }
            .buttonStyle(.plain)
        }
        .background(.card, in: .rect(cornerRadius: 18))
        .overlay { RoundedRectangle(cornerRadius: 18).strokeBorder(.line) }
    }

    private struct Half: ViewModifier {
        func body(content: Content) -> some View {
            content.font(.callout).strong().foregroundStyle(.text).frame(maxWidth: .infinity, minHeight: 46).contentShape(.rect)
        }
    }
}

/// The top of the right sidebar of Orca with the panel open, to find it by its looks.
private struct OrcaPanel: View {
    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                Image(.orcaTabs).resizable().scaledToFit().frame(height: 18).foregroundStyle(.muted)
                Image(.orcaPhone).resizable().scaledToFit().frame(height: 18).foregroundStyle(.text)
                    .frame(width: 36, height: 36).background(.knob, in: .rect(cornerRadius: 9))
                    .overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(.go, lineWidth: 3).padding(-3) }
                Spacer(minLength: 0)
            }
            .padding(.vertical, 8).padding(.leading, 4)
            Rectangle().fill(.line).frame(height: 1)
            Text("Connect a phone").font(.subheadline).foregroundStyle(.ink)
                .frame(maxWidth: .infinity, minHeight: 38).background(.text, in: .rect(cornerRadius: 8)).padding(10)
        }
        // A drawing: its words are in the label, at any size.
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        .background(.card, in: .rect(cornerRadius: 12))
        .overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(.line) }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("The phone in the right sidebar, and then Connect a phone")
        .accessibilityIdentifier("panel")
    }
}

/// It worked, before the cards take the screen.
struct ConnectedView: View {
    @State private var shown = false
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        VStack(spacing: 24) {
            Image(systemName: "checkmark").font(.system(size: 56, weight: .bold)).foregroundStyle(.onGo)
                .frame(width: 128, height: 128).background(.go, in: .rect(cornerRadius: 42))
                .scaleEffect(shown || still ? 1 : 0.6)
                .accessibilityHidden(true)
            Text("Connected").font(.largeTitle).fontWeight(.semibold).tracking(-0.8).foregroundStyle(.text)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(.ink)
        .onAppear {
            withAnimation(.bouncy(duration: 0.35)) { shown = true }
            AccessibilityNotification.Announcement(String(localized: "Connected")).post()
        }
    }
}
