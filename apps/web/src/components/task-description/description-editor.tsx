import { uploadTaskAttachmentMutation } from "@bessel/client";
import { useMutation } from "@tanstack/react-query";
import { Editor } from "@tiptap/core";
import { Slice } from "@tiptap/pm/model";
import {
  type Ref,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { QuietButton } from "@/components/ui-kit";
import { client } from "@/lib/client";
import { descriptionExtensions, type ImageHost } from "./extensions";
import {
  type ImageMarker,
  imageIds,
  isPending,
  mapMarkers,
  pendingId,
} from "./image-marker";
import { parseMarkdown, writeMarkdown } from "./markdown";
import { TaskImage } from "./task-image";

export interface DescriptionEditorHandle {
  /** Adds the images at the cursor, or last when the text isn't being edited, and says so when there are none. */
  addFiles: (files: readonly File[]) => void;
  /** Every upload is done, so the text has no image that isn't saved. */
  settled: () => Promise<void>;
  text: () => string;
  focused: () => boolean;
  /** The images waiting for the task to exist, by the id they have in the text. */
  waiting: () => ReadonlyMap<string, File>;
}

/** The images among what was pasted. A picture of the text it comes with, as from Word, isn't one. */
function pastedImages(data: DataTransfer | null): File[] {
  const files = Array.from(data?.items ?? [])
    .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
    .map((item) => item.getAsFile())
    .filter((file): file is File => file !== null);
  const text = data?.getData("text/plain").trim() ?? "";
  return text === "" || files.some((file) => file.name === text) ? files : [];
}

const isBlank = ({ state: { doc } }: Editor) =>
  doc.childCount === 1 &&
  doc.child(0).type.name === "paragraph" &&
  doc.child(0).content.size === 0;

interface ShownImage {
  key: number;
  dom: HTMLElement;
  marker: ImageMarker;
}

/**
 * A task's description, edited where it's read and always looking the way it reads, as in Linear. It's kept as
 * Markdown, which is only written again when something is changed. Without a task yet, images wait in `waiting`.
 */
export default function DescriptionEditor({
  ref,
  taskId,
  value,
  onChange,
  onFocusChange,
  onSubmit,
  onUploaded,
  placeholder,
}: {
  ref?: Ref<DescriptionEditorHandle>;
  taskId: string | null;
  value: string;
  onChange: (text: string) => void;
  onFocusChange?: (focused: boolean) => void;
  /** Ctrl or Cmd and Enter. */
  onSubmit?: () => void;
  onUploaded?: (attachmentId: string) => void;
  placeholder: string;
}) {
  const parent = useRef<HTMLDivElement>(null);
  const view = useRef<Editor | null>(null);
  const text = useRef(value);
  const files = useRef(new Map<string, File>());
  const inFlight = useRef(new Set<Promise<void>>());
  /** How the editor writes what it was given: only a difference from this is a change. */
  const asWritten = useRef("");
  const [empty, setEmpty] = useState(value.trim() === "");
  const [images, setImages] = useState<ShownImage[]>([]);

  const upload = useMutation({
    ...uploadTaskAttachmentMutation({ client }),
    meta: { errorToast: false },
  });

  /** Changes the images' markers, also when the task was closed while one was uploading. */
  const changeMarkers = (
    change: (marker: ImageMarker) => ImageMarker | null,
  ) => {
    const editor = view.current;
    if (!editor) {
      text.current = mapMarkers(text.current, change);
      return;
    }
    const { tr } = editor.state;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name !== "taskImage") return;
      const marker = node.attrs as ImageMarker;
      const next = change(marker);
      if (next === marker) return;
      const at = tr.mapping.map(pos);
      if (next) tr.setNodeMarkup(at, undefined, next);
      else tr.delete(at, at + node.nodeSize);
    });
    if (tr.docChanged) editor.view.dispatch(tr.setMeta("addToHistory", false));
  };

  const send = (file: File, tempId: string) => {
    if (taskId === null) return;
    const done: Promise<void> = upload
      .mutateAsync({ client, path: { task_id: taskId }, body: { file } })
      .then(
        ({ id }) => {
          files.current.set(id, file);
          changeMarkers((m) => (m.id === tempId ? { ...m, id } : m));
          latest.current.onUploaded?.(id);
        },
        () => {
          toast.error(`Couldn't add ${file.name}`);
          changeMarkers((m) => (m.id === tempId ? null : m));
        },
      )
      .finally(() => inFlight.current.delete(done));
    inFlight.current.add(done);
  };

  const addFiles = (added: readonly File[], at?: number) => {
    const editor = view.current;
    if (!editor || added.length === 0) return;
    const pictures = added.filter((file) => file.type.startsWith("image/"));
    if (pictures.length < added.length)
      toast.error("Only images can be added to a task");
    if (pictures.length === 0) return;

    const images = pictures.map((file) => {
      const id = pendingId();
      files.current.set(id, file);
      send(file, id);
      return {
        type: "paragraph",
        content: [
          {
            type: "taskImage",
            attrs: { id, name: file.name, width: null, crop: null },
          },
        ],
      };
    });
    const { doc, selection } = editor.state;
    const pos = at ?? (editor.isFocused ? selection.to : doc.content.size);
    const $pos = doc.resolve(pos);
    // Below the line it's dropped on, or in its place when that line is empty.
    const here = $pos.parent.isTextblock;
    const range =
      here && $pos.parent.content.size === 0
        ? { from: $pos.before(), to: $pos.after() }
        : here
          ? $pos.after()
          : pos;
    editor
      .chain()
      .insertContentAt(range, [...images, { type: "paragraph" }])
      .scrollIntoView()
      .run();
  };

  const latest = useRef({
    onChange,
    onFocusChange,
    onSubmit,
    onUploaded,
    addFiles,
  });
  latest.current = { onChange, onFocusChange, onSubmit, onUploaded, addFiles };

  useLayoutEffect(() => {
    if (!parent.current) return;
    let nextKey = 0;
    const host: ImageHost = {
      show: (dom, marker) =>
        setImages((shown) =>
          shown.some((image) => image.dom === dom)
            ? shown.map((image) =>
                image.dom === dom ? { ...image, marker } : image,
              )
            : [...shown, { key: nextKey++, dom, marker }],
        ),
      hide: (dom) =>
        setImages((shown) => shown.filter((image) => image.dom !== dom)),
    };
    const editor = new Editor({
      element: parent.current,
      injectCSS: false,
      extensions: descriptionExtensions(host, () =>
        latest.current.onSubmit?.(),
      ),
      content: parseMarkdown(text.current),
      editorProps: {
        attributes: {
          role: "textbox",
          "aria-multiline": "true",
          "aria-label": "Description",
          spellcheck: "true",
          class:
            "whitespace-pre-wrap break-words caret-primary outline-none [font-variant-ligatures:none]",
        },
        clipboardTextSerializer: (slice, { state }) =>
          slice.content.firstChild?.isInline ||
          state.selection.$from.parent.type.spec.code
            ? slice.content.textBetween(0, slice.content.size, "\n", "\n")
            : writeMarkdown(state.schema.nodes.doc.create(null, slice.content)),
        clipboardTextParser: (pasted, _at, _plain, { state }) =>
          Slice.maxOpen(
            state.schema.nodeFromJSON(parseMarkdown(pasted)).content,
          ),
        handlePaste: (_, event) => {
          const pasted = pastedImages(event.clipboardData);
          if (pasted.length === 0) return false;
          latest.current.addFiles(pasted);
          return true;
        },
        handleDrop: (target, event) => {
          const dropped = Array.from(event.dataTransfer?.files ?? []);
          if (dropped.length === 0) return false;
          event.preventDefault();
          latest.current.addFiles(
            dropped,
            target.posAtCoords({ left: event.clientX, top: event.clientY })
              ?.pos,
          );
          return true;
        },
      },
      onUpdate: ({ editor: changed }) => {
        setEmpty(isBlank(changed));
        const next = writeMarkdown(changed.state.doc);
        // As it was saved, until something in it is another.
        if (next === asWritten.current) return;
        asWritten.current = next;
        text.current = next;
        latest.current.onChange(next);
        setRemoved(null);
      },
      onFocus: () => latest.current.onFocusChange?.(true),
      onBlur: () => latest.current.onFocusChange?.(false),
    });
    asWritten.current = writeMarkdown(editor.state.doc);
    view.current = editor;
    return () => {
      view.current = null;
      editor.destroy();
      setImages([]);
    };
    // The editor lives as long as the field; what changes is read through `latest`.
  }, []);

  useEffect(() => {
    const editor = view.current;
    if (value === text.current || !editor) return;
    text.current = value;
    const { schema, tr, doc } = editor.state;
    const next = schema.nodeFromJSON(parseMarkdown(value));
    asWritten.current = writeMarkdown(next);
    editor.view.dispatch(
      tr
        .replaceWith(0, doc.content.size, next.content)
        .setMeta("addToHistory", false),
    );
  }, [value]);

  useImperativeHandle(ref, () => ({
    addFiles: (added) => latest.current.addFiles(added),
    settled: async () => {
      while (inFlight.current.size > 0) await Promise.all(inFlight.current);
    },
    text: () => text.current,
    focused: () => view.current?.isFocused ?? false,
    waiting: () => {
      const inText = imageIds(text.current);
      return new Map(
        [...files.current].filter(([id]) => isPending(id) && inText.has(id)),
      );
    },
  }));

  /** Changes the image drawn in `dom`, and not another copy of it. Gives where it was. */
  const changeImage = (
    dom: HTMLElement,
    change: (marker: ImageMarker) => ImageMarker | null,
  ) => {
    const editor = view.current;
    if (!editor) return null;
    const { state } = editor;
    const from = editor.view.posAtDOM(dom, 0);
    const node = state.doc.nodeAt(from);
    if (node?.type.name !== "taskImage") return null;
    const marker = node.attrs as ImageMarker;
    const next = change(marker);
    editor.view.dispatch(
      next
        ? state.tr.setNodeMarkup(from, undefined, next)
        : state.tr.delete(from, from + node.nodeSize),
    );
    return { from, marker };
  };

  // Not a toast: nothing outside an open dialog can be pressed.
  const [removed, setRemoved] = useState<{
    from: number;
    marker: ImageMarker;
  } | null>(null);
  const putBack = () => {
    const editor = view.current;
    if (!editor || !removed) return;
    const { doc, tr, schema } = editor.state;
    const image = schema.nodes.taskImage.create(removed.marker);
    editor.view.dispatch(
      tr.insert(Math.min(removed.from, doc.content.size), image),
    );
    setRemoved(null);
  };

  return (
    <>
      <div data-image-room className="relative w-full">
        <div ref={parent} />
        {empty && (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 truncate text-muted"
          >
            {placeholder}
          </span>
        )}
      </div>
      {images.map(({ key, dom, marker }) =>
        createPortal(
          <TaskImage
            taskId={taskId}
            marker={marker}
            file={files.current.get(marker.id)}
            uploading={taskId !== null && isPending(marker.id)}
            onChange={(change) =>
              void changeImage(dom, (m) => ({ ...m, ...change }))
            }
            onRemove={() => setRemoved(changeImage(dom, () => null))}
          />,
          dom,
          key,
        ),
      )}
      {removed && (
        <div
          role="status"
          className="mt-2 flex w-fit items-center gap-1 rounded-lg bg-white/[0.03] py-1 pr-1 pl-3 text-12 text-muted"
        >
          Image removed
          <QuietButton onClick={putBack}>Undo</QuietButton>
        </div>
      )}
    </>
  );
}
