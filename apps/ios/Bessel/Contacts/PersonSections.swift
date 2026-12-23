import SwiftUI

/// What Bessel remembers about someone, under their contact: their own life,
/// what you did together, and what Claude knows.
struct PersonSections: View {
    let dossier: PersonDossier?
    let error: String?
    let contactHasBirthday: Bool

    @Environment(\.openURL) private var openURL
    @State private var expanded: Set<String> = []

    var body: some View {
        if let dossier {
            let lines = PersonText.lines(dossier, contactHasBirthday: contactHasBirthday)
            part("Their life", dossier.life) { eventRow($0) }
            part("You and them", dossier.timeline) { eventRow($0) }
            part("What Claude knows", lines, atFirst: 10) { lineRow($0) }
            part("Also mentioned in", dossier.mentions.map(PersonText.line)) { lineRow($0) }
            if dossier.life.isEmpty, dossier.timeline.isEmpty, lines.isEmpty, dossier.mentions.isEmpty {
                message("Nothing yet. Tell Claude about them and it shows up here.")
            }
        } else if let error {
            message(error)
        } else {
            Section {
                ProgressView()
                    .frame(maxWidth: .infinity)
                    .cardRow()
            } header: {
                SectionHeading(title: "What Claude knows")
            }
        }
    }

    private func message(_ text: String) -> some View {
        Section {
            Text(text)
                .foregroundStyle(Theme.mutedForeground)
                .cardRow()
        } header: {
            SectionHeading(title: "What Claude knows")
        }
    }

    /// A few rows, with the rest a tap away, so the page stays short.
    @ViewBuilder
    private func part<Item>(_ title: String, _ items: [Item], atFirst: Int = 5, @ViewBuilder row: @escaping (Item) -> some View) -> some View {
        if !items.isEmpty {
            let isLong = items.count > atFirst + 1
            let shown = isLong && !expanded.contains(title) ? Array(items.prefix(atFirst)) : items
            Section {
                ForEach(Array(shown.enumerated()), id: \.offset) { _, item in
                    row(item)
                        .cardRow()
                }
                if shown.count < items.count {
                    Button("Show all \(items.count)") {
                        withAnimation(.snappy) { _ = expanded.insert(title) }
                    }
                    .foregroundStyle(Theme.primary)
                    .cardRow()
                }
            } header: {
                SectionHeading(title: title)
            }
        }
    }

    private func eventRow(_ event: LifeEvent) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: event.systemImage)
                .font(.system(size: [.other, .unknown].contains(event.category) ? 6 : 15, weight: .medium))
                .foregroundStyle(Theme.faintForeground)
                .frame(width: 24, height: 22)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(event.isComing() ? "Coming up - \(event.when)" : event.when)
                    .font(.caption)
                    .foregroundStyle(Theme.mutedForeground)
                Text(event.title)
                    .foregroundStyle(Theme.foreground)
                    .fontWeight(event.importance >= 4 ? .semibold : .regular)
                if let detail = event.detail, !detail.isEmpty {
                    Text(detail)
                        .font(.subheadline)
                        .foregroundStyle(Theme.mutedForeground)
                }
                if let lookingBack = event.lookingBack {
                    Text(lookingBack)
                        .font(.subheadline)
                        .foregroundStyle(Theme.mutedForeground)
                }
                if let footnote = event.footnote {
                    Text(footnote)
                        .font(.caption)
                        .foregroundStyle(Theme.mutedForeground)
                }
            }
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private func lineRow(_ line: PersonLine) -> some View {
        if let url = line.url {
            Button { openURL(url) } label: { lineText(line, color: Theme.primary) }
                .buttonStyle(.plain)
        } else {
            lineText(line, color: Theme.foreground)
                .accessibilityElement(children: .combine)
        }
    }

    private func lineText(_ line: PersonLine, color: Color) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(line.isGuess ? "\(line.label) - a guess" : line.label)
                .font(.caption)
                .foregroundStyle(Theme.mutedForeground)
            Text(line.text)
                .foregroundStyle(color)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
    }
}
