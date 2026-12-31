import SwiftUI

/// One answer. The knob goes with the finger and paints the lane; pulled the other way it uncovers the question.
struct LaneView: View {
    enum Look { case option, other, send }

    let label: String
    var sub: String?
    var look = Look.option
    var risky = false
    var star = false
    /// Points the finger has moved it. Right is an answer, left a question.
    var push: CGFloat = 0
    var ready = false
    var sent = false
    /// Words that were heard and wait here.
    var said = false
    /// They were written, not heard.
    var typed = false
    /// A box to mark, one of several.
    var tick = false
    var chosen = false
    var nudges = 0
    var lines: Int? = 2

    @State private var width: CGFloat = 340
    @ScaledMetric(relativeTo: .title3) private var scaled = 44
    @Environment(\.dynamicTypeSize) private var size
    /// The words need the room more than it does.
    private var knob: CGFloat { min(scaled, 64) }
    private let gap: CGFloat = 7

    private var x: CGFloat { max(0, push) }
    private var pull: CGFloat { max(0, -push) }
    private var on: Bool { sent || (ready && push > 0) }
    private var paint: Color { risky && !on ? .cautionFill : .go }

    var body: some View {
        content(ink: said ? .ink : look == .other ? .muted : .text, soft: .muted)
            .background(said ? Color.text : Color.card)
            .overlay { painted }
            .overlay(alignment: .trailing) { question }
            .overlay(alignment: .leading) { handle }
            .clipShape(.rect(cornerRadius: gap + 15))
            .overlay { RoundedRectangle(cornerRadius: gap + 15).strokeBorder(.line) }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .keyframeAnimator(initialValue: 0.0, trigger: nudges) { view, x in view.offset(x: x) } keyframes: { _ in
                SpringKeyframe(16, duration: 0.12)
                SpringKeyframe(0, duration: 0.3, spring: .bouncy)
            }
    }

    private func content(ink: Color, soft: Color) -> some View {
        // With the largest text the marks go under the words, or no word would fit.
        let row = size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 12))
        return row {
            VStack(alignment: .leading, spacing: 1) {
                Text(label).font(.title3).strong().foregroundStyle(ink).lineLimit(said ? 4 : lines).minimumScaleFactor(0.85)
                if let sub, !sub.isEmpty { Text(sub).font(.subheadline).foregroundStyle(soft).lineLimit(2) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if risky || star || (chosen && !tick) {
                HStack(spacing: 12) {
                    if risky { Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(soft == .muted ? .caution : soft) }
                    if chosen, !tick { Image(systemName: "checkmark").strong().foregroundStyle(soft == .muted ? .goText : soft) }
                    if star { Image(systemName: "star.fill").foregroundStyle(soft == .muted ? .goText : soft) }
                }
            }
        }
        .padding(.leading, gap + knob + 14)
        .padding(.trailing, 18)
        .padding(.vertical, gap)
        .frame(minHeight: knob + gap * 2)
        .offset(x: x * 0.06 - pull)
    }

    /// The same lane in the colour of the answer, uncovered as far as the knob goes.
    private var painted: some View {
        content(ink: .onGo, soft: .onGo)
            .background(paint)
            .mask(alignment: .leading) { Rectangle().frame(width: sent ? width : x > 0 ? x + knob + gap * 2 : 0) }
            .opacity(sent ? 1 : min(1, x / 14))
            .animation(.smooth(duration: 0.18), value: sent)
            .animation(.smooth(duration: 0.15), value: on)
            .accessibilityHidden(true)
    }

    @ViewBuilder private var handle: some View {
        if tick { mark } else { grip }
    }

    private var mark: some View {
        Image(systemName: "checkmark")
            .font(.callout.weight(.bold)).foregroundStyle(.onGo).opacity(chosen ? 1 : 0)
            .frame(width: knob * 0.64, height: knob * 0.64)
            .background(chosen ? Color.go : .clear, in: .rect(cornerRadius: 9))
            .overlay { if !chosen { RoundedRectangle(cornerRadius: 9).strokeBorder(x > 0 ? Color.onGo : .muted, lineWidth: 2) } }
            .frame(width: knob, height: knob)
            .offset(x: x)
            .padding(.leading, gap)
    }

    private var grip: some View {
        let bright = look == .other && !said
        return Image(systemName: on ? "checkmark" : look == .other ? (said && !typed ? "mic.fill" : "pencil") : "chevron.right.2")
            .contentTransition(.symbolEffect(.replace))
            .font(.body.weight(.bold))
            .foregroundStyle(x > 0 || sent ? (risky && !on ? .cautionFill : .go) : bright || said ? .ink : .text)
            .frame(width: knob, height: knob)
            .background(x > 0 || sent ? Color.onGo : said ? .clear : bright ? .text : .knob, in: .rect(cornerRadius: 15))
            .scaleEffect(ready && push > 0 ? 1.06 : 1)
            .animation(.bouncy(duration: 0.2), value: ready)
            .offset(x: sent ? width - knob - gap * 2 : x - pull)
            .animation(.smooth(duration: 0.18), value: sent)
            .padding(.leading, gap)
    }

    private var question: some View {
        Image(systemName: "questionmark.bubble.fill")
            .font(.title2)
            .foregroundStyle(.ink.opacity(ready ? 1 : 0.55))
            .scaleEffect(ready && pull > 0 ? 1.15 : 1)
            .animation(.bouncy(duration: 0.2), value: ready)
            .frame(width: pull)
            .frame(maxHeight: .infinity)
            .background(.text)
            .clipped()
            .accessibilityHidden(true)
    }
}
