import SwiftUI

extension View {
    /// The round + in the corner, and the card it opens for adding a task.
    func quickAddTask(to store: TasksStore, confirms: Bool = false, opensOn trigger: Int = 0) -> some View {
        modifier(QuickAddTask(store: store, confirms: confirms, trigger: trigger))
    }
}

private struct QuickAddTask: ViewModifier {
    let store: TasksStore
    let confirms: Bool
    /// Opens the card when it changes, for a button elsewhere on the page.
    let trigger: Int

    @State private var composing = false
    @State private var draft = ""
    @FocusState private var isFocused: Bool

    func body(content: Content) -> some View {
        content
            .overlay {
                // While composing, a tap anywhere outside the card just closes it.
                if composing {
                    Color.clear
                        .contentShape(Rectangle())
                        .onTapGesture {
                            isFocused = false
                            withAnimation(.snappy) { composing = false }
                        }
                }
            }
            .overlay(alignment: .bottomTrailing) {
                if !composing {
                    FloatingAddButton(label: "New task") {
                        withAnimation(.snappy) { composing = true }
                    }
                    .padding(.trailing, 16)
                    .padding(.bottom, 12)
                    .transition(.scale.combined(with: .opacity))
                }
            }
            .safeAreaInset(edge: .bottom) {
                if composing {
                    TaskComposer(store: store, confirms: confirms, text: $draft, isFocused: $isFocused)
                        .padding(.horizontal, 10)
                        .padding(.bottom, 8)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                }
            }
            .onChange(of: trigger) { withAnimation(.snappy) { composing = true } }
            .onChange(of: isFocused) { _, focused in
                if !focused { withAnimation(.snappy) { composing = false } }
            }
    }
}

/// Quick add for tasks. Understands "fri", "#project" and "!".
private struct TaskComposer: View {
    let store: TasksStore
    /// Says where the task went, on a page that may not show it.
    let confirms: Bool
    @Binding var text: String
    var isFocused: FocusState<Bool>.Binding

    @State private var isSaving = false
    @Environment(ToastCenter.self) private var toasts
    /// The project picked from the chip; a "#project" in the text wins over it.
    @State private var chosenProject: String?
    /// "New project…" was picked, so a "#name" typed after it is that project
    /// when sent, without a second tap.
    @State private var namingProject = false

    init(store: TasksStore, confirms: Bool, text: Binding<String>, isFocused: FocusState<Bool>.Binding) {
        self.store = store
        self.confirms = confirms
        _text = text
        self.isFocused = isFocused
        _chosenProject = State(initialValue: store.projectFilter.count == 1 ? store.projectFilter.first : nil)
    }

    private var parsed: QuickTask {
        QuickTask.parse(text, projects: store.projects)
    }

    var body: some View {
        Composer(placeholder: "Task name", text: $text, isFocused: isFocused, isSending: isSaving, onSubmit: submit) {
            let tokens = parsed.tokens
            if parsed.project == nil {
                projectMenu
            }
            if let tag = newProjectTag {
                Button {
                    adopt(tag)
                } label: {
                    Chip(text: "New project \(tag)", hue: PastelHue.forName(tag), systemImage: "plus", isSelected: false)
                }
                .buttonStyle(.plain)
            }
            if tokens.isEmpty {
                Chip(text: "Try \"fri\" or \"!\"", hue: 32, systemImage: "calendar", isSelected: false)
            }
            ForEach(Array(tokens.enumerated()), id: \.offset) { _, token in
                switch token.kind {
                case .due:
                    Chip(text: token.label, hue: 32, systemImage: "calendar")
                case .project:
                    Chip(text: token.label, hue: PastelHue.forName(token.label), systemImage: "number")
                case .priority:
                    Chip(text: token.label, hue: 15, systemImage: "flag.fill")
                }
            }
        }
    }

    private var projectMenu: some View {
        Menu {
            Picker("Project", selection: $chosenProject) {
                Text("No project").tag(String?.none)
                ForEach(pickableProjects, id: \.self) { project in
                    Text(project).tag(Optional(project))
                }
            }
            Divider()
            Button {
                startNamingProject()
            } label: {
                Label("New project…", systemImage: "plus")
            }
        } label: {
            Chip(text: chosenProject ?? "No project", hue: PastelHue.forName(chosenProject ?? ""), systemImage: "number", isSelected: chosenProject != nil)
        }
        .menuOrder(.fixed)
        .accessibilityLabel("Project")
    }

    /// A "#tag" that isn't one of your projects yet: offered as a new one
    /// rather than read as one, since a tag can just be part of the title.
    private var newProjectTag: String? {
        guard parsed.project == nil else { return nil }
        return text.split(whereSeparator: \.isWhitespace)
            .first { $0.hasPrefix("#") && $0.count > 1 }
            .map { String($0.dropFirst()) }
    }

    private var pickableProjects: [String] {
        guard let chosenProject, !store.projects.contains(chosenProject) else { return store.projects }
        return store.projects + [chosenProject]
    }

    /// Types the "#" for them: the name goes straight into the task box.
    private func startNamingProject() {
        namingProject = true
        let spaced = text.isEmpty || text.hasSuffix(" ") ? text : text + " "
        text = spaced + "#"
        isFocused.wrappedValue = true
    }

    private func adopt(_ tag: String) {
        chosenProject = tag
        text = text.split(whereSeparator: \.isWhitespace)
            .filter { $0 != "#\(tag)" }
            .joined(separator: " ")
    }

    private func submit() {
        var project = chosenProject
        var line = text
        if namingProject, let tag = newProjectTag {
            project = tag
            line = text.split(whereSeparator: \.isWhitespace).filter { $0 != "#\(tag)" }.joined(separator: " ")
        }
        let task = QuickTask.parse(line, projects: store.projects)
        guard !task.title.isEmpty, !isSaving else { return }
        isSaving = true
        let draft = TaskCreate(
            title: task.title,
            description: nil,
            status: .todo,
            priority: task.priority,
            dueDate: task.dueDate,
            project: task.project ?? project
        )
        Task {
            defer { isSaving = false }
            do {
                let sent = try await store.create(draft)
                // Before closing: the composer leaves the screen with its focus.
                if !sent {
                    toasts.show("Saved on your phone. It'll be added when you're back online.")
                } else if confirms {
                    toasts.show("Added to your tasks")
                }
                text = ""
                namingProject = false
                isFocused.wrappedValue = false
            } catch {
                store.errorMessage = error.userMessage
            }
        }
    }
}
