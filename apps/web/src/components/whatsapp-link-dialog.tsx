import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@bessel/ui/components/dialog";
import { Spinner } from "@bessel/ui/components/spinner";
import { type ReactNode, useEffect, useState } from "react";
import { PrimaryButton, QuietButton } from "@/components/ui-kit";
import { mintIngestToken } from "@/lib/ingest-token";

/** The reader on this computer, where the app has one: a systemd service, so Linux only. */
export function whatsAppReader() {
  return window.electron?.platform === "linux"
    ? window.electron.whatsapp
    : undefined;
}

const PHONE_STEPS = [
  "Open WhatsApp on your phone.",
  "Go to Settings and then Linked devices.",
  "Tap Link a device and point the phone here.",
];

function historyText(messages: number, quiet = false) {
  if (messages === 0) return "Waiting for your phone…";
  const count = `${messages.toLocaleString("en")} messages`;
  return quiet
    ? `${count}. That seems to be all - checking for up to two minutes that no more are coming.`
    : `${count} so far`;
}

/** Links WhatsApp to the reader on this computer. Closing it while the messages come in leaves that going. */
export function WhatsAppLinkDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [step, setStep] = useState<WhatsAppLinkStep | null>(null);
  const reader = whatsAppReader();

  useEffect(() => {
    if (!open || !reader) return;
    let told = false;
    const stop = reader.onStep((next) => {
      told = true;
      setStep(next);
    });
    // Linking may be under way since before the dialog was opened.
    void reader.status().then((status) => {
      const { step } = status;
      if (!told)
        setStep(step?.step === "done" || step?.step === "failed" ? null : step);
    });
    return stop;
  }, [open, reader]);

  const link = async () => {
    setStep({ step: "starting" });
    try {
      await reader?.link(await mintIngestToken("whatsapp"));
    } catch {
      setStep({
        step: "failed",
        error: "Couldn't reach Bessel. Check that you're online and try again.",
      });
    }
  };

  const change = (next: boolean) => {
    if (!next && step?.step === "code") void reader?.cancel();
    onOpenChange(next);
  };

  let title = "Link WhatsApp";
  let description: ReactNode;
  let body: ReactNode = null;
  let actions: ReactNode = null;
  switch (step?.step) {
    case undefined:
      description =
        "Claude can then read and search all your chats when you ask, and on its own in the routines you've told to.";
      body = (
        <ul className="list-disc space-y-1.5 pl-4 text-13 text-soft">
          <li>It only reads. It never sends or marks anything as read.</li>
          <li>
            A small program on this computer does the reading, also when the app
            is closed. It stops when the computer is off and catches up after.
          </li>
          <li>
            Voice messages are written out on this computer, without the sound
            leaving it. The first one downloads 416 MB for that.
          </li>
          <li>
            Messages and a note of each call are kept encrypted in Bessel until
            you delete them. The people you write with aren't told.
          </li>
          <li>
            It isn't made or approved by WhatsApp, which could restrict your
            account for it. The risk looks small, but it's there.
          </li>
        </ul>
      );
      actions = (
        <>
          <QuietButton onClick={() => change(false)}>Cancel</QuietButton>
          <PrimaryButton onClick={link}>Show the code</PrimaryButton>
        </>
      );
      break;
    case "starting":
      description = "Getting a code from WhatsApp…";
      break;
    case "code":
      title = "Scan the code";
      description = "It's renewed by itself now and then.";
      body = (
        <div className="flex items-center gap-5 max-sm:flex-col">
          <img
            src={`data:image/png;base64,${step.png}`}
            alt="Code to scan with WhatsApp"
            className="size-56 shrink-0 rounded-lg bg-white [image-rendering:pixelated]"
          />
          <ol className="list-decimal space-y-2 pl-4 text-13 text-normal">
            {PHONE_STEPS.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ol>
        </div>
      );
      actions = <QuietButton onClick={() => change(false)}>Cancel</QuietButton>;
      break;
    case "history":
      title = "Getting your earlier messages";
      description = `It can take a few minutes. Keep WhatsApp open on your phone, and Bessel running here. You can close this window${step.quiet === undefined ? "" : " - you get a notification when it's done"}.`;
      body = (
        <div className="flex items-start gap-2.5">
          <Spinner className="mt-0.5 size-4 shrink-0 text-faint" aria-hidden />
          <p role="status" className="text-13 text-normal tabular-nums">
            {historyText(step.messages, step.quiet)}
          </p>
        </div>
      );
      actions = (
        <QuietButton onClick={() => change(false)}>Close window</QuietButton>
      );
      break;
    case "done":
      title = "WhatsApp is linked";
      description =
        "Everything your phone sent has arrived and is being saved in Bessel. New messages come in by themselves. Your phone decides how far back the earlier ones go.";
      actions = (
        <PrimaryButton onClick={() => change(false)}>Done</PrimaryButton>
      );
      break;
    case "failed":
      title = "WhatsApp isn't linked";
      description = step.error;
      actions = <PrimaryButton onClick={link}>Try again</PrimaryButton>;
  }

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {body}
        {actions && <DialogFooter>{actions}</DialogFooter>}
      </DialogContent>
    </Dialog>
  );
}
