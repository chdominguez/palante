import SwiftUI

extension Font {
    static func code(_ style: Font.TextStyle, _ weight: Font.Weight = .regular) -> Font { .system(style, design: .monospaced, weight: weight) }
}

extension View {
    /// Two weights in the whole app: this one and regular.
    func strong() -> some View { fontWeight(.semibold) }
    func pill() -> some View {
        font(.callout).strong().padding(.horizontal, 16).frame(minHeight: 44).glassEffect(.regular.interactive(), in: .capsule)
    }
}

/// A round button with only an icon.
struct RoundButton: View {
    let icon: String
    let label: LocalizedStringKey
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            Image(systemName: icon).font(.body.weight(.semibold)).foregroundStyle(.text).frame(width: 44, height: 44).contentShape(.circle)
        }
        .buttonStyle(.plain)
        .glassEffect(.regular.interactive(), in: .circle)
        .accessibilityLabel(label)
    }
}

/// White on dark, dark on light: the button that goes on.
struct SolidButton: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.title3).strong()
            .frame(maxWidth: .infinity, minHeight: 60)
            .foregroundStyle(.ink)
            .background(.text, in: .rect(cornerRadius: 22))
            .opacity(!enabled ? 0.35 : configuration.isPressed ? 0.7 : 1)
            .contentShape(.rect(cornerRadius: 22))
    }
}
