import {
  getMcpConnectorOptions,
  listAssistantNotesOptions,
} from "@bessel/client";
import { useQuery } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import { Check, ChevronRight, Copy } from "lucide-react";
import { useState } from "react";
import {
  PhoneNotificationsSection,
  StartFromPhone,
} from "@/components/settings-claude-computer";
import { KnownAboutYou } from "@/components/settings-claude-memory";
import { SystemPromptSection } from "@/components/settings-claude-prompt";
import {
  SettingsError,
  SettingsLoading,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-ui";
import { SoftButton } from "@/components/ui-kit";
import { client } from "@/lib/client";
import { cn } from "@/lib/utils";

/** Where Claude connects, as the API reports it: undefined until it has. */
export function useConnectorAddress(): string | undefined {
  const { data } = useQuery({
    ...getMcpConnectorOptions({ client }),
    staleTime: Number.POSITIVE_INFINITY,
  });
  return data?.url;
}

export function CopyButton({
  text,
  label,
  ariaLabel,
}: {
  /** Undefined while it's still loading, which disables the button. */
  text: string | undefined;
  label: string;
  ariaLabel: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <SoftButton
      aria-label={ariaLabel}
      disabled={!text}
      onClick={() => {
        if (!text) return;
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? <Check /> : <Copy />}
      {copied ? "Copied" : label}
    </SoftButton>
  );
}

const STEPS = [
  "In Claude, open Customize and then Connectors.",
  "Choose Add custom connector, name it Bessel and paste the address.",
  "Sign in with your Bessel account when Claude asks.",
];

function Connect() {
  const address = useConnectorAddress();
  const [showSteps, setShowSteps] = useState(false);
  const command =
    address && `claude mcp add --scope user --transport http bessel ${address}`;
  return (
    <SettingsSection
      title="Connect"
      description="Claude can then see what's in Bessel, from tasks, calendar and mail to health, places and money. It can add and change tasks, goals and recipes, add events and draft emails. It never sends mail, moves money or deletes your data."
    >
      <SettingsRow
        label="Connector address"
        description={<span className="font-mono">{address ?? "…"}</span>}
      >
        <SoftButton
          aria-expanded={showSteps}
          onClick={() => setShowSteps((s) => !s)}
        >
          How to connect
        </SoftButton>
        <CopyButton
          text={address}
          label="Copy address"
          ariaLabel="Copy the connector address"
        />
      </SettingsRow>
      {showSteps && (
        <ol className="space-y-1.5 py-3">
          {STEPS.map((step, i) => (
            <li key={step} className="flex gap-2.5 text-13 text-white/75">
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-white/[0.07] text-11 text-white/55 tabular-nums">
                {i + 1}
              </span>
              {step}
            </li>
          ))}
        </ol>
      )}
      {showSteps && (
        <SettingsRow
          label="Claude Code"
          description={
            <>
              Connected already if it's signed in to the same Claude account.
              Otherwise run:
              <span className="block break-all font-mono">
                {command ?? "…"}
              </span>
            </>
          }
        >
          <CopyButton
            text={command}
            label="Copy command"
            ariaLabel="Copy the Claude Code command"
          />
        </SettingsRow>
      )}
    </SettingsSection>
  );
}

function Note({
  noteKey,
  content,
  updatedAt,
}: {
  noteKey: string;
  content: string;
  updatedAt: Date;
}) {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="group flex w-full items-center gap-2 py-3 text-left"
      >
        <ChevronRight
          className={cn(
            "size-3.5 shrink-0 text-white/40 transition-transform",
            open && "rotate-90",
          )}
        />
        <span className="min-w-0 flex-1 truncate font-mono text-13 text-white/75 transition-colors group-hover:text-white/90">
          {noteKey}
        </span>{" "}
        <span className="shrink-0 text-12 text-white/40">
          Updated {formatDistanceToNow(updatedAt, { addSuffix: true })}
        </span>
      </button>
      {open && (
        <p className="max-h-80 overflow-y-auto whitespace-pre-wrap break-words pb-3 pl-5.5 text-12 leading-relaxed text-white/60">
          {content}
        </p>
      )}
    </li>
  );
}

function Memory() {
  const { data, isLoading, isError } = useQuery(
    listAssistantNotesOptions({ client }),
  );
  return (
    <SettingsSection
      title="Report notes"
      description="Working notes the reports keep between runs, e.g. streaks and the suggestions you turned down."
    >
      {isLoading ? (
        <SettingsLoading />
      ) : isError ? (
        <div className="py-3">
          <SettingsError>Couldn't load Claude's notes.</SettingsError>
        </div>
      ) : data?.notes.length ? (
        <ul className="divide-y divide-white/[0.07]">
          {data.notes.map((note) => (
            <Note
              key={note.key}
              noteKey={note.key}
              content={note.content}
              updatedAt={new Date(note.updated_at)}
            />
          ))}
        </ul>
      ) : (
        <p className="py-3 text-13 text-white/45">
          Nothing yet. Notes show up here once a routine like the morning report
          saves something for next time.
        </p>
      )}
    </SettingsSection>
  );
}

/** Connecting Claude to Bessel, what it knows about the user, and how it runs on this computer. */
export function ClaudePage() {
  return (
    <div className="space-y-8">
      <Connect />
      <KnownAboutYou />
      <Memory />
      <SystemPromptSection />
      <StartFromPhone />
      <PhoneNotificationsSection />
    </div>
  );
}
