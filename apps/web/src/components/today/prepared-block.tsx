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
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Prose } from "@/components/prose";
import {
  PrimaryButton,
  QuietButton,
  SoftButton,
  TextInput,
} from "@/components/ui-kit";
import { useSettings } from "@/hooks/use-settings";
import { useTaskCacheHelpers } from "@/hooks/use-task-cache";
import { errorDetail } from "@/lib/api-error";
import { client } from "@/lib/client";
import { CARD } from "./block";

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
  onApprove: () => void;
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
        <Prose text={work.result} className="text-13 text-white/80" />
        {work.unsure && (
          <div className="rounded-lg bg-white/[0.04] p-3 text-13 text-white/70">
            <p className="font-medium text-white/85">Not certain</p>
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
                Send back
              </PrimaryButton>
              <QuietButton onClick={() => setChanging(false)}>
                Cancel
              </QuietButton>
            </div>
          </form>
        ) : (
          <div className="flex flex-col gap-2.5">
            <p className="text-13 text-white/50">
              {work.task_id
                ? "Goes into the notes of the task it's for. Nothing is sent, booked or paid."
                : `Becomes the task "${work.next_step}". Nothing is sent, booked or paid.`}
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              <PrimaryButton disabled={pending} onClick={onApprove}>
                {work.task_id ? "Add to the task" : "Add to tasks"}
              </PrimaryButton>
              <SoftButton
                size="default"
                disabled={pending}
                onClick={() => setChanging(true)}
              >
                Change something
              </SoftButton>
              <QuietButton
                disabled={pending}
                onClick={() => onDecide({ status: "discarded", note: null })}
              >
                Not needed
              </QuietButton>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** What Claude did the first part of overnight, to take over, send back or drop. */
export function PreparedBlock() {
  const queryClient = useQueryClient();
  const { settings } = useSettings();
  const { invalidateAll: refreshTasks } = useTaskCacheHelpers();
  const [openId, setOpenId] = useState<string | null>(null);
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
    onSuccess: ({ task_title, created }) => {
      setOpenId(null);
      toast.success(
        created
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
    onSuccess: refresh,
    onError: failed,
  });
  const decide = useMutation({
    ...decideOnPreparedWorkMutation({ client }),
    onSuccess: (_, { path, body }) => {
      setOpenId(null);
      toast.success(
        body.status === "changes" ? "Sent back for a new version" : "Dropped",
        {
          action: {
            label: "Undo",
            onClick: () =>
              restore.mutate({ path, body: { status: "ready", note: null } }),
          },
        },
      );
      return refresh();
    },
    onError: failed,
  });

  const ready = data?.ready ?? [];
  const redone = data?.being_redone ?? 0;
  if (ready.length === 0 && redone === 0) return null;
  const open = ready.find((work) => work.id === openId);
  return (
    <section aria-label="Ready for you" className={CARD}>
      <p className="mb-2 text-13 font-medium text-white/60">Ready for you</p>
      <div className="-mx-2.5 flex flex-col">
        {ready.map((work) => {
          const hidden = work.private && !settings.showSensitive;
          return (
            <button
              key={work.id}
              type="button"
              onClick={() => setOpenId(work.id)}
              className="flex items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors duration-150 hover:bg-white/[0.04]"
            >
              <span className="min-w-0 flex-1 wrap-break-word">
                <span className="block text-14 text-white/90">
                  {hidden ? "Something private" : work.title}
                </span>
                {!hidden && (
                  <span className="mt-0.5 block text-13 text-white/50">
                    {work.why}
                  </span>
                )}
              </span>
              <ChevronRight className="size-4 shrink-0 text-white/30" />
            </button>
          );
        })}
      </div>
      {redone > 0 && (
        <p className="mt-1 text-13 text-white/45">
          {redone} sent back, waiting for a new version
        </p>
      )}
      {open && (
        <PreparedDialog
          key={open.id}
          work={open}
          pending={approve.isPending || decide.isPending}
          onApprove={() => approve.mutate({ path: { work_id: open.id } })}
          onDecide={(body) =>
            decide.mutate({ path: { work_id: open.id }, body })
          }
          onClose={() => setOpenId(null)}
        />
      )}
    </section>
  );
}
