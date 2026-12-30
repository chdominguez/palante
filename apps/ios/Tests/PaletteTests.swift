import Testing
import UIKit
@testable import Deck

/// Every text colour reads on every background it is put on, in light and in dark.
@Suite struct PaletteTests {
    @Test(arguments: [UIUserInterfaceStyle.light, .dark]) func everythingReads(_ style: UIUserInterfaceStyle) {
        let traits = UITraitCollection(userInterfaceStyle: style)
        func rgb(_ color: UIColor, over base: [CGFloat] = [0, 0, 0]) -> [CGFloat] {
            var (r, g, b, a): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
            color.resolvedColor(with: traits).getRed(&r, green: &g, blue: &b, alpha: &a)
            return zip([r, g, b], base).map { $0 * a + $1 * (1 - a) }
        }
        func light(_ c: [CGFloat]) -> CGFloat {
            let l = c.map { $0 <= 0.04045 ? $0 / 12.92 : pow(($0 + 0.055) / 1.055, 2.4) }
            return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]
        }
        func contrast(_ text: UIColor, _ back: UIColor) -> CGFloat {
            let (a, b) = (light(rgb(text)), light(rgb(back, over: rgb(.ink))))
            return (max(a, b) + 0.05) / (min(a, b) + 0.05)
        }
        for text in [UIColor.text, .body, .muted, .caution, .goText, .bad] {
            for back in [UIColor.ink, .card, .raised] { #expect(contrast(text, back) >= 4.5) }
        }
        for (text, back) in [(UIColor.onGo, UIColor.go), (.onGo, .cautionFill), (.ink, .text), (.body, .added), (.body, .removed), (.text, .knob)] {
            #expect(contrast(text, back) >= 4.5)
        }
    }
}
