import SwiftUI
import UIKit

/// An image over the whole screen, with what can be done to it.
struct TaskImageViewer: View {
    let image: UIImage
    let marker: ImageMarker
    /// Nil for an image that isn't in the text, which has nowhere to keep its size.
    let onChange: ((ImageMarker) -> Void)?
    let onRemove: () -> Void
    @State var isCropping = false

    @Environment(\.dismiss) private var dismiss
    @State private var isCopied = false

    private static let sizes: [(title: String, width: Double?)] = [("Small", 160), ("Medium", 240), ("Full size", nil)]

    var body: some View {
        if isCropping {
            CropView(image: image, saved: marker.crop) { crop in
                if let crop {
                    var changed = marker
                    changed.crop = crop.meaningful
                    onChange?(changed)
                }
                isCropping = false
            }
        } else {
            ZoomableImage(image: image.cropped(marker.crop), name: marker.name)
                .ignoresSafeArea()
                .background(.black)
                .overlay(alignment: .topTrailing) {
                    round("xmark", "Close") { dismiss() }.padding(16)
                }
                .overlay(alignment: .bottom) { actions.padding(.bottom, 16) }
                .environment(\.colorScheme, .dark)
                .haptic(.success, trigger: isCopied) { _, copied in copied }
        }
    }

    private var actions: some View {
        HStack(spacing: 12) {
            round(isCopied ? "checkmark" : "doc.on.doc", "Copy") {
                UIPasteboard.general.image = image.cropped(marker.crop)
                isCopied = true
            }
            if let onChange {
                round("crop", "Crop") { isCropping = true }
                Menu {
                    Picker("Size", selection: Binding(get: { marker.width }, set: { width in
                        var changed = marker
                        changed.width = width
                        onChange(changed)
                        dismiss()
                    })) {
                        ForEach(Self.sizes, id: \.title) { Text($0.title).tag($0.width) }
                    }
                } label: {
                    icon("arrow.up.left.and.arrow.down.right")
                }
                .accessibilityLabel("Size")
            }
            round("trash", "Remove") {
                onRemove()
                dismiss()
            }
        }
    }

    private func round(_ systemImage: String, _ label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) { icon(systemImage) }
            .buttonStyle(.plain)
            .accessibilityLabel(label)
    }

    private func icon(_ systemImage: String) -> some View {
        Image(systemName: systemImage)
            .font(.system(size: 17, weight: .semibold))
            .foregroundStyle(.white)
            .frame(width: 48, height: 48)
            .background(.ultraThinMaterial, in: Circle())
    }
}

/// Picks the part of an image to show. The file keeps the rest, so it can be brought back.
private struct CropView: View {
    let image: UIImage
    /// With nil when it's left as it was.
    let onDone: (ImageCrop?) -> Void
    @State private var crop: ImageCrop
    @State private var start: ImageCrop?

    private static let grips: [(edges: ImageCrop.Edges, at: UnitPoint)] = [
        ([.top, .left], .topLeading), (.top, .top), ([.top, .right], .topTrailing), (.right, .trailing),
        ([.bottom, .right], .bottomTrailing), (.bottom, .bottom), ([.bottom, .left], .bottomLeading), (.left, .leading),
    ]

    init(image: UIImage, saved: ImageCrop?, onDone: @escaping (ImageCrop?) -> Void) {
        self.image = image
        self.onDone = onDone
        _crop = State(initialValue: saved ?? .whole)
    }

    var body: some View {
        VStack(spacing: 24) {
            GeometryReader { room in
                let scale = min(room.size.width / image.size.width, room.size.height / image.size.height)
                area(CGSize(width: image.size.width * scale, height: image.size.height * scale))
                    .position(x: room.size.width / 2, y: room.size.height / 2)
            }
            HStack {
                Button("Cancel") { onDone(nil) }
                Spacer()
                Button("Whole image") { withAnimation(.snappy) { crop = .whole } }
                    .disabled(crop.meaningful == nil)
                Spacer()
                Button("Crop") { onDone(crop) }
                    .fontWeight(.semibold)
            }
            .tint(Theme.primary)
        }
        .padding(24)
        .background(.black)
        .environment(\.colorScheme, .dark)
    }

    private func area(_ size: CGSize) -> some View {
        let frame = CGRect(
            x: size.width * crop.x / 100, y: size.height * crop.y / 100, width: size.width * crop.width / 100, height: size.height * crop.height / 100
        )
        return Image(uiImage: image)
            .resizable()
            .frame(width: size.width, height: size.height)
            .overlay {
                Path { path in
                    path.addRect(CGRect(origin: .zero, size: size))
                    path.addRect(frame)
                }
                .fill(.black.opacity(0.6), style: FillStyle(eoFill: true))
            }
            .overlay(alignment: .topLeading) {
                Rectangle()
                    .strokeBorder(.white.opacity(0.8), lineWidth: 1)
                    .contentShape(Rectangle())
                    .gesture(drag([], in: size))
                    .overlay {
                        ForEach(Self.grips, id: \.edges) { grip in
                            Circle()
                                .fill(.white)
                                .frame(width: 14, height: 14)
                                .frame(width: 44, height: 44)
                                .contentShape(Rectangle())
                                .gesture(drag(grip.edges, in: size))
                                .position(x: frame.width * grip.at.x, y: frame.height * grip.at.y)
                        }
                    }
                    .frame(width: frame.width, height: frame.height)
                    .offset(x: frame.minX, y: frame.minY)
            }
            .accessibilityElement()
            .accessibilityLabel("The part of the image that shows")
    }

    private func drag(_ edges: ImageCrop.Edges, in size: CGSize) -> some Gesture {
        DragGesture(minimumDistance: 1, coordinateSpace: .global)
            .onChanged { value in
                let from = start ?? crop
                start = from
                let across = Double(value.translation.width / size.width) * 100
                let down = Double(value.translation.height / size.height) * 100
                crop = from.dragged(edges, by: across, down)
            }
            .onEnded { _ in start = nil }
    }
}

private struct ZoomableImage: UIViewRepresentable {
    let image: UIImage
    let name: String

    func makeUIView(context _: Context) -> ZoomView { ZoomView() }

    func updateUIView(_ view: ZoomView, context _: Context) {
        view.picture.image = image
        view.picture.isAccessibilityElement = true
        view.picture.accessibilityLabel = name
    }

    final class ZoomView: UIScrollView, UIScrollViewDelegate {
        let picture = UIImageView()

        init() {
            super.init(frame: .zero)
            delegate = self
            maximumZoomScale = 5
            showsVerticalScrollIndicator = false
            showsHorizontalScrollIndicator = false
            contentInsetAdjustmentBehavior = .never
            picture.contentMode = .scaleAspectFit
            addSubview(picture)
            let twice = UITapGestureRecognizer(target: self, action: #selector(toggleZoom))
            twice.numberOfTapsRequired = 2
            addGestureRecognizer(twice)
        }

        @available(*, unavailable)
        required init?(coder _: NSCoder) { fatalError() }

        override func layoutSubviews() {
            super.layoutSubviews()
            if zoomScale == 1 { picture.frame = bounds }
        }

        func viewForZooming(in _: UIScrollView) -> UIView? { picture }

        @objc private func toggleZoom() { setZoomScale(zoomScale > 1 ? 1 : 2.5, animated: true) }
    }
}
