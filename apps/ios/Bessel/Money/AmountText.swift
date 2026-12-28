import SwiftUI

/// An amount on the money pages, on one line and with digits that line up.
struct AmountText: View {
    let minor: Int
    var currency = "SEK"
    var compact = false
    var sign = false
    var exact = false

    var body: some View {
        Text(MoneyFormat.kr(minor, currency: currency, compact: compact, sign: sign, exact: exact))
            .monospacedDigit()
            .lineLimit(1)
    }
}
