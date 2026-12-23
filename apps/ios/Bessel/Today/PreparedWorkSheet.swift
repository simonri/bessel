import SwiftUI

/// What Claude did the first part of, in full: take it over, send it back or drop it.
struct PreparedWorkSheet: View {
    let work: PreparedWork
    let store: TodayStore
    let onApproved: () -> Void

    @State private var isChanging = false
    @State private var note = ""
    @State private var isSending = false
    @FocusState private var isFocused: Bool
    @Environment(\.dismiss) private var dismiss
    @Environment(ToastCenter.self) private var toasts

    private var trimmedNote: String { note.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(work.title)
                            .font(.title2.weight(.bold))
                            .foregroundStyle(Theme.foreground)
                        Text(work.why)
                            .font(.subheadline)
                            .foregroundStyle(Theme.mutedForeground)
                    }
                    MarkdownText(work.result)
                        .foregroundStyle(Theme.foreground)
                        .textSelection(.enabled)
                        .card()
                    if let unsure = work.unsure, !unsure.isEmpty {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Not certain").font(.subheadline.weight(.semibold))
                            Text(unsure).font(.subheadline)
                        }
                        .foregroundStyle(Theme.pastel(75))
                        .padding(16)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Theme.pastelWash(75), in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                    }
                }
                .padding(16)
            }
            .background(Theme.background)
            .safeAreaInset(edge: .bottom) { actions }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button { dismiss() } label: { Image(systemName: "xmark") }
                        .accessibilityLabel("Close")
                }
            }
            .navigationBarTitleDisplayMode(.inline)
        }
        .disabled(isSending)
        .alert("Something went wrong", isPresented: Binding(
            get: { store.errorMessage != nil },
            set: { if !$0 { store.errorMessage = nil } }
        )) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(store.errorMessage ?? "")
        }
    }

    private var actions: some View {
        VStack(alignment: .leading, spacing: 10) {
            if isChanging {
                TextField("What should be different?", text: $note, axis: .vertical)
                    .lineLimit(1...5)
                    .focused($isFocused)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
                    .background(Theme.fill, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                HStack(spacing: 6) {
                    Button("Send back") { send { await store.sendBack(work, note: trimmedNote, toasts: toasts) } }
                        .buttonStyle(PillButtonStyle(isProminent: true))
                        .disabled(trimmedNote.isEmpty)
                    Button("Cancel") { withAnimation(.snappy) { isChanging = false } }
                        .buttonStyle(QuietButtonStyle())
                }
            } else {
                Text(work.approveDetail)
                    .font(.footnote)
                    .foregroundStyle(Theme.mutedForeground)
                Button {
                    send {
                        guard await store.approve(work, toasts: toasts) else { return false }
                        onApproved()
                        return true
                    }
                } label: {
                    Text(work.approveLabel).frame(maxWidth: .infinity)
                }
                .buttonStyle(PillButtonStyle(isProminent: true))
                HStack(spacing: 8) {
                    Button {
                        withAnimation(.snappy) { isChanging = true }
                        isFocused = true
                    } label: {
                        Text("Change something").frame(maxWidth: .infinity)
                    }
                    Button {
                        send { await store.discard(work, toasts: toasts) }
                    } label: {
                        Text("Not needed").frame(maxWidth: .infinity)
                    }
                }
                .buttonStyle(PillButtonStyle())
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.card)
    }

    /// Closes when it went through; otherwise the sheet stays, to try again.
    private func send(_ action: @escaping () async -> Bool) {
        isSending = true
        Task {
            if await action() { dismiss() }
            isSending = false
            await store.loadIfStale()
        }
    }
}
