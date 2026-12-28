import SwiftUI

/// A month's transactions by day, or every month's while searching, for all
/// accounts or one. Tapping one opens it, where its category can be changed.
struct TransactionsPage<Header: View>: View {
    let money: MoneyStore
    @Bindable var store: TransactionsStore
    let isActive: Bool
    @Binding var accountID: UUID?
    let onImport: (MoneyAccount) -> Void
    @ViewBuilder let header: Header

    @State private var search = ""
    /// The search once typing pauses, so each key doesn't send a request.
    @State private var appliedSearch = ""
    @State private var selected: SelectedTransaction?

    private var filter: TransactionFilter {
        TransactionFilter(month: money.month, accountID: accountID, search: appliedSearch)
    }

    private var isSearching: Bool { !filter.trimmedSearch.isEmpty }

    var body: some View {
        List {
            if store.failedFilter == filter, !store.hasLoaded(filter) {
                Section {
                    EmptyState(emoji: "📡", title: "Couldn't load transactions", detail: "Pull down to try again.")
                        .padding(.vertical, 40)
                        .listRowBackground(Color.clear)
                }
            }
            if store.hasLoaded(filter) {
                if store.transactions.isEmpty {
                    Section {
                        emptyState
                            .padding(.vertical, 40)
                            .listRowBackground(Color.clear)
                    }
                }
                ForEach(store.days) { day in
                    Section {
                        ForEach(day.transactions) { transaction in
                            Button {
                                selected = SelectedTransaction(id: transaction.id)
                            } label: {
                                TransactionRow(
                                    transaction: transaction,
                                    category: money.category(transaction.categoryId),
                                    accountName: accountID == nil ? money.account(transaction.bankAccountId)?.name : nil
                                )
                            }
                            .buttonStyle(.plain)
                            .listRowBackground(Theme.card)
                            .listRowSeparatorTint(Theme.border)
                        }
                    } header: {
                        dayHeading(day)
                    }
                }
                if store.transactions.count >= 300, isSearching {
                    Section {
                    } footer: {
                        Text("Showing the newest matches. Narrow the search to find older ones.")
                            .font(.note)
                            .foregroundStyle(Theme.mutedForeground)
                            .frame(maxWidth: .infinity)
                    }
                }
            }
        }
        .pageList()
        .contentMargins(.top, 0, for: .scrollContent)
        .scrollDismissesKeyboard(.immediately)
        .refreshable { await store.load(filter) }
        .stickyHeader {
            VStack(alignment: .leading, spacing: 12) {
                header
                if !isSearching {
                    MonthPager(month: money.month) { money.step($0) }
                }
                HStack(spacing: 8) {
                    searchField
                    accountMenu
                }
                if let accountID {
                    let account = money.account(accountID)
                    HStack {
                        Chip(text: account?.name ?? "One account", hue: PastelHue.forName("account"), systemImage: "xmark")
                            .onTapGesture { withAnimation(.snappy) { self.accountID = nil } }
                            .accessibilityAddTraits(.isButton)
                            .accessibilityLabel("Show all accounts")
                        if let account, account.isImportedFromKlarna {
                            Spacer(minLength: 0)
                            KlarnaImportButton { onImport(account) }
                        }
                    }
                }
            }
        }
        .background(Theme.background)
        .overlay {
            if !store.hasLoaded(filter), store.failedFilter != filter { ProgressView() }
        }
        .sheet(item: $selected) { selection in
            TransactionDetailView(store: store, money: money, transactionID: selection.id) { shop in
                accountID = nil
                search = shop
            }
        }
        .task(id: search) {
            try? await Task.sleep(for: .milliseconds(350))
            guard !Task.isCancelled else { return }
            appliedSearch = search
        }
        .onChange(of: filter) { _, new in
            Task { await store.loadIfStale(new) }
        }
        .refreshWhileVisible(isActive) {
            await money.loadOverviewIfStale()
            await store.loadIfStale(filter)
        }
        .loadErrorToast($store.loadError, isActive: isActive) { await store.retry() }
    }

    private func dayHeading(_ day: TransactionDay) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            SectionHeading(title: MoneyText.dayTitle(day.day))
            Spacer()
            ForEach(day.totals(leavingOut: money.excludedCategories), id: \.currency) { total in
                AmountText(minor: total.total, currency: total.currency, sign: true)
                    .font(.support)
                    .foregroundStyle(Theme.mutedForeground)
            }
        }
        .textCase(nil)
    }

    /// In the page rather than `.searchable`, like Contacts.
    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .foregroundStyle(Theme.mutedForeground)
            TextField("Search all months", text: $search)
                .submitLabel(.search)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
            if !search.isEmpty {
                Button {
                    search = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .foregroundStyle(Theme.faintForeground)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear search")
            }
        }
        .padding(.horizontal, 14)
        .frame(height: 44)
        .background(Theme.fill, in: Capsule())
    }

    private var accountMenu: some View {
        Menu {
            Button {
                accountID = nil
            } label: {
                if accountID == nil {
                    Label("All accounts", systemImage: "checkmark")
                } else {
                    Text("All accounts")
                }
            }
            ForEach(money.accounts) { account in
                Button {
                    accountID = account.id
                } label: {
                    if accountID == account.id {
                        Label(account.name, systemImage: "checkmark")
                    } else {
                        Text(account.name)
                    }
                }
            }
        } label: {
            Image(systemName: accountID == nil ? "line.3.horizontal.decrease" : "line.3.horizontal.decrease.circle.fill")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Theme.foreground)
                .frame(width: 44, height: 44)
                .background(Theme.fill, in: Circle())
        }
        .accessibilityLabel("Filter by account")
    }

    @ViewBuilder
    private var emptyState: some View {
        if isSearching {
            EmptyState(emoji: "🔍", title: "No matches", detail: "Try part of a shop's name as the bank writes it.")
        } else {
            EmptyState(emoji: "🧾", title: "Nothing in \(money.month.title)", detail: "Transactions show up here once your banks have sent them.")
        }
    }
}

private struct SelectedTransaction: Identifiable {
    let id: UUID
}

private struct TransactionRow: View {
    let transaction: MoneyTransaction
    let category: MoneyCategory?
    let accountName: String?

    var body: some View {
        HStack(spacing: 12) {
            TransactionIcon(transaction: transaction, category: category)
            VStack(alignment: .leading, spacing: 3) {
                Text(transaction.displayName)
                    .font(.reading)
                    .foregroundStyle(Theme.foreground)
                    .lineLimit(1)
                HStack(spacing: 5) {
                    Text(transaction.filedAs(category))
                        .lineLimit(1)
                    if let accountName {
                        Text("-")
                        Text(accountName)
                            .lineLimit(1)
                    }
                    if transaction.documentCount > 0 {
                        Image(systemName: "paperclip")
                            .accessibilityLabel("Has a receipt")
                    }
                }
                .font(.note)
                .foregroundStyle(Theme.mutedForeground)
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 2) {
                AmountText(minor: transaction.signedAmount, currency: transaction.currency, sign: true, exact: true)
                    .font(.reading)
                    .foregroundStyle(transaction.direction == .credit ? Theme.positive : Theme.foreground)
                if transaction.isCompanyMoney {
                    Text("Company")
                        .font(.note)
                        .foregroundStyle(Theme.mutedForeground)
                }
            }
        }
        .padding(.vertical, 2)
        .contentShape(Rectangle())
    }
}

// MARK: - Detail

struct TransactionDetailView: View {
    @Bindable var store: TransactionsStore
    let money: MoneyStore
    let transactionID: UUID
    /// Shows everything from the shop in the list behind.
    let onSeeAll: (String) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var documents: [MoneyDocument] = []
    @State private var history: ShopHistory?
    @State private var picksCategory = false
    /// How many others with the same text are filed differently, right after filing this one.
    @State private var others = 0
    @State private var isFilingOthers = false

    var body: some View {
        NavigationStack {
            if let transaction = store.transaction(transactionID) {
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        header(transaction)
                            .padding(.bottom, 8)
                        filing(transaction)
                        origin(transaction)
                        if !documents.isEmpty {
                            receipts
                        }
                    }
                    .padding(.horizontal, 16)
                }
                .endsAtItsContent()
                .background { wash(transaction) }
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button { dismiss() } label: { Image(systemName: "xmark") }
                            .accessibilityLabel("Close")
                    }
                }
                .task { documents = await store.documents(for: transaction) }
                .task {
                    let found = await store.history(of: transaction)
                    withAnimation(.snappy) { history = found }
                }
                .sheet(isPresented: $picksCategory) {
                    CategoryPicker(categories: money.categories, selected: transaction.categoryId) { file(transaction, under: $0) }
                }
            }
        }
        .halfSheet()
        .presentationCornerRadius(28)
        .alert("Something went wrong", isPresented: errorBinding) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(store.errorMessage ?? "")
        }
    }

    /// The category's colour as a glow behind the icon.
    private func wash(_ transaction: MoneyTransaction) -> some View {
        Theme.background
            .overlay(alignment: .top) {
                RadialGradient(colors: [transaction.tint(category(transaction)).opacity(0.32), .clear], center: .init(x: 0.5, y: 0.15), startRadius: 0, endRadius: 330)
                    .frame(height: 420)
            }
            .ignoresSafeArea()
    }

    private func category(_ transaction: MoneyTransaction) -> MoneyCategory? {
        money.category(transaction.categoryId)
    }

    private func file(_ transaction: MoneyTransaction, under categoryID: UUID?) {
        others = 0
        Task {
            guard let count = await store.setCategory(transaction, to: categoryID) else { return }
            money.transactionsChanged()
            // Taking the category off one says nothing about the rest.
            withAnimation(.snappy) { others = categoryID == nil ? 0 : count }
        }
    }

    private func fileOthers(_ transaction: MoneyTransaction) {
        guard let categoryID = transaction.categoryId else { return }
        isFilingOthers = true
        Task {
            defer { isFilingOthers = false }
            guard await store.fileAll(like: transaction, under: categoryID) else { return }
            money.transactionsChanged()
            withAnimation(.snappy) { others = 0 }
        }
    }

    private func header(_ transaction: MoneyTransaction) -> some View {
        VStack(spacing: 8) {
            TransactionIcon(transaction: transaction, category: category(transaction), size: 72)
                .padding(.top, Theme.pageTop)
                .padding(.bottom, 8)
            Text(transaction.displayName)
                .font(.reading)
                .foregroundStyle(Theme.foreground)
                .multilineTextAlignment(.center)
            AmountText(minor: transaction.signedAmount, currency: transaction.currency, sign: true, exact: true)
                .font(.amount)
                .minimumScaleFactor(0.5)
                .foregroundStyle(transaction.direction == .credit ? Theme.positive : Theme.foreground)
            Text(MoneyText.dayTitle(transaction.transactionDate))
                .font(.support)
                .foregroundStyle(Theme.mutedForeground)
        }
        .frame(maxWidth: .infinity)
    }

    private func filing(_ transaction: MoneyTransaction) -> some View {
        FactCard {
            if transaction.takesCategory {
                let category = category(transaction)
                Button { picksCategory = true } label: {
                    FactRow(label: "Category") {
                        HStack(spacing: 8) {
                            if let symbol = category.flatMap({ CategoryIcon.symbol(for: $0.name) }) {
                                Image(systemName: symbol)
                                    .accessibilityHidden(true)
                            }
                            Text(transaction.filedAs(category))
                                .lineLimit(1)
                        }
                        .foregroundStyle(category?.tint ?? Theme.primary)
                    }
                }
                .buttonStyle(.plain)
                if others > 0 {
                    Button { fileOthers(transaction) } label: {
                        Text(others == 1 ? "File 1 more like this the same way" : "File \(others) more like this the same way")
                    }
                    .buttonStyle(PillButtonStyle())
                    .disabled(isFilingOthers)
                    .padding(.bottom, 10)
                }
            } else {
                FactRow(label: "Kind") { Text(transaction.filedAs(nil)) }
            }
            if let history {
                FactRow(label: "\(transaction.direction == .debit ? "Paid" : "Received") since \(MonthKey.containing(history.since).title)") {
                    AmountText(minor: history.total, currency: transaction.currency)
                }
                Button {
                    onSeeAll(transaction.displayName)
                    dismiss()
                } label: {
                    HStack {
                        Text("See all \(history.count)")
                            .font(.fact)
                            .foregroundStyle(Theme.foreground)
                        Spacer()
                        Image(systemName: "chevron.right")
                            .font(.chevron)
                            .foregroundStyle(Theme.faintForeground)
                            .accessibilityHidden(true)
                    }
                    .frame(minHeight: 48)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
    }

    @ViewBuilder
    private func origin(_ transaction: MoneyTransaction) -> some View {
        let account = money.account(transaction.bankAccountId)
        let bankText = transaction.description.flatMap { $0 == transaction.displayName ? nil : $0 }
        let note = transaction.note.flatMap { $0.isEmpty ? nil : $0 }
        if account != nil || transaction.isCompanyMoney || bankText != nil || note != nil {
            FactCard {
                if let account {
                    FactRow(label: "Account") { Text(account.name).lineLimit(1) }
                }
                if transaction.isCompanyMoney {
                    FactRow(label: "Belongs to") { Text("The company") }
                }
                if let bankText {
                    FactRow(label: "From the bank") { Text(bankText) }
                }
                if let note {
                    FactRow(label: "Note") { Text(note) }
                }
            }
        }
    }

    private var receipts: some View {
        VStack(alignment: .leading, spacing: 10) {
            CardTitle(title: documents.count == 1 ? "Receipt" : "Receipts")
            ScrollView(.horizontal) {
                HStack(spacing: 10) {
                    ForEach(documents) { document in
                        DocumentThumbnail(store: store, document: document)
                    }
                }
            }
            .scrollIndicators(.hidden)
            .contentMargins(.all, 0, for: .scrollContent)
        }
    }

    private var errorBinding: Binding<Bool> {
        Binding(
            get: { store.errorMessage != nil },
            set: { if !$0 { store.errorMessage = nil } }
        )
    }
}

/// A receipt's first page, small.
private struct DocumentThumbnail: View {
    let store: TransactionsStore
    let document: MoneyDocument

    @State private var image: UIImage?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Group {
                if let image {
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFill()
                } else {
                    Image(systemName: document.contentType == "application/pdf" ? "doc.text" : "photo")
                        .font(.system(size: 26))
                        .foregroundStyle(Theme.faintForeground)
                }
            }
            .frame(width: 96, height: 128)
            .background(Theme.fill)
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            Text(document.filename)
                .font(.note)
                .foregroundStyle(Theme.mutedForeground)
                .lineLimit(1)
                .frame(width: 96, alignment: .leading)
        }
        .task { image = await store.thumbnail(document) }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(document.filename)
    }
}
