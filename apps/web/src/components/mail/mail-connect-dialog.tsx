import {
  connectMailIcloud,
  detectMailProvider,
  type MailAccountSchema,
  type MailDetectResponse,
} from "@bessel/client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@bessel/ui/components/dialog";
import { Spinner } from "@bessel/ui/components/spinner";
import { ROW_STYLE } from "@bessel/ui/lib/control-style";
import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { CalendarAccount } from "@/components/calendar/calendar-types";
import { useCalendarAccounts } from "@/components/calendar/use-calendar-data";
import { IntegrationIcon } from "@/components/integration-icons";
import {
  Field,
  PrimaryButton,
  QuietButton,
  TextInput,
} from "@/components/ui-kit";
import { errorDetail } from "@/lib/api-error";
import { client } from "@/lib/client";
import { openGoogleSignIn, refreshMail, useMailAccounts } from "./use-mail";

const APPLE_ACCOUNT_URL = "https://account.apple.com/account/manage";
const WAITING_REFRESH_MS = 2_000;

type Step =
  | { name: "address" }
  | { name: "google"; waiting: boolean }
  | { name: "icloud"; found: MailDetectResponse; notice?: string }
  | { name: "unsupported"; provider: string | null };

const sameAddress = (a: string, b: string) =>
  a.toLowerCase() === b.toLowerCase();

/** Calendars already connected whose mail isn't: the address, and with iCloud the password, are known. */
function useKnownAddresses(mail: MailAccountSchema[]): CalendarAccount[] {
  const { accounts } = useCalendarAccounts();
  return accounts.filter(
    (a) =>
      !mail.some((m) => !m.needs_reconnect && sameAddress(m.email, a.email)),
  );
}

/** Everything but the frame, so it starts over each time it opens. */
function Connect({
  address,
  onDone,
}: {
  /** The account to connect again. */
  address?: string;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const { data } = useMailAccounts();
  const mail = data?.accounts ?? [];
  const known = useKnownAddresses(mail);
  const [email, setEmail] = useState(address ?? "");
  const [appleAddress, setAppleAddress] = useState("");
  const [password, setPassword] = useState("");
  const [step, setStep] = useState<Step>({ name: "address" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const attempt = async (work: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (failure) {
      setError(errorDetail(failure, fallback));
    } finally {
      setBusy(false);
    }
  };
  const done = useRef(false);
  const connected = (at: string) => {
    // Once: a tab in the background keeps the closed dialog around, and it goes on hearing of the account.
    if (done.current) return;
    done.current = true;
    toast.success(`${at} is connected`);
    void refreshMail(queryClient);
    onDone();
  };

  const waiting = step.name === "google" && step.waiting;
  const healthy = mail.filter((a) => !a.needs_reconnect).map((a) => a.id);
  const before = useRef<string[]>([]);
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(
      () => void refreshMail(queryClient),
      WAITING_REFRESH_MS,
    );
    return () => clearInterval(timer);
  }, [waiting, queryClient]);
  const arrived = waiting
    ? mail.find((a) => healthy.includes(a.id) && !before.current.includes(a.id))
    : undefined;
  const arrivedAddress = arrived?.email;
  useEffect(() => {
    if (arrivedAddress) connected(arrivedAddress);
  }, [arrivedAddress]);

  const signInAtGoogle = (at: string) => {
    before.current = healthy;
    setStep({ name: "google", waiting: true });
    void attempt(async () => {
      try {
        await openGoogleSignIn(at);
      } catch (failure) {
        setStep({ name: "google", waiting: false });
        throw failure;
      }
    }, "Google isn't available right now");
  };

  const connectICloud = async (
    at: string,
    options: { app_password?: string; apple_address?: string } = {},
  ) => {
    const { data: account } = await connectMailIcloud({
      client,
      body: { email: at, ...options },
      throwOnError: true,
    });
    connected(account.email);
  };

  const find = (at: string) =>
    attempt(async () => {
      const { data: found } = await detectMailProvider({
        client,
        body: { email: at },
        throwOnError: true,
      });
      if (found.connected && !address) {
        setError(`${at} is already connected.`);
      } else if (found.provider === "google") {
        setStep({ name: "google", waiting: false });
      } else if (found.provider !== "icloud") {
        setStep({ name: "unsupported", provider: found.name });
      } else if (found.reuses_calendar) {
        try {
          await connectICloud(at);
        } catch (failure) {
          setStep({
            name: "icloud",
            found,
            notice: errorDetail(failure, "iCloud Mail didn't answer."),
          });
        }
      } else {
        setStep({ name: "icloud", found });
      }
    }, "Couldn't look up the address");

  const pick = (account: CalendarAccount) => {
    setEmail(account.email);
    if (account.provider === "google") signInAtGoogle(account.email);
    else void find(account.email);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (step.name === "address") void find(email.trim());
    if (step.name === "google") signInAtGoogle(email.trim());
    if (step.name === "icloud")
      void attempt(
        () =>
          connectICloud(email.trim(), {
            app_password: password,
            apple_address: step.found.needs_apple_address
              ? appleAddress.trim()
              : undefined,
          }),
        "iCloud Mail didn't answer. Try again in a moment.",
      );
  };
  const back = () => {
    setError(null);
    setStep({ name: "address" });
  };

  return (
    <form className="space-y-4" onSubmit={submit}>
      <DialogHeader>
        <DialogTitle>
          {address ? "Connect the mail again" : "Connect your mail"}
        </DialogTitle>
        <DialogDescription>
          {step.name === "address" &&
            "Bessel finds out the rest from the address. Gmail and iCloud work today."}
          {step.name === "google" &&
            (step.waiting
              ? "Finish at Google, in the tab that opened. This closes by itself."
              : `${email} is with Google. You approve it there, and come back here.`)}
          {step.name === "icloud" &&
            "iCloud needs a password of its own for Bessel, not your ordinary Apple password."}
          {step.name === "unsupported" &&
            (step.provider
              ? `${email} is with ${step.provider}, which Bessel can't read yet. Gmail and iCloud work today.`
              : `Bessel couldn't find Gmail or iCloud behind ${email}. Check the spelling, or try another address.`)}
        </DialogDescription>
      </DialogHeader>

      {step.name === "address" && (
        <>
          {!address && known.length > 0 && (
            <div>
              <p className="pb-1 text-12 text-muted">Already in Bessel</p>
              <div className="-mx-2">
                {known.map((account) => (
                  <button
                    key={account.id}
                    type="button"
                    disabled={busy}
                    onClick={() => pick(account)}
                    className={ROW_STYLE}
                  >
                    <IntegrationIcon
                      kind={account.provider === "google" ? "google" : "apple"}
                    />
                    <span className="min-w-0 flex-1 truncate">
                      {account.email}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <Field label={known.length > 0 ? "Another address" : "Address"}>
            {(id) => (
              <TextInput
                id={id}
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            )}
          </Field>
        </>
      )}

      {step.name === "icloud" && (
        <>
          {step.notice && <p className="text-12 text-warning">{step.notice}</p>}
          <ol className="list-decimal space-y-1 pl-5 text-13 text-normal">
            <li>
              Open{" "}
              <a
                href={APPLE_ACCOUNT_URL}
                target="_blank"
                rel="noreferrer"
                className="underline underline-offset-2 hover:text-strong"
              >
                your Apple account
              </a>{" "}
              and sign in.
            </li>
            <li>
              Choose Sign-In and Security, then App-Specific Passwords, and make
              one called Bessel.
            </li>
            <li>Paste it here.</li>
          </ol>
          {step.found.needs_apple_address && (
            <Field label="Your @icloud.com address">
              {(id) => (
                <TextInput
                  id={id}
                  type="email"
                  placeholder="you@icloud.com"
                  value={appleAddress}
                  onChange={(e) => setAppleAddress(e.target.value)}
                  required
                />
              )}
            </Field>
          )}
          <Field label="App-specific password">
            {(id) => (
              <TextInput
                id={id}
                type="password"
                autoComplete="off"
                placeholder="xxxx-xxxx-xxxx-xxxx"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            )}
          </Field>
        </>
      )}

      {waiting && !error && (
        <p className="flex items-center gap-2 text-13 text-muted" role="status">
          <Spinner className="size-4" />
          Waiting for Google
        </p>
      )}
      {error && (
        <p role="alert" className="text-12 text-danger">
          {error}
        </p>
      )}

      <DialogFooter>
        {step.name === "address" ? (
          <QuietButton onClick={onDone}>Cancel</QuietButton>
        ) : (
          <QuietButton onClick={back}>Use another address</QuietButton>
        )}
        {step.name !== "unsupported" && (
          <PrimaryButton type="submit" disabled={busy}>
            {step.name === "address" && (busy ? "Looking it up…" : "Continue")}
            {step.name === "google" &&
              (step.waiting ? "Open Google again" : "Continue to Google")}
            {step.name === "icloud" && (busy ? "Connecting…" : "Connect")}
          </PrimaryButton>
        )}
      </DialogFooter>
    </form>
  );
}

export function MailConnectDialog({
  open,
  address,
  onOpenChange,
}: {
  open: boolean;
  address?: string;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <Connect address={address} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}
