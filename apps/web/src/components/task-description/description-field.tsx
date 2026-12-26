import type { TaskSchema } from "@bessel/client";
import { lazy, type Ref, Suspense, useEffect, useRef, useState } from "react";
import { linkify, shortLink } from "@/lib/linkify";
import type { DescriptionEditorHandle } from "./description-editor";
import { imageIds, isPending, mapMarkers } from "./image-marker";
import { TaskImage } from "./task-image";

/** Loaded with the first task that's opened: the editor is large. */
export const DescriptionEditor = lazy(() => import("./description-editor"));

/** Text with its web and email addresses as links, which open in a new tab (the desktop app hands them to the browser). */
function LinkifiedText({ text }: { text: string }) {
  return (
    <span>
      {linkify(text).map((part, i) =>
        part.type === "text" ? (
          part.text
        ) : (
          <a
            // biome-ignore lint/suspicious/noArrayIndexKey: parts are a fixed split of `text`
            key={i}
            href={part.href}
            target="_blank"
            rel="noopener noreferrer"
            title={part.href}
            onClick={(e) => e.stopPropagation()}
            className="text-info underline decoration-info/40 underline-offset-2 transition-colors hover:text-info hover:decoration-info"
          >
            {shortLink(part.href)}
          </a>
        ),
      )}
    </span>
  );
}

/** The text while the editor loads, laid out as it will be. */
export function DescriptionText({ text }: { text: string }) {
  return (
    <p className="whitespace-pre-wrap">
      <LinkifiedText text={mapMarkers(text, () => null)} />
    </p>
  );
}

/** The description of a saved task. Saves when you leave it, and at once when an image is changed on its own. */
export function DescriptionField({
  ref,
  task,
  onSave,
  onDeleteAttachment,
}: {
  ref?: Ref<DescriptionEditorHandle>;
  task: TaskSchema;
  onSave: (description: string | null) => Promise<unknown>;
  onDeleteAttachment: (attachmentId: string) => void;
}) {
  const saved = task.description ?? "";
  const [draft, setDraft] = useState(saved);
  const editor = useRef<DescriptionEditorHandle | null>(null);
  const state = useRef({ draft, saved });
  // Every image that has been in the text while the task was open: one that's gone when it closes is deleted.
  const seen = useRef(imageIds(saved));

  useEffect(() => {
    const { current } = state;
    const untouched = current.draft === current.saved;
    current.saved = saved;
    if (!untouched || current.draft.trim() === saved.trim()) return;
    current.draft = saved;
    seen.current = imageIds(saved);
    setDraft(saved);
  }, [saved]);

  const save = async () => {
    const handle = editor.current;
    await handle?.settled();
    const { current } = state;
    if (handle) current.draft = handle.text();
    const next = current.draft.trim();
    if (next === current.saved.trim()) return;
    const before = current.saved;
    current.saved = current.draft;
    try {
      await latest.current.onSave(next || null);
    } catch (error) {
      current.saved = before;
      throw error;
    }
  };

  // One at a time, so closing the task waits to hear whether the last save went through.
  const saving = useRef<Promise<void>>(Promise.resolve());
  const commit = () => {
    saving.current = saving.current.catch(() => {}).then(save);
    return saving.current;
  };

  const finish = async () => {
    await commit();
    const left = imageIds(state.current.draft);
    for (const id of seen.current)
      if (!isPending(id) && !left.has(id))
        latest.current.onDeleteAttachment(id);
  };

  const latest = useRef({ onSave, onDeleteAttachment, commit, finish });
  latest.current = { onSave, onDeleteAttachment, commit, finish };
  // A save that failed has said so, and leaves the images alone.
  useEffect(() => () => void latest.current.finish().catch(() => {}), []);

  const loose = (task.attachments ?? []).filter(
    ({ id }) => !seen.current.has(id),
  );

  return (
    <div className="-mx-2 rounded-md px-2 py-1.5 text-13 leading-relaxed text-normal">
      <Suspense fallback={<DescriptionText text={saved} />}>
        <DescriptionEditor
          ref={(handle) => {
            // Kept after it's gone, to read what was written last.
            if (handle) editor.current = handle;
            if (typeof ref === "function") ref(handle);
            else if (ref) ref.current = handle;
          }}
          taskId={task.id}
          value={draft}
          placeholder="Add a description, or drop an image…"
          onChange={(text) => {
            state.current.draft = text;
            for (const id of imageIds(text)) seen.current.add(id);
            setDraft(text);
            if (!editor.current?.focused())
              void latest.current.commit().catch(() => {});
          }}
          onFocusChange={(focused) => {
            if (!focused) void latest.current.commit().catch(() => {});
          }}
          onSubmit={() => void latest.current.commit().catch(() => {})}
          onUploaded={(id) => seen.current.add(id)}
        />
      </Suspense>
      {loose.length > 0 && (
        <div data-image-room className="mt-2 flex flex-col items-start gap-2">
          {loose.map(({ id, filename }) => (
            <TaskImage
              key={id}
              taskId={task.id}
              marker={{ id, name: filename, width: null, crop: null }}
              onRemove={() => onDeleteAttachment(id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
