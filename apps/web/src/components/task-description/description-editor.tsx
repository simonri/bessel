import { uploadTaskAttachmentMutation } from "@bessel/client";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorSelection, EditorState, Transaction } from "@codemirror/state";
import {
  drawSelection,
  dropCursor,
  EditorView,
  keymap,
  placeholder as placeholderText,
} from "@codemirror/view";
import { useMutation } from "@tanstack/react-query";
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
import {
  findMarkers,
  formatMarker,
  type ImageMarker,
  imageIds,
  isPending,
  mapMarkers,
  pendingId,
} from "./image-marker";
import { descriptionPreview, type ImageHost } from "./preview";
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

const theme = EditorView.theme(
  {
    "&": { backgroundColor: "transparent", color: "inherit" },
    "&.cm-focused": { outline: "none" },
    ".cm-scroller": {
      fontFamily: "inherit",
      lineHeight: "inherit",
      overflow: "visible",
    },
    // Or a wide image makes the text as wide as itself.
    ".cm-content": {
      minWidth: "0",
      padding: "0",
      caretColor: "var(--primary)",
    },
    ".cm-line": { padding: "0" },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--primary)" },
    ".cm-placeholder": { color: "var(--text-color-muted)" },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
      {
        backgroundColor: "color-mix(in oklab, var(--primary) 35%, transparent)",
      },
  },
  { dark: true },
);

/** Puts the mark around what's selected, or takes it away again. */
function wrapWith(mark: string) {
  return (view: EditorView) => {
    view.dispatch(
      view.state.changeByRange(({ from, to }) => {
        const size = mark.length;
        const wrapped =
          view.state.sliceDoc(from - size, from) === mark &&
          view.state.sliceDoc(to, to + size) === mark;
        return wrapped
          ? {
              changes: [
                { from: from - size, to: from },
                { from: to, to: to + size },
              ],
              range: EditorSelection.range(from - size, to - size),
            }
          : {
              changes: [
                { from, insert: mark },
                { from: to, insert: mark },
              ],
              range: EditorSelection.range(from + size, to + size),
            };
      }),
    );
    return true;
  };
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

interface ShownImage {
  key: number;
  dom: HTMLElement;
  marker: ImageMarker;
}

/**
 * A task's description, edited where it's read, with its images in place. What it edits is the plain text
 * itself, so nothing it doesn't know about is lost. Without a task yet, images wait in `waiting`.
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
  const view = useRef<EditorView | null>(null);
  const text = useRef(value);
  const files = useRef(new Map<string, File>());
  const inFlight = useRef(new Set<Promise<void>>());
  const [images, setImages] = useState<ShownImage[]>([]);

  const upload = useMutation({
    ...uploadTaskAttachmentMutation({ client }),
    meta: { errorToast: false },
  });

  /** Changes the images' markers, also when the task was closed while one was uploading. */
  const changeMarkers = (
    change: (marker: ImageMarker) => ImageMarker | null,
    inHistory = false,
  ) => {
    const editor = view.current;
    if (!editor) {
      text.current = mapMarkers(text.current, change);
      return;
    }
    const changes = findMarkers(editor.state.doc.toString()).flatMap(
      ({ from, to, ...marker }) => {
        const next = change(marker);
        return next === marker
          ? []
          : [{ from, to, insert: next ? formatMarker(next) : "" }];
      },
    );
    if (changes.length > 0)
      editor.dispatch({
        changes,
        annotations: Transaction.addToHistory.of(inHistory),
      });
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

    const { state } = editor;
    const pos =
      at ?? (editor.hasFocus ? state.selection.main.head : state.doc.length);
    const line = state.doc.lineAt(pos);
    const markers = pictures.map((file) => {
      const id = pendingId();
      files.current.set(id, file);
      send(file, id);
      return formatMarker({ id, name: file.name, width: null, crop: null });
    });
    const insert = `${pos > line.from ? "\n" : ""}${markers.join("\n")}\n`;
    editor.dispatch({
      changes: { from: pos, insert },
      selection: { anchor: pos + insert.length },
      scrollIntoView: true,
      userEvent: "input.drop",
    });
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
    const editor = new EditorView({
      parent: parent.current,
      state: EditorState.create({
        doc: text.current,
        extensions: [
          history(),
          drawSelection(),
          dropCursor(),
          EditorView.lineWrapping,
          markdown({ base: markdownLanguage }),
          descriptionPreview(host),
          theme,
          placeholderText(placeholder),
          EditorView.contentAttributes.of({
            spellcheck: "true",
            "aria-multiline": "true",
            "aria-label": "Description",
          }),
          keymap.of([
            {
              key: "Mod-Enter",
              run: () => {
                latest.current.onSubmit?.();
                return true;
              },
            },
            { key: "Mod-b", run: wrapWith("**") },
            { key: "Mod-i", run: wrapWith("*") },
            ...historyKeymap,
            indentWithTab,
            ...defaultKeymap,
          ]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              text.current = update.state.doc.toString();
              latest.current.onChange(text.current);
              setRemoved(null);
            }
            if (update.focusChanged)
              latest.current.onFocusChange?.(update.view.hasFocus);
          }),
          EditorView.domEventHandlers({
            paste: (event) => {
              const pasted = pastedImages(event.clipboardData);
              if (pasted.length === 0) return false;
              latest.current.addFiles(pasted);
              return true;
            },
            drop: (event, target) => {
              const dropped = Array.from(event.dataTransfer?.files ?? []);
              if (dropped.length === 0) return false;
              latest.current.addFiles(
                dropped,
                target.posAtCoords({ x: event.clientX, y: event.clientY }) ??
                  undefined,
              );
              return true;
            },
          }),
        ],
      }),
    });
    view.current = editor;
    return () => {
      view.current = null;
      editor.destroy();
      setImages([]);
    };
    // The editor lives as long as the field; what changes is read through `latest`.
  }, []);

  useEffect(() => {
    if (value === text.current) return;
    text.current = value;
    const editor = view.current;
    editor?.dispatch({
      changes: { from: 0, to: editor.state.doc.length, insert: value },
      annotations: Transaction.addToHistory.of(false),
    });
  }, [value]);

  useImperativeHandle(ref, () => ({
    addFiles: (added) => latest.current.addFiles(added),
    settled: async () => {
      while (inFlight.current.size > 0) await Promise.all(inFlight.current);
    },
    text: () => text.current,
    focused: () => view.current?.hasFocus ?? false,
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
    const at = editor.posAtDOM(dom);
    const found = findMarkers(editor.state.doc.toString()).find(
      ({ from }) => from === at,
    );
    if (!found) return null;
    const { from, to, ...marker } = found;
    const next = change(marker);
    editor.dispatch({
      changes: { from, to, insert: next ? formatMarker(next) : "" },
      userEvent: next ? "input" : "delete",
    });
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
    editor.dispatch({
      changes: {
        from: Math.min(removed.from, editor.state.doc.length),
        insert: formatMarker(removed.marker),
      },
    });
    setRemoved(null);
  };

  return (
    <>
      <div ref={parent} data-image-room className="w-full" />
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
