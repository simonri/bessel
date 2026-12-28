import PhotosUI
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
    @State private var images: TaskImages
    @State private var caret = NotesCaret()
    @State private var opened: OpenedImage?
    @State private var picked: [PhotosPickerItem] = []
    @State private var isPicking = false
    /// Not in the text, from before images could be.
    @State private var loose: [String]
    /// As it was before an image was removed.
    @State private var beforeRemoval: (notes: String, loose: [String])?
    /// Reading what was picked or pasted, which isn't in the notes yet.
    @State private var isAdding = false
    @State private var imageError: String?

    private struct OpenedImage: Identifiable { let id: String }

    init(store: TasksStore, task: TaskItem) {
        self.store = store
        self.task = task
        let inText = ImageMarker.ids(in: task.description ?? "")
        _images = State(initialValue: store.images(of: task))
        _loose = State(initialValue: task.attachments.map { $0.id.uuidString.lowercased() }.filter { !inText.contains($0) })
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Title", text: $title, axis: .vertical)
                        .font(.lead)
                        .lineLimit(1...4)
                    NotesEditor(text: notesBinding, images: images, version: images.version, caret: caret) { opened = OpenedImage(id: $0) } onPasteImages: { pasted in
                        Task { await add(pasted.compactMap { $0.pngData() }) }
                    }
                    .frame(minHeight: 48, alignment: .top)
                    ForEach(loose, id: \.self, content: looseImage)
                    if beforeRemoval != nil {
                        HStack {
                            Text("Image removed")
                                .foregroundStyle(Theme.mutedForeground)
                            Spacer()
                            Button("Undo", action: undoRemoval)
                                .buttonStyle(.borderless)
                        }
                        .font(.support)
                    }
                    if let imageError {
                        Text(imageError)
                            .font(.note)
                            .foregroundStyle(Theme.destructive)
                    }
                    Button {
                        imageError = nil
                        isPicking = true
                    } label: {
                        Label { Text("Add image") } icon: { Image(systemName: "photo").foregroundStyle(Theme.mutedForeground) }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.borderless)
                    .tint(Theme.mutedForeground)
                    ForEach(TextLink.all(in: "\(title)\n\(ImageMarker.map(taskDescription) { _ in nil })"), content: linkRow)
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
                            .font(.note)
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
                            .disabled(isAdding || title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
            }
            .onAppear(perform: populate)
            .photosPicker(isPresented: $isPicking, selection: $picked, matching: .images)
            .onChange(of: picked) { _, items in
                guard !items.isEmpty else { return }
                picked = []
                Task { await addPicked(items) }
            }
            .onChange(of: ImageMarker.ids(in: taskDescription).union(loose), initial: true) { _, ids in images.load(ids) }
            .fullScreenCover(item: $opened, content: viewer)
            .onDisappear { if opened == nil, !isPicking { images.close(before: [], kept: nil) } }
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
                    .font(.note)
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
                        .font(.chevron)
                        .foregroundStyle(Theme.mutedForeground)
                        .frame(width: 36, height: 36)
                        .contentShape(Rectangle())
                }
                .accessibilityLabel("Choose \(label.lowercased())")
            }
        }
    }

    // MARK: - Images

    private var notesBinding: Binding<String> {
        Binding(get: { taskDescription }, set: {
            taskDescription = $0
            beforeRemoval = nil
        })
    }

    private func marker(_ id: String) -> ImageMarker? {
        ImageMarker.all(in: taskDescription).first { $0.marker.id == id }?.marker
    }

    @ViewBuilder
    private func viewer(_ opened: OpenedImage) -> some View {
        let marker = marker(opened.id)
        if case let .image(image) = images.shown[opened.id] {
            TaskImageViewer(
                image: image, marker: marker ?? ImageMarker(id: opened.id, name: "Image"),
                onChange: marker == nil ? nil : { changed in
                    taskDescription = ImageMarker.map(taskDescription) { $0.id == changed.id ? changed : $0 }
                },
                onRemove: { remove(opened.id) }
            )
        } else {
            VStack(spacing: 20) {
                EmptyState(emoji: "🖼️", title: "Couldn't load the image", detail: "It may have been deleted.")
                Button("Remove it from the notes") {
                    remove(opened.id)
                    self.opened = nil
                }
                Button("Close") { self.opened = nil }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Theme.background)
        }
    }

    private func looseImage(_ id: String) -> some View {
        Button { opened = OpenedImage(id: id) } label: {
            if case let .image(image) = images.shown[id] {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFit()
                    .frame(maxWidth: image.size.width, alignment: .leading)
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            } else {
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .fill(Theme.fill)
                    .frame(height: 160)
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Image")
    }

    private func remove(_ id: String) {
        let before = (taskDescription, loose)
        loose.removeAll { $0 == id }
        taskDescription = ImageMarker.map(taskDescription) { $0.id == id ? nil : $0 }
        beforeRemoval = before
    }

    private func undoRemoval() {
        guard let beforeRemoval else { return }
        taskDescription = beforeRemoval.notes
        loose = beforeRemoval.loose
        self.beforeRemoval = nil
    }

    private func addPicked(_ items: [PhotosPickerItem]) async {
        isAdding = true
        defer { isAdding = false }
        var files: [Data] = []
        for item in items {
            if let data = try? await item.loadTransferable(type: Data.self) { files.append(data) }
        }
        if files.count < items.count { imageError = "Couldn't read the image." }
        await add(files)
    }

    private func add(_ files: [Data]) async {
        isAdding = true
        defer { isAdding = false }
        images.onUploaded = { pending, id in
            if id == nil { imageError = "Couldn't add the image. Try again." }
            let change = { (marker: ImageMarker) -> ImageMarker? in
                guard marker.id == pending else { return marker }
                guard let id else { return nil }
                var saved = marker
                saved.id = id
                return saved
            }
            taskDescription = ImageMarker.map(taskDescription, change)
            beforeRemoval = beforeRemoval.map { (ImageMarker.map($0.notes, change), $0.loose) }
            if opened?.id == pending { opened = id.map(OpenedImage.init) }
        }
        for file in files {
            let marker = await images.add(file) { marker in
                let added = ImageMarker.insert(marker, into: taskDescription, at: caret.offset)
                caret.offset = added.end
                taskDescription = added.text
            }
            if marker == nil { imageError = "Couldn't read the image." }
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
            description: nil,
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
            imageError = nil
            images.mayBeSaved = true
            await images.settled()
            guard imageError == nil else {
                images.mayBeSaved = false
                return
            }
            let notes = trimmed(ImageMarker.map(taskDescription) { $0.isPending ? nil : $0 })
            update.description = .some(notes)
            do {
                try await store.update(task, with: update)
                let before = ImageMarker.ids(in: task.description ?? "").union(task.attachments.map { $0.id.uuidString.lowercased() })
                images.close(before: before, kept: ImageMarker.ids(in: notes ?? "").union(loose))
                dismiss()
            } catch {
                errorMessage = error.userMessage
            }
        }
    }
}
