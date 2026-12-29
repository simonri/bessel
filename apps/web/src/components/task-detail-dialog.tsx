import type { TaskSchema, TaskUpdate } from "@bessel/client";
import {
  completeTaskMutation,
  deleteTaskAttachmentMutation,
  deleteTaskMutation,
  getTaskOptions,
  listProjectsOptions,
  reopenTaskMutation,
  updateTaskMutation,
} from "@bessel/client";
import { Button } from "@bessel/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@bessel/ui/components/dialog";
import { INLINE_FIELD_STYLE } from "@bessel/ui/lib/control-style";
import { cn } from "@bessel/ui/lib/utils";
import { useMutation, useQuery } from "@tanstack/react-query";
import { format, formatDistanceToNow } from "date-fns";
import { CheckCircle2, Copy, RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import type { DescriptionEditorHandle } from "@/components/task-description/description-editor";
import { DescriptionField } from "@/components/task-description/description-field";
import { ReturnedNote } from "@/components/tasks/returned-note";
import {
  AssigneePicker,
  DuePicker,
  PriorityPicker,
  ProjectPicker,
  PropertyRow,
  RepeatPicker,
  StatusPicker,
  type TaskStatusValue,
} from "@/components/tasks/task-properties";
import {
  STATUS_FIELDS,
  taskMutationOptions,
  useTaskCacheHelpers,
} from "@/hooks/use-task-cache";
import { client } from "@/lib/client";
import { buildTaskPrompt, copyText, isDoneStatus } from "@/lib/task-format";

const EDITOR = cn(
  INLINE_FIELD_STYLE,
  "w-full resize-none field-sizing-content",
);

/** The title, edited in place: Enter or leaving the field saves, Escape puts it back, an empty one is refused. */
function TitleField({
  title,
  onSave,
}: {
  title: string;
  onSave: (title: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);
  // Read on unmount, which can take the field away (closing the modal) before it loses focus.
  const latest = useRef({ editing, draft, saved: title });
  latest.current.editing = editing;
  latest.current.draft = draft;

  useEffect(() => {
    if (!latest.current.editing) setDraft(title);
    latest.current.saved = title;
  }, [title]);

  const commit = () => {
    const next = latest.current.draft.trim();
    latest.current.editing = false;
    setEditing(false);
    if (next && next !== latest.current.saved) {
      latest.current.saved = next;
      onSave(next);
    } else {
      setDraft(latest.current.saved);
    }
  };
  useEffect(() => () => void (latest.current.editing && commit()), []);

  return (
    <DialogTitle className="pr-8 type-heading leading-snug break-words">
      {editing ? (
        <textarea
          // biome-ignore lint/a11y/noAutofocus: opened by the user's click on the title
          autoFocus
          aria-label="Title"
          rows={1}
          value={draft}
          onFocus={(e) =>
            e.currentTarget.setSelectionRange(draft.length, draft.length)
          }
          onChange={(e) => setDraft(e.target.value.replace(/\n/g, " "))}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            } else if (e.key === "Escape") {
              latest.current.editing = false;
              setDraft(latest.current.saved);
              setEditing(false);
            }
          }}
          onBlur={commit}
          className={cn(EDITOR, "-mx-1 px-1")}
        />
      ) : (
        <button
          type="button"
          onClick={() => setEditing(true)}
          title="Edit title"
          className="-mx-1 w-[calc(100%+0.5rem)] cursor-text rounded-md px-1 text-left transition-colors hover:bg-white/[0.06]"
        >
          {title}
        </button>
      )}
    </DialogTitle>
  );
}

function Timestamps({ task }: { task: TaskSchema }) {
  const rows: [string, string][] = [
    ["Created", format(new Date(task.created_at), "d MMM yyyy")],
  ];
  if (task.modified_at)
    rows.push([
      "Updated",
      Date.now() - new Date(task.modified_at).getTime() < 60_000
        ? "Just now"
        : formatDistanceToNow(new Date(task.modified_at), { addSuffix: true }),
    ]);
  if (task.completed_at && isDoneStatus(task.status))
    rows.push([
      "Completed",
      format(new Date(task.completed_at), "d MMM yyyy, HH:mm"),
    ]);
  return (
    <dl className="space-y-1 border-t border-white/[0.07] pt-3 text-12">
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-3">
          <dt className="text-muted">{label}</dt>
          <dd className="truncate text-soft">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function TaskDetailDialog({
  task,
  projects,
  onUpdate,
  onStatusChange,
  onComplete,
  onReopen,
  onDelete,
  onSaveDescription,
  onDeleteAttachment,
  completePending,
  reopenPending,
}: {
  task: TaskSchema;
  projects: string[];
  onUpdate: (body: TaskUpdate) => void;
  onStatusChange: (status: TaskStatusValue) => void;
  onComplete: () => void;
  onReopen: () => void;
  onDelete: () => void;
  onSaveDescription: (description: string | null) => Promise<unknown>;
  onDeleteAttachment: (attachmentId: string) => void;
  completePending: boolean;
  reopenPending: boolean;
}) {
  const status = task.status ?? "todo";
  const isDone = isDoneStatus(status);
  const description = useRef<DescriptionEditorHandle>(null);
  const [dropping, setDropping] = useState(false);

  return (
    <DialogContent
      className="gap-0 overflow-hidden p-0 sm:max-w-3xl"
      // An image can be dropped anywhere on the task.
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDropping(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          setDropping(false);
      }}
      onDrop={(e) => {
        setDropping(false);
        const files = Array.from(e.dataTransfer.files);
        // The text took it already, where it was dropped.
        if (files.length === 0 || e.defaultPrevented) return;
        e.preventDefault();
        description.current?.addFiles(files);
      }}
      // Opening shows the task; editing starts only on a click.
      onOpenAutoFocus={(e) => e.preventDefault()}
      // Escape in a field leaves the field (its own handler puts the text back) instead of closing the task.
      onEscapeKeyDown={(e) => {
        const active = document.activeElement;
        if (!(active instanceof HTMLElement)) return;
        if (active.matches("input, textarea")) e.preventDefault();
        if (active.matches(".ProseMirror")) {
          e.preventDefault();
          active.blur();
        }
      }}
    >
      <DialogDescription className="sr-only">Task details</DialogDescription>
      {dropping && (
        <div className="pointer-events-none absolute inset-2 z-20 flex items-end justify-center rounded-lg border border-dashed border-white/25 bg-black/40 pb-20">
          <span className="rounded-lg bg-popover px-3 py-2 text-13 text-strong">
            Drop the image to add it
          </span>
        </div>
      )}
      <div
        data-testid="task-body"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        <div className="flex flex-col md:min-h-[24rem] md:flex-row">
          <div className="min-w-0 flex-1 space-y-6 px-5 pt-5 pb-6 md:px-7 md:pt-6">
            <TitleField
              title={task.title}
              onSave={(title) => onUpdate({ title })}
            />
            <ReturnedNote task={task} onUpdate={onUpdate} />
            <section>
              <DescriptionField
                ref={description}
                task={task}
                onSave={onSaveDescription}
                onDeleteAttachment={onDeleteAttachment}
              />
            </section>
          </div>

          <aside
            aria-label="Properties"
            className="space-y-3 border-t border-white/[0.07] bg-white/[0.03] px-5 py-4 md:w-64 md:shrink-0 md:border-t-0 md:border-l md:px-5 md:pt-14 md:pb-6"
          >
            <PropertyRow label="Status">
              <StatusPicker status={status} onChange={onStatusChange} />
            </PropertyRow>
            {!isDone && (
              <PropertyRow label="Who">
                <AssigneePicker
                  task={task}
                  onChange={(assignee) => onUpdate({ assignee })}
                />
              </PropertyRow>
            )}
            <PropertyRow label="Priority">
              <PriorityPicker
                priority={task.priority ?? 0}
                onChange={(priority) => onUpdate({ priority })}
              />
            </PropertyRow>
            <PropertyRow label="Due">
              <DuePicker
                due={task.due_date}
                onChange={(due_date) => onUpdate({ due_date })}
              />
            </PropertyRow>
            <PropertyRow label="Repeats">
              <RepeatPicker task={task} onChange={onUpdate} />
            </PropertyRow>
            <PropertyRow label="Project">
              <ProjectPicker
                project={task.project}
                projects={projects}
                onChange={(project) => onUpdate({ project })}
              />
            </PropertyRow>
            <Timestamps task={task} />
          </aside>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-white/[0.07] px-5 py-3">
        {!isDone ? (
          <Button
            size="sm"
            className="text-12"
            onClick={onComplete}
            disabled={completePending}
          >
            <CheckCircle2 className="mr-1.5 size-3.5" />
            Mark as done
          </Button>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            className="text-12"
            onClick={onReopen}
            disabled={reopenPending}
          >
            <RotateCcw className="mr-1.5 size-3.5" />
            Reopen task
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="text-12"
          onClick={() => {
            copyText(buildTaskPrompt(task))
              .then(() => toast.success("Copied to clipboard"))
              .catch(() => toast.error("Couldn't copy"));
          }}
        >
          <Copy className="mr-1.5 size-3.5" />
          Copy to prompt
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto text-12 text-muted hover:text-danger"
          onClick={onDelete}
        >
          <Trash2 className="mr-1.5 size-3.5" />
          Delete task
        </Button>
      </div>
    </DialogContent>
  );
}

// ---------------------------------------------------------------------------
// Self-contained controller — fetches the task by id and owns its own
// mutations, so it can be mounted anywhere (Tasks route, a Claude terminal
// widget's attach button, ...) with just a task id.
// ---------------------------------------------------------------------------

export function TaskDetailDialogController({
  taskId,
  onOpenChange,
}: {
  taskId: string | null;
  onOpenChange: (open: boolean) => void;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const cache = useTaskCacheHelpers();

  const { data: task } = useQuery({
    ...getTaskOptions({
      client,
      path: { task_id: taskId ?? "" },
    }),
    enabled: taskId != null,
  });
  const { data: projectsData } = useQuery({
    ...listProjectsOptions({ client }),
    enabled: taskId != null,
  });
  const projects = (projectsData ?? []).map((p) => p.name);

  const completeMutation = useMutation({
    ...completeTaskMutation({ client }),
    ...taskMutationOptions,
    onMutate: async ({ path }) => {
      const previous = await cache.cancelAndGet(path.task_id);
      cache.patchTask(path.task_id, (t) => ({
        ...t,
        status: "done",
        completed_at: new Date(),
      }));
      onOpenChange(false);
      return { previous };
    },
    onError: (_err, { path }, context) => {
      cache.restoreFields(path.task_id, context?.previous, STATUS_FIELDS);
      toast.error("Action failed");
    },
    onSettled: () => cache.settle(),
  });

  const reopenMutation = useMutation({
    ...reopenTaskMutation({ client }),
    ...taskMutationOptions,
    onMutate: async ({ path }) => {
      const previous = await cache.cancelAndGet(path.task_id);
      cache.patchTask(path.task_id, (t) => ({
        ...t,
        status: "todo",
        completed_at: null,
      }));
      return { previous };
    },
    onError: (_err, { path }, context) => {
      cache.restoreFields(path.task_id, context?.previous, STATUS_FIELDS);
      toast.error("Action failed");
    },
    onSettled: () => cache.settle(),
  });

  const updateMutation = useMutation({
    ...updateTaskMutation({ client }),
    ...taskMutationOptions,
    onMutate: async ({ path, body }) => {
      const previous = await cache.cancelAndGet(path.task_id);
      cache.patchTask(path.task_id, (t) => ({ ...t, ...body }) as TaskSchema);
      return { previous };
    },
    onError: (_err, { path, body }, context) => {
      cache.restoreFields(
        path.task_id,
        context?.previous,
        Object.keys(body) as (keyof TaskSchema)[],
      );
      toast.error("Couldn't save the change");
    },
    onSettled: () => cache.settle(),
  });

  // A failed delete brings the task back with the refetch in settle().
  const deleteMutation = useMutation({
    ...deleteTaskMutation({ client }),
    ...taskMutationOptions,
    onMutate: async ({ path }) => {
      await cache.cancel();
      cache.removeTask(path.task_id);
      setConfirmDelete(false);
      onOpenChange(false);
    },
    onError: () => toast.error("Action failed"),
    onSettled: () => cache.settle(),
  });

  const deleteAttachmentMutation = useMutation({
    ...deleteTaskAttachmentMutation({
      client,
    }),
    ...taskMutationOptions,
    onMutate: async ({ path }) => {
      const previous = await cache.cancelAndGet(path.task_id);
      cache.patchTask(path.task_id, (t) => ({
        ...t,
        attachments: (t.attachments ?? []).filter(
          (a) => a.id !== path.attachment_id,
        ),
      }));
      return { previous };
    },
    onError: (_err, { path }, context) => {
      cache.restoreFields(path.task_id, context?.previous, ["attachments"]);
      toast.error("Couldn't remove the image");
    },
    onSettled: () => cache.settle(),
  });

  const update = (body: TaskUpdate) =>
    task && updateMutation.mutate({ client, path: { task_id: task.id }, body });
  const complete = () =>
    task && completeMutation.mutate({ client, path: { task_id: task.id } });
  const reopen = () =>
    task && reopenMutation.mutate({ client, path: { task_id: task.id } });

  // Done goes through complete, which also adds a routine's next occurrence; a done task is reopened before it
  // moves to another open status.
  const changeStatus = (next: TaskStatusValue) => {
    if (!task) return;
    if (next === "done") return complete();
    if (next === "cancelled") return update({ status: next });
    if (isDoneStatus(task.status)) {
      reopen();
      if (next !== "todo") update({ status: next });
      return;
    }
    update({ status: next });
  };

  return (
    <>
      <Dialog open={taskId != null && !!task} onOpenChange={onOpenChange}>
        {task && (
          <TaskDetailDialog
            task={task}
            projects={projects}
            onUpdate={update}
            onStatusChange={changeStatus}
            onComplete={complete}
            onReopen={reopen}
            onDelete={() => setConfirmDelete(true)}
            onSaveDescription={(description) =>
              updateMutation.mutateAsync({
                client,
                path: { task_id: task.id },
                body: { description },
              })
            }
            onDeleteAttachment={(attachmentId) =>
              deleteAttachmentMutation.mutate({
                client,
                path: { task_id: task.id, attachment_id: attachmentId },
              })
            }
            completePending={completeMutation.isPending}
            reopenPending={reopenMutation.isPending}
          />
        )}
      </Dialog>

      <ConfirmDeleteDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete task?"
        confirmLabel="Delete task"
        description={
          <>
            &ldquo;{task?.title}&rdquo; will be permanently removed. This
            can&rsquo;t be undone.
          </>
        }
        onConfirm={() =>
          task && deleteMutation.mutate({ client, path: { task_id: task.id } })
        }
        isPending={deleteMutation.isPending}
      />
    </>
  );
}
