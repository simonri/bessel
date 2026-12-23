import {
  listMemoryEventsQueryKey,
  saveMemoryEventMutation,
} from "@bessel/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { useOpenPage } from "@/components/open-page-context";
import { SoftButton, TextInput } from "@/components/ui-kit";
import { client } from "@/lib/client";
import { apiDate, useLocalDay } from "@/lib/local-day";
import { Block } from "./block";

/** One line about today for the timeline. Private until someone says otherwise, as it's typed in passing. */
export function CaptureBlock() {
  const queryClient = useQueryClient();
  const openPage = useOpenPage();
  const today = useLocalDay();
  const [text, setText] = useState("");
  const save = useMutation({
    ...saveMemoryEventMutation({ client }),
    onSuccess: () => {
      setText("");
      void queryClient.invalidateQueries({
        queryKey: listMemoryEventsQueryKey({ client }),
      });
      toast("Added to your timeline as private", {
        action: { label: "Open Life", onClick: () => openPage("life") },
      });
    },
    onError: () => toast.error("Couldn't save it"),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const title = text.trim();
    if (!title || save.isPending) return;
    save.mutate({
      body: { title, happened_on: apiDate(today), sensitivity: "private" },
    });
  };
  return (
    <Block title="Life" page="life">
      <form onSubmit={submit} className="flex gap-2">
        <TextInput
          aria-label="What happened today"
          placeholder="What happened today?"
          value={text}
          maxLength={300}
          onChange={(e) => setText(e.target.value)}
        />
        <SoftButton
          type="submit"
          size="default"
          disabled={!text.trim() || save.isPending}
        >
          Add to Life
        </SoftButton>
      </form>
    </Block>
  );
}
