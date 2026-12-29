import {
  deleteMailFileMutation,
  getMailThreadQueryKey,
  listMailAccountsQueryKey,
  listOutgoingMailOptions,
  listOutgoingMailQueryKey,
  type MailFileSchema,
  type MailMovedMessage,
  type MailOutgoingSchema,
  type MailPersonSchema,
  moveMailThreadMutation,
  putMailBackMutation,
  sendMail,
  takeBackMailMutation,
  uploadMailFile,
} from "@bessel/client";
import {
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { errorDetail } from "@/lib/api-error";
import { client, IDEMPOTENCY_HEADER } from "@/lib/client";
import type { MailDraft } from "./mail-drafts";
import { peopleInShort } from "./mail-text";
import { refreshMail } from "./use-mail";

export type MoveTarget = "archive" | "trash" | "junk" | "inbox";

const MOVED: Record<MoveTarget, string> = {
  archive: "Archived",
  trash: "Moved to the trash",
  junk: "Marked as spam",
  inbox: "Moved to the inbox",
};
const MOVE_KEY = ["mail-move"];
const UNDO_MS = 10_000;
const SOON_MS = 1_000;
const LATER_MS = 15_000;

const outgoingKey = () => listOutgoingMailQueryKey({ client });

/** Hidden from the list until the move has gone through; back again, and said, if it didn't. */
export function useMovingThreads(): Set<string> {
  return new Set(
    useMutationState({
      filters: { mutationKey: MOVE_KEY, status: "pending" },
      select: ({ state }) =>
        (state.variables as { path: { thread_id: string } }).path.thread_id,
    }),
  );
}

export function useMoveThread() {
  const queryClient = useQueryClient();
  const refresh = () =>
    Promise.all([
      refreshMail(queryClient),
      queryClient.invalidateQueries({ queryKey: ["mail-search"] }),
    ]);
  const { mutate: putBack } = useMutation({
    ...putMailBackMutation({ client }),
    onError: (error) => {
      toast.error(errorDetail(error, "Couldn't put it back"));
    },
    onSettled: refresh,
  });
  const undo = (moved: MailMovedMessage[]) => putBack({ body: { moved } });
  const { mutate } = useMutation({
    ...moveMailThreadMutation({ client }),
    mutationKey: MOVE_KEY,
    onSuccess: ({ moved }, { path, body }) => {
      queryClient.removeQueries({
        queryKey: getMailThreadQueryKey({ client, path }),
        type: "inactive",
      });
      if (moved.length > 0)
        toast(MOVED[body.to], {
          duration: UNDO_MS,
          action: { label: "Undo", onClick: () => undo(moved) },
        });
    },
    onError: (error) => {
      toast.error(errorDetail(error, "Couldn't move it"));
    },
    // Waited for, so that it doesn't show again in between.
    onSettled: refresh,
  });
  return (threadId: string, to: MoveTarget) =>
    mutate({ path: { thread_id: threadId }, body: { to } });
}

const people = (them: MailPersonSchema[]) =>
  them.flatMap(({ name, address }) => (address ? [{ name, address }] : []));

export function useSendMail(onSent: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (draft: MailDraft) => {
      const { data } = await sendMail({
        client,
        body: {
          account_id: draft.accountId,
          to: people(draft.to),
          cc: people(draft.cc),
          bcc: people(draft.bcc),
          subject: draft.answers ? null : draft.subject,
          text: draft.text,
          answers: draft.answers,
          forwards: draft.forwards,
          forwarded_files: draft.forwarded.map((f) => f.number),
          file_ids: draft.files.map((f) => f.id),
        },
        headers: { [IDEMPOTENCY_HEADER]: draft.id },
        throwOnError: true,
      });
      return data;
    },
    // Here and not where it is called, which may be closed by the time the answer comes.
    onSuccess: onSent,
    onSettled: () => queryClient.invalidateQueries({ queryKey: outgoingKey() }),
  });
}

/** Files are uploaded as they are chosen, one at a time, so that sending is quick and a closed page loses none. */
export function useMailFiles(onAdded: (file: MailFileSchema) => void) {
  const [uploading, setUploading] = useState<{ id: string; name: string }[]>(
    [],
  );
  const { mutate: forget } = useMutation(deleteMailFileMutation({ client }));
  const upload = async (files: File[]) => {
    const waiting = files.map((file) => ({ id: crypto.randomUUID(), file }));
    setUploading((now) => [
      ...now,
      ...waiting.map(({ id, file }) => ({ id, name: file.name })),
    ]);
    const failed: string[] = [];
    for (const { id, file } of waiting) {
      try {
        const { data } = await uploadMailFile({
          client,
          body: { file },
          throwOnError: true,
        });
        onAdded(data);
      } catch (error) {
        failed.push(errorDetail(error, `Couldn't attach ${file.name}`));
      }
      setUploading((now) => now.filter((f) => f.id !== id));
    }
    return failed;
  };
  return {
    uploading,
    upload,
    // If it isn't deleted now it is after 30 days.
    forget: (file: MailFileSchema) => forget({ path: { file_id: file.id } }),
  };
}

/** What is on its way or got stuck. Says when something has been sent. */
export function useOutgoingMail(): MailOutgoingSchema[] {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    ...listOutgoingMailOptions({ client }),
    refetchInterval: ({ state }) => {
      const left = state.data?.outgoing.filter(
        (o) => o.status === "waiting" || o.status === "sending",
      );
      return left?.some((o) => o.seconds_left < 30) ? SOON_MS : LATER_MS;
    },
  });
  const onTheirWay = useRef(new Set<string>());
  useEffect(() => {
    for (const mail of data?.outgoing ?? []) {
      if (mail.status === "waiting" || mail.status === "sending")
        onTheirWay.current.add(mail.id);
      else if (onTheirWay.current.delete(mail.id) && mail.status === "sent") {
        toast.success(
          `Sent to ${peopleInShort([...mail.to, ...mail.cc, ...mail.bcc])}`,
        );
        void queryClient.invalidateQueries({
          queryKey: listMailAccountsQueryKey({ client }),
        });
      }
    }
  }, [data, queryClient]);
  return data?.outgoing.filter((o) => o.status !== "sent") ?? [];
}

/** Calls a mail back before it is sent, or puts one away that couldn't be. */
export function useTakeBackMail(onBack: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    ...takeBackMailMutation({ client }),
    onSuccess: onBack,
    onError: (error) => {
      toast.error(errorDetail(error, "Couldn't take it back"));
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: outgoingKey() }),
  });
}
