import {
  type EventBrief,
  type MemorySensitivity,
  saveMemoryEventMutation,
} from "@bessel/client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@bessel/ui/components/dialog";
import { Textarea } from "@bessel/ui/components/textarea";
import { useMutation } from "@tanstack/react-query";
import { format } from "date-fns";
import { type FormEvent, useState } from "react";
import {
  Notice,
  OptionSelect,
  PrimaryButton,
  QuietButton,
  TextInput,
} from "@/components/ui-kit";
import { errorDetail } from "@/lib/api-error";
import { client } from "@/lib/client";
import { apiDate, fromApiDate, useLocalDay } from "@/lib/local-day";

const FIELD = "flex flex-col gap-1 text-12 text-white/50";
const SENSITIVITIES: { value: MemorySensitivity; label: string }[] = [
  { value: "normal", label: "Anywhere it helps" },
  { value: "health", label: "Only for health" },
  { value: "money", label: "Only for money" },
  { value: "relationships", label: "Only for relationships" },
  { value: "private", label: "Only when I bring it up" },
];
const isoDay = (day: Date) => format(fromApiDate(day), "yyyy-MM-dd");

function EventForm({
  event,
  onClose,
  onSaved,
}: {
  event: EventBrief | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const today = useLocalDay();
  const [title, setTitle] = useState(event?.title ?? "");
  const [from, setFrom] = useState(event ? isoDay(event.happened_on) : today);
  const [to, setTo] = useState(event?.ended_on ? isoDay(event.ended_on) : "");
  const [detail, setDetail] = useState(event?.detail ?? "");
  const [people, setPeople] = useState(event?.people.join(", ") ?? "");
  const [sensitivity, setSensitivity] = useState<MemorySensitivity>(
    event?.sensitivity ?? "normal",
  );
  const save = useMutation({
    ...saveMemoryEventMutation({ client }),
    onSuccess: () => {
      onSaved();
      onClose();
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate({
      body: {
        event_id: event?.id,
        kind: event?.kind ?? "event",
        title: title.trim(),
        happened_on: apiDate(from),
        ended_on: to ? apiDate(to) : null,
        detail: detail.trim() || null,
        people: people
          .split(",")
          .map((name) => name.trim())
          .filter(Boolean),
        importance: event?.importance ?? 3,
        sensitivity,
        evidence: [{ source: "user" }],
      },
    });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <label className={FIELD}>
        What happened
        <TextInput
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={300}
          autoFocus
        />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className={FIELD}>
          Day
          <TextInput
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label className={FIELD}>
          Last day, if longer
          <TextInput
            type="date"
            min={from}
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
      </div>
      <label className={FIELD}>
        Details
        <Textarea
          rows={3}
          maxLength={4000}
          value={detail}
          onChange={(e) => setDetail(e.target.value)}
        />
      </label>
      <label className={FIELD}>
        With, separated by commas
        <TextInput value={people} onChange={(e) => setPeople(e.target.value)} />
      </label>
      <div className={FIELD}>
        Claude may bring it up
        <OptionSelect
          aria-label="When Claude may bring it up"
          value={sensitivity}
          onChange={setSensitivity}
          options={SENSITIVITIES}
        />
      </div>
      {save.isError && (
        <Notice tone="danger">
          {errorDetail(save.error, "Couldn't save it")}
        </Notice>
      )}
      <div className="flex justify-end gap-2">
        <QuietButton size="default" onClick={onClose}>
          Cancel
        </QuietButton>
        <PrimaryButton
          type="submit"
          disabled={!title.trim() || !from || save.isPending}
        >
          Save
        </PrimaryButton>
      </div>
    </form>
  );
}

/** Adds to the timeline, or corrects `event`. */
export function EventDialog({
  open,
  event,
  onClose,
  onSaved,
}: {
  open: boolean;
  event: EventBrief | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {event ? "Edit event" : "Add to your timeline"}
          </DialogTitle>
          <DialogDescription>
            Claude reads it to keep up with your life.
          </DialogDescription>
        </DialogHeader>
        <EventForm
          key={event?.id ?? "new"}
          event={event}
          onClose={onClose}
          onSaved={onSaved}
        />
      </DialogContent>
    </Dialog>
  );
}
