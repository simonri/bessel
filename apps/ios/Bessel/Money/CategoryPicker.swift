import SwiftUI

/// Every category with its icon, group by group. A tap files and closes.
struct CategoryPicker: View {
    let categories: [MoneyCategory]
    let selected: UUID?
    let onPick: (UUID?) -> Void

    @Environment(\.dismiss) private var dismiss

    private static let columns = Array(repeating: GridItem(.flexible(), spacing: 8, alignment: .top), count: 3)

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    ForEach(CategoryGroup.pickable(categories)) { section in
                        VStack(alignment: .leading, spacing: 10) {
                            if let title = section.title {
                                SectionHeading(title: title)
                                    .padding(.leading, 4)
                            }
                            grid(section.categories)
                        }
                    }
                    if selected != nil {
                        Button("No category") { pick(nil) }
                            .buttonStyle(QuietButtonStyle())
                            .frame(maxWidth: .infinity)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, Theme.pageTop)
            }
            .endsAtItsContent()
            .background(Theme.background)
            .navigationTitle("Category")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button { dismiss() } label: { Image(systemName: "xmark") }
                        .accessibilityLabel("Close")
                }
            }
        }
        .presentationCornerRadius(28)
    }

    private func grid(_ categories: [MoneyCategory]) -> some View {
        LazyVGrid(columns: Self.columns, spacing: 18) {
            ForEach(categories) { category in
                Button { pick(category.id) } label: { cell(category) }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(category.id == selected ? .isSelected : [])
            }
        }
        .card(padding: 16)
    }

    private func cell(_ category: MoneyCategory) -> some View {
        VStack(spacing: 8) {
            RoundIcon(symbol: CategoryIcon.symbol(for: category.name), name: category.name, tint: category.tint, size: 56)
                .overlay(alignment: .bottomTrailing) {
                    if category.id == selected {
                        CheckCircle(isChecked: true, size: 20)
                            .padding(2)
                            .background(Theme.card, in: Circle())
                            .offset(x: 4, y: 4)
                    }
                }
            Text(category.name)
                .font(.note)
                .foregroundStyle(Theme.foreground)
                .multilineTextAlignment(.center)
                .lineLimit(2)
        }
        .frame(maxWidth: .infinity)
        .contentShape(Rectangle())
    }

    private func pick(_ id: UUID?) {
        if id != selected { onPick(id) }
        dismiss()
    }
}
