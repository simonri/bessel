import SwiftUI

struct TaskFormView: View {
    let store: TasksStore
    let task: TaskItem

    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @Environment(ToastCenter.self) private var toasts

    @State private var title = ""
    @State private var taskDescription = ""
    @State private var status: TaskStatus = .todo
    @State private var priority = 0
    @State private var dueDate: Date?
    @State private var project = ""
    @State private var repeats: API.RruleFrequency?
    @State private var isSaving = false
    @State private var errorMessage: String?
    @State private var showingDatePicker = false
    /// What most tasks never need, open from the start when this one does.
    @State private var showsMore = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Title", text: $title, axis: .vertical)
                        .font(.title3.weight(.semibold))
                        .lineLimit(1...4)
                    TextField("Notes", text: $taskDescription, axis: .vertical)
                        .lineLimit(2...8)
                        .foregroundStyle(Theme.foreground)
                    ForEach(TextLink.all(in: "\(title)\n\(taskDescription)"), content: linkRow)
                }
                .listRowBackground(Theme.card)

                pickerSection("When") {
                    dueChips
                } rows: {
                    if showingDatePicker {
                        DatePicker("Due", selection: dueBinding, displayedComponents: .date)
                            .datePickerStyle(.graphical)
                            .listRowBackground(Theme.card)
                    }
                }

                Section {
                    suggestingField("Project", text: $project, suggestions: store.projects)
                } header: {
                    SectionHeading(title: "Project")
                }
                .listRowBackground(Theme.card)

                if showsMore {
                    pickerSection("Repeat") {
                        ChipRow(bleed: 16) {
                            repeatPill("Never", nil)
                            repeatPill("Every day", .daily)
                            repeatPill("Every week", .weekly)
                            repeatPill("Every month", .monthly)
                        }
                    }

                    pickerSection("Priority") {
                        HStack(spacing: 8) {
                            priorityPill("None", 0)
                            priorityPill("Low", 1)
                            priorityPill("Medium", 2)
                            priorityPill("High", 3)
                            priorityPill("Urgent", 4)
                        }
                    }

                    pickerSection("Status") {
                        HStack(spacing: 8) {
                            statusPill("To do", .todo)
                            statusPill("Doing", .inProgress)
                            statusPill("Review", .inReview)
                            statusPill("Done", .done)
                        }
                    }
                } else {
                    Section {
                        Button("Repeat, priority and status") { withAnimation(.snappy) { showsMore = true } }
                            .foregroundStyle(Theme.mutedForeground)
                    }
                    .listRowBackground(Theme.card)
                }

                if let errorMessage {
                    Section {
                        Label(errorMessage, systemImage: "exclamationmark.circle")
                            .font(.footnote)
                            .foregroundStyle(Theme.destructive)
                    }
                    .listRowBackground(Theme.card)
                }

                Section {
                    Button("Delete task", role: .destructive) {
                        dismiss()
                        store.delete(task, toasts: toasts)
                    }
                    .frame(maxWidth: .infinity)
                }
                .listRowBackground(Theme.card)
            }
            .scrollContentBackground(.hidden)
            .scrollDismissesKeyboard(.interactively)
            .dismissKeyboardOnOutsideTap()
            .listSectionSpacing(16)
            .background(Theme.background)
            .navigationTitle("Edit task")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    if isSaving {
                        ProgressView()
                    } else {
                        Button("Save", action: save)
                            .fontWeight(.semibold)
                            .disabled(title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
            }
            .onAppear(perform: populate)
        }
        .presentationDetents([.large])
        .presentationCornerRadius(28)
        .presentationDragIndicator(.hidden)
        .interactiveDismissDisabled(isSaving)
    }

    // MARK: - Pieces

    /// Text being edited can't be tapped as a link, so each one gets a row of its own.
    private func linkRow(_ link: TextLink) -> some View {
        Button { openURL(link.url) } label: {
            Label(link.label, systemImage: link.isEmail ? "envelope" : "link")
                .lineLimit(1)
                .truncationMode(.middle)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .tint(Theme.primary)
        .accessibilityAddTraits(.isLink)
        .contextMenu {
            Button { UIPasteboard.general.url = link.url } label: { Label("Copy", systemImage: "doc.on.doc") }
        }
    }

    /// Pills live in the section header: form rows are clipped to the rounded
    /// card, which cut off their edges and the selected outline.
    private func pickerSection(
        _ title: String,
        @ViewBuilder pills: () -> some View,
        @ViewBuilder rows: () -> some View = { EmptyView() }
    ) -> some View {
        Section {
            rows()
        } header: {
            VStack(alignment: .leading, spacing: 10) {
                SectionHeading(title: title)
                pills()
                    .padding(.horizontal, -16)
            }
            .textCase(nil)
            .padding(.bottom, 4)
        }
    }

    private func statusPill(_ label: String, _ value: TaskStatus) -> some View {
        FilterPill(title: label, isSelected: status == value) {
            withAnimation(.snappy) { status = value }
        }
    }

    private func repeatPill(_ label: String, _ value: API.RruleFrequency?) -> some View {
        FilterPill(title: label, isSelected: repeats == value) {
            withAnimation(.snappy) { repeats = value }
        }
    }

    private func priorityPill(_ label: String, _ value: Int) -> some View {
        Button {
            withAnimation(.snappy) { priority = value }
        } label: {
            VStack(spacing: 4) {
                Image(systemName: value == 0 ? "flag.slash" : "flag.fill")
                    .font(.system(size: 13))
                    .foregroundStyle(value == 0 ? Theme.faintForeground : Theme.priorityColor(value))
                Text(label)
                    .font(.caption.weight(.medium))
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                    .foregroundStyle(priority == value ? Theme.foreground : Theme.mutedForeground)
            }
            .dynamicTypeSize(...Chip.largestText)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 10)
            .background(priority == value ? Theme.card : Theme.fill, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .strokeBorder(priority == value ? Theme.primary.opacity(0.6) : .clear, lineWidth: 1.5)
            )
        }
        .buttonStyle(.plain)
    }

    private var dueChips: some View {
        let calendar = Calendar.current
        let today = calendar.startOfDay(for: Clock.wakingDay())
        let options: [(String, Date?)] = [
            ("Today", today),
            ("Tomorrow", calendar.date(byAdding: .day, value: 1, to: today)),
            ("Next week", QuickTask.parse("next week", projects: []).dueDate),
            ("No date", nil),
        ]
        // A picked date leads, so it's in view rather than past the screen edge.
        let leadsWithDate = isCustomDate && !showingDatePicker
        return ChipRow(bleed: 16) {
            if leadsWithDate { customDatePill(today: today) }
            ForEach(options, id: \.0) { label, date in
                FilterPill(title: label, isSelected: !showingDatePicker && sameDay(dueDate, date)) {
                    withAnimation(.snappy) {
                        dueDate = date
                        showingDatePicker = false
                    }
                }
            }
            if !leadsWithDate { customDatePill(today: today) }
        }
    }

    private func customDatePill(today: Date) -> some View {
        FilterPill(title: customDateLabel, isSelected: showingDatePicker || isCustomDate) {
            withAnimation(.snappy) {
                if dueDate == nil { dueDate = today }
                showingDatePicker.toggle()
            }
        }
    }

    private var isCustomDate: Bool {
        guard let dueDate else { return false }
        let days = TaskItem.daysUntil(dueDate)
        let nextWeek = QuickTask.parse("next week", projects: []).dueDate
        return days != 0 && days != 1 && !sameDay(dueDate, nextWeek)
    }

    private var customDateLabel: String {
        if isCustomDate, let dueDate { return dueDate.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day()) }
        return "Pick a date"
    }

    private var dueBinding: Binding<Date> {
        Binding(get: { dueDate ?? Clock.wakingDay() }, set: { dueDate = Calendar.current.startOfDay(for: $0) })
    }

    private func sameDay(_ lhs: Date?, _ rhs: Date?) -> Bool {
        switch (lhs, rhs) {
        case (nil, nil): true
        case let (lhs?, rhs?): Calendar.current.isDate(lhs, inSameDayAs: rhs)
        default: false
        }
    }

    private func suggestingField(_ label: String, text: Binding<String>, suggestions: [String]) -> some View {
        HStack {
            TextField(label, text: text)
            if !suggestions.isEmpty {
                Menu {
                    ForEach(suggestions, id: \.self) { suggestion in
                        Button(suggestion) { text.wrappedValue = suggestion }
                    }
                } label: {
                    Image(systemName: "chevron.up.chevron.down")
                        .font(.caption)
                        .foregroundStyle(Theme.mutedForeground)
                        .frame(width: 36, height: 36)
                        .contentShape(Rectangle())
                }
                .accessibilityLabel("Choose \(label.lowercased())")
            }
        }
    }

    // MARK: - Actions

    private func populate() {
        title = task.title
        taskDescription = task.description ?? ""
        status = task.status
        priority = task.priority
        dueDate = task.dueDate
        project = task.project ?? ""
        repeats = task.isRecurring ? task.rruleFrequency : nil
        showsMore = task.isRecurring || task.priority > 0 || task.status != .todo
    }

    private func save() {
        let trimmed = { (value: String) -> String? in
            let result = value.trimmingCharacters(in: .whitespacesAndNewlines)
            return result.isEmpty ? nil : result
        }
        // Sent as a whole: a field emptied in the form goes as an explicit null.
        var update = TaskUpdate(
            title: trimmed(title) ?? task.title,
            description: .some(trimmed(taskDescription)),
            status: status,
            priority: priority,
            dueDate: .some(dueDate),
            project: .some(trimmed(project))
        )
        // Only when changed, so an interval or weekday set on the desktop survives.
        let current = task.isRecurring ? task.rruleFrequency : nil
        if repeats != current {
            update.isRecurring = repeats != nil
            update.rruleFrequency = .some(repeats)
            update.rruleInterval = .some(repeats == nil ? nil : 1)
            update.rruleDayOfWeek = .some(nil)
            update.rruleDayOfMonth = .some(nil)
        }
        isSaving = true
        errorMessage = nil
        Task {
            defer { isSaving = false }
            do {
                try await store.update(task, with: update)
                dismiss()
            } catch {
                errorMessage = error.userMessage
            }
        }
    }
}
