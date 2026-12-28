import SwiftUI

/// A category's icon. Categories are named by whoever uses them and the API keeps
/// no icon for them, so it's read from the name, in English or Swedish. A shop
/// often says what it is too: "NINA PHARMACY".
enum CategoryIcon {
    /// The first that fits wins, so what's told apart by one word comes before
    /// what shares the rest: "Car insurance" is insurance.
    static let known: [(symbol: String, words: [String])] = [
        ("umbrella.fill", ["insurance", "forsakring"]),
        ("arrow.uturn.backward", ["refund", "aterbetalning", "retur"]),
        ("building.columns.fill", ["tax", "taxes", "skatt", "bank", "fees", "avgift"]),
        ("repeat", ["subscription", "abonnemang", "prenumeration", "streaming"]),
        ("basket.fill", ["groceries", "grocery", "livsmedel", "matvaror", "dagligvaror", "mataffar", "supermarket", "stormarknad", "mart", "minimart"]),
        ("fork.knife", ["restaurant", "restaurang", "eating", "dining", "takeaway", "lunch", "food", "mat", "uteat"]),
        ("cup.and.saucer.fill", ["coffee", "cafe", "fika", "kaffe"]),
        ("wineglass.fill", ["alcohol", "drinks", "alkohol", "systembolaget", "bars", "nightlife", "uteliv", "krog"]),
        ("fuelpump.fill", ["fuel", "petrol", "gasoline", "bensin", "drivmedel", "laddning"]),
        ("parkingsign", ["parking", "parkering"]),
        ("car.fill", ["car", "bil", "taxi", "vehicle", "fordon"]),
        ("tram.fill", ["transport", "transit", "commute", "kollektivtrafik", "resekort", "pendling", "train", "trains", "rail", "tag", "buss", "bus"]),
        ("airplane", ["travel", "trip", "flight", "vacation", "holiday", "resa", "resor", "semester", "flyg"]),
        ("bed.double.fill", ["hotel", "hotels", "hotell", "hostel", "airbnb"]),
        ("bolt.fill", ["electricity", "utilities", "energy", "el", "elrakning", "energi"]),
        ("wifi", ["internet", "phone", "mobile", "telefon", "mobil", "bredband", "telecom"]),
        ("sofa.fill", ["furniture", "mobler", "inredning", "interior"]),
        ("house.fill", ["rent", "home", "house", "housing", "mortgage", "hyra", "hem", "hus", "bostad", "bolan", "hushall", "boende"]),
        ("pills.fill", ["pharmacy", "medicine", "apotek", "medicin"]),
        ("dumbbell.fill", ["gym", "fitness", "sport", "sports", "training", "traning"]),
        ("heart.fill", ["health", "spa", "doctor", "dentist", "halsa", "vard", "lakare", "tandlakare", "wellness"]),
        ("scissors", ["hair", "beauty", "skonhet", "frisor", "har", "smink", "makeup"]),
        ("tshirt.fill", ["clothes", "clothing", "fashion", "klader", "skor", "mode"]),
        ("desktopcomputer", ["electronics", "tech", "computer", "elektronik", "teknik", "dator", "software", "programvara"]),
        ("gift.fill", ["gift", "gifts", "present", "presents", "gava", "gavor", "donation", "charity", "valgorenhet"]),
        ("book.fill", ["book", "books", "education", "course", "school", "bok", "bocker", "utbildning", "skola", "kurs"]),
        ("gamecontroller.fill", ["entertainment", "game", "games", "gaming", "fun", "noje", "nojen", "spel", "underhallning", "hobby"]),
        ("music.note", ["music", "concert", "musik", "konsert"]),
        ("figure.and.child.holdinghands", ["children", "kids", "child", "family", "barn", "familj"]),
        ("pawprint.fill", ["pet", "pets", "dog", "cat", "djur", "husdjur", "hund", "katt"]),
        ("banknote.fill", ["salary", "wage", "wages", "income", "cash", "lon", "inkomst", "kontanter"]),
        ("chart.line.uptrend.xyaxis", ["investment", "investments", "stocks", "funds", "dividend", "investering", "aktier", "fonder", "utdelning"]),
        ("arrow.left.arrow.right", ["transfer", "transfers", "swish", "overforing", "mellan"]),
        ("dollarsign.circle.fill", ["saving", "savings", "spar", "sparande"]),
        ("creditcard.fill", ["loan", "debt", "credit", "lan", "skuld", "klarna", "card", "kort", "faktura"]),
        ("briefcase.fill", ["work", "business", "office", "services", "jobb", "foretag", "kontor", "arbete", "tjanster"]),
        ("ticket.fill", ["experiences", "tickets", "upplevelser", "biljetter"]),
        ("arrow.down.left", ["incoming"]),
        ("arrow.up.right", ["outgoing"]),
        ("bag.fill", ["shopping", "shop", "store"]),
    ]

    static func symbol(for name: String) -> String? {
        let words = name.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "en"))
            .split { !$0.isLetter }
            .map(String.init)
        return known.first { icon in
            icon.words.contains { known in
                // Long ones also inside a word: "hemförsäkring", "restaurants".
                words.contains { $0 == known || (known.count > 5 && $0.contains(known)) }
            }
        }?.symbol
    }
}

/// An icon on a soft round of its colour, or the first letters of `name`.
struct RoundIcon: View {
    let symbol: String?
    let name: String
    let tint: Color
    var size: CGFloat = 40

    var body: some View {
        Group {
            if let symbol {
                Image(systemName: symbol)
                    .font(.system(size: size * 0.42, weight: .medium))
            } else {
                Text(ContactText.initials(name))
                    .font(.system(size: size * 0.36, weight: .semibold))
            }
        }
        .foregroundStyle(tint)
        .frame(width: size, height: size)
        .background(tint.opacity(0.18), in: Circle())
        .accessibilityHidden(true)
    }
}

/// The shop's logo when the bank sent one, else how the transaction is filed,
/// else what the shop's name says it is, else its initials.
struct TransactionIcon: View {
    let transaction: MoneyTransaction
    let category: MoneyCategory?
    var size: CGFloat = 40

    var body: some View {
        if let url = transaction.logoUrl.flatMap(URL.init(string:)) {
            AsyncImage(url: url) { phase in
                if let image = phase.image {
                    image
                        .resizable()
                        .scaledToFit()
                        .frame(width: size, height: size)
                        .background(.white)
                        .clipShape(Circle())
                } else {
                    filed
                }
            }
            .frame(width: size, height: size)
            .accessibilityHidden(true)
        } else {
            filed
        }
    }

    private var filed: some View {
        RoundIcon(symbol: symbol, name: transaction.displayName, tint: transaction.tint(category), size: size)
    }

    private var symbol: String? {
        if transaction.transferId != nil { return "arrow.left.arrow.right" }
        if transaction.investmentKind != nil { return "chart.line.uptrend.xyaxis" }
        return CategoryIcon.symbol(for: category?.name ?? transaction.displayName)
    }
}

extension MoneyTransaction {
    /// The colour of how it's filed, and grey when it isn't.
    func tint(_ category: MoneyCategory?) -> Color {
        takesCategory ? category?.tint ?? Theme.mutedForeground : Theme.info
    }
}
