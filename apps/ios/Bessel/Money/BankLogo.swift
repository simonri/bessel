import SwiftUI

/// The logo of the bank or app an account comes from.
struct AccountLogo: View {
    let account: MoneyAccount
    var size: CGFloat = 40

    var body: some View {
        BankLogo(name: account.sourceName, logo: account.source.logo, size: size)
    }
}

/// A known brand's own app icon, any other bank's listed logo whole on a white
/// tile, or its initials, as on the web (apps/web/src/components/bank-logo.tsx).
struct BankLogo: View {
    let name: String
    let logo: String?
    var size: CGFloat = 40

    /// Kept with the app: banks' listed logos are wide wordmarks, tiny in a square.
    private static let brands: Set<String> = ["avanza", "klarna", "marginalen", "montrose", "skandia"]

    /// "Klarna pay later" is Klarna's.
    static func brand(of name: String) -> String? {
        name.split(separator: " ").first.map { $0.lowercased() }.flatMap { brands.contains($0) ? $0 : nil }
    }

    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: size * 0.28, style: .continuous) }

    var body: some View {
        Group {
            if let brand = Self.brand(of: name) {
                Image("Brands/\(brand)")
                    .resizable()
                    .scaledToFill()
                    // So a dark one doesn't melt into the page.
                    .overlay(shape.strokeBorder(Theme.border))
            } else if let url = logo.flatMap(URL.init(string:)) {
                AsyncImage(url: url) { phase in
                    if let image = phase.image {
                        image
                            .resizable()
                            .scaledToFit()
                            .padding(3)
                            .frame(width: size, height: size)
                            .background(.white)
                    } else {
                        initials
                    }
                }
            } else {
                initials
            }
        }
        .frame(width: size, height: size)
        .clipShape(shape)
        .accessibilityHidden(true)
    }

    private var initials: some View {
        let hue = PastelHue.forName(name)
        return Text(ContactText.initials(name))
            .font(.system(size: size * 0.38, weight: .semibold, design: .rounded))
            .foregroundStyle(Theme.pastel(hue))
            .frame(width: size, height: size)
            .background(Theme.pastelWash(hue, strength: 1.4))
    }
}
