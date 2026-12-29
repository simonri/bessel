import {
  approvePreparedWorkMutation,
  decideOnPreparedWorkMutation,
  listPreparedWorkOptions,
  listPreparedWorkQueryKey,
  type PreparedWorkSchema,
} from "@bessel/client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@bessel/ui/components/dialog";
import { ROW_STYLE } from "@bessel/ui/lib/control-style";
import { cn } from "@bessel/ui/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { useOpenPage } from "@/components/open-page-context";
import { Prose } from "@/components/prose";
import { TaskDetailDialogController } from "@/components/task-detail-dialog";
import {
  Card,
  CardList,
  PrimaryButton,
  QuietButton,
  SoftButton,
  TextInput,
} from "@/components/ui-kit";
import { useSettings } from "@/hooks/use-settings";
import { useTaskCacheHelpers } from "@/hooks/use-task-cache";
import { errorDetail } from "@/lib/api-error";
import { claudeStarts } from "@/lib/claude-tasks";
import { client } from "@/lib/client";

type Decision = { status: "changes" | "discarded"; note: string | null };

function PreparedDialog({
  work,
  pending,
  onApprove,
  onDecide,
  onClose,
}: {
  work: PreparedWorkSchema;
  pending: boolean;
  onApprove: (done?: boolean) => void;
  onDecide: (decision: Decision) => void;
  onClose: () => void;
}) {
  const [changing, setChanging] = useState(false);
  const [note, setNote] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onDecide({ status: "changes", note: note.trim() });
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{work.title}</DialogTitle>
          <DialogDescription>{work.why}</DialogDescription>
        </DialogHeader>
        <Prose text={work.result} className="text-13 text-normal" />
        {work.unsure && (
          <div className="rounded-lg bg-white/[0.06] p-3 text-13 text-normal">
            <p className="font-medium text-strong">Not certain</p>
            <p className="mt-1">{work.unsure}</p>
          </div>
        )}
        {changing ? (
          <form onSubmit={submit} className="flex flex-col gap-2.5">
            <TextInput
              autoFocus
              aria-label="What should be different"
              placeholder="What should be different?"
              value={note}
              maxLength={2000}
              onChange={(e) => setNote(e.target.value)}
            />
            <div className="flex items-center gap-1">
              <PrimaryButton
                type="submit"
                size="sm"
                disabled={pending || !note.trim()}
              >
                {work.assigned ? "Send back" : "Ask for changes"}
              </PrimaryButton>
              <QuietButton onClick={() => setChanging(false)}>
                Cancel
              </QuietButton>
            </div>
          </form>
        ) : (
          <div className="flex flex-col gap-2.5">
            <p className="text-13 text-muted">
              {work.assigned
                ? `You gave Claude "${work.task_title}". The result is kept in its notes. Nothing is sent, booked or paid.`
                : work.task_id
                  ? "Goes into the notes of the task it's for. Nothing is sent, booked or paid."
                  : `Becomes the task "${work.next_step}". Nothing is sent, booked or paid.`}
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              {work.assigned ? (
                <PrimaryButton
                  disabled={pending}
                  onClick={() => onApprove(true)}
                >
                  Done
                </PrimaryButton>
              ) : (
                <PrimaryButton disabled={pending} onClick={() => onApprove()}>
                  {work.task_id ? "Add to the task" : "Add to tasks"}
                </PrimaryButton>
              )}
              <SoftButton
                size="default"
                disabled={pending}
                onClick={() => setChanging(true)}
              >
                {work.assigned ? "Send back…" : "Ask for changes…"}
              </SoftButton>
              {work.assigned ? (
                <QuietButton disabled={pending} onClick={() => onApprove()}>
                  I'll take it
                </QuietButton>
              ) : (
                <QuietButton
                  disabled={pending}
                  onClick={() => onDecide({ status: "discarded", note: null })}
                >
                  Discard this
                </QuietButton>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * What Claude did overnight, to tick off, take over, send back or drop, and the
 * tasks it gave back because it needs something.
 * What's private waits in Life, and Today only says how many do.
 */
export function PreparedBlock({ on = "today" }: { on?: "today" | "life" }) {
  const openPage = useOpenPage();
  const queryClient = useQueryClient();
  const { settings } = useSettings();
  const { invalidateAll: refreshTasks } = useTaskCacheHelpers();
  const [openId, setOpenId] = useState<string | null>(null);
  const [taskId, setTaskId] = useState<string | null>(null);
  const { data } = useQuery({
    ...listPreparedWorkOptions({ client }),
    refetchInterval: 5 * 60_000,
    refetchOnWindowFocus: "always",
  });
  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: listPreparedWorkQueryKey({ client }),
    });
  const failed = (error: unknown) => {
    toast.error(errorDetail(error, "Couldn't save it"));
    void refresh();
  };
  const approve = useMutation({
    ...approvePreparedWorkMutation({ client }),
    onSuccess: ({ task_title, created }, { body }) => {
      setOpenId(null);
      toast.success(
        body?.done
          ? `"${task_title}" is done`
          : created
            ? `"${task_title}" is in your tasks`
            : `Added to "${task_title}"`,
      );
      refreshTasks();
      return refresh();
    },
    onError: failed,
  });
  const restore = useMutation({
    ...decideOnPreparedWorkMutation({ client }),
    onSuccess: () => {
      refreshTasks();
      return refresh();
    },
    onError: failed,
  });
  const decide = useMutation({
    ...decideOnPreparedWorkMutation({ client }),
    onSuccess: (_, { path, body }) => {
      setOpenId(null);
      toast.success(
        body.status === "changes"
          ? "Asked for changes - a new version will come"
          : "Discarded",
        {
          action: {
            label: "Undo",
            onClick: () =>
              restore.mutate({ path, body: { status: "ready", note: null } }),
          },
        },
      );
      refreshTasks();
      return refresh();
    },
    onError: failed,
  });

  const all = data?.ready ?? [];
  const ready =
    on === "life"
      ? all.filter((work) => work.private)
      : all.filter((work) => !work.private || settings.showSensitive);
  const inLife = on === "life" ? 0 : all.length - ready.length;
  const redone = on === "life" ? 0 : (data?.being_redone ?? 0);
  const returned = on === "life" ? [] : (data?.returned ?? []);
  const withClaude = on === "life" ? 0 : (data?.waiting_for_claude ?? 0);
  if (ready.length + inLife + redone + returned.length + withClaude === 0)
    return null;
  const open = ready.find((work) => work.id === openId);
  return (
    <Card
      title={
        ready.length + inLife + returned.length > 0
          ? "Ready for you"
          : "With Claude"
      }
    >
      <CardList as="div">
        {ready.map((work) => (
          <button
            key={work.id}
            type="button"
            onClick={() => setOpenId(work.id)}
            className={ROW_STYLE}
          >
            <span className="min-w-0 flex-1 wrap-break-word">
              <span className="block text-14 text-strong">{work.title}</span>
              <span className="mt-0.5 block text-13 text-muted">
                {work.why}
              </span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-faint" />
          </button>
        ))}
        {returned.map((task) => (
          <button
            key={task.task_id}
            type="button"
            onClick={() => setTaskId(task.task_id)}
            className={ROW_STYLE}
          >
            <span className="min-w-0 flex-1 wrap-break-word">
              <span className="block text-14 text-strong">{task.title}</span>
              <span className="mt-0.5 block text-13 text-muted">
                Claude gave it back: {task.reason}
              </span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-faint" />
          </button>
        ))}
        {inLife > 0 && (
          <button
            type="button"
            onClick={() => openPage("life")}
            className={cn(ROW_STYLE, "text-soft")}
          >
            <span className="min-w-0 flex-1">
              {ready.length > 0
                ? `${inLife} more in Life`
                : `${inLife} in Life`}
            </span>
            <ChevronRight className="size-4 shrink-0 text-faint" />
          </button>
        )}
        {withClaude > 0 && (
          <button
            type="button"
            onClick={() => openPage("tasks")}
            className={cn(ROW_STYLE, "text-soft")}
          >
            <span className="min-w-0 flex-1">
              Claude starts on {withClaude}{" "}
              {withClaude === 1 ? "task" : "tasks"} at {claudeStarts()}
            </span>
            <ChevronRight className="size-4 shrink-0 text-faint" />
          </button>
        )}
      </CardList>
      {redone > 0 && (
        <p className="mt-3 text-13 text-muted">
          {redone} waiting for a new version
        </p>
      )}
      <TaskDetailDialogController
        taskId={taskId}
        onOpenChange={(open) => !open && setTaskId(null)}
      />
      {open && (
        <PreparedDialog
          key={open.id}
          work={open}
          pending={approve.isPending || decide.isPending}
          onApprove={(done = false) =>
            approve.mutate({ path: { work_id: open.id }, body: { done } })
          }
          onDecide={(body) =>
            decide.mutate({ path: { work_id: open.id }, body })
          }
          onClose={() => setOpenId(null)}
        />
      )}
    </Card>
  );
}
