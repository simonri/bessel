import {
  getMcpConnectorOptions,
  listAssistantNotesOptions,
  listAssistantNotesQueryKey,
  listAssistantNoteVersionsOptions,
  listAssistantNoteVersionsQueryKey,
  restoreAssistantNoteVersionMutation,
} from "@bessel/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format, formatDistanceToNow } from "date-fns";
import { useState } from "react";
import { toast } from "sonner";
import { CopyButton } from "@/components/copy-button";
import {
  PhoneNotificationsSection,
  StartFromPhone,
} from "@/components/settings-claude-computer";
import { SystemPromptSection } from "@/components/settings-claude-prompt";
import {
  SettingsError,
  SettingsLoading,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-ui";
import { Disc, FoldArrow, SoftButton } from "@/components/ui-kit";
import { errorDetail } from "@/lib/api-error";
import { client } from "@/lib/client";

/** Where Claude connects, as the API reports it: undefined until it has. */
export function useConnectorAddress(): string | undefined {
  const { data } = useQuery({
    ...getMcpConnectorOptions({ client }),
    staleTime: Number.POSITIVE_INFINITY,
  });
  return data?.url;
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
      description="Claude can then see what's in Bessel, from tasks, calendar and mail to health, places and money. It can add and change tasks and recipes, add events and draft emails. It never sends mail, moves money or deletes your data."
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
            <li
              key={step}
              className="flex items-center gap-3 text-13 text-normal"
            >
              <Disc small className="bg-white/[0.06] text-soft tabular-nums">
                {i + 1}
              </Disc>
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

const NOTE_TEXT =
  "max-h-80 overflow-y-auto whitespace-pre-wrap break-words text-12 leading-relaxed text-soft";

/** How a note read before each time Claude replaced it, with a way back. */
function NoteVersions({ noteKey }: { noteKey: string }) {
  const queryClient = useQueryClient();
  const [openId, setOpenId] = useState<string | null>(null);
  const path = { key: noteKey };
  const { data, isLoading, isError } = useQuery(
    listAssistantNoteVersionsOptions({ client, path }),
  );
  const restore = useMutation({
    ...restoreAssistantNoteVersionMutation({ client }),
    onSuccess: () => {
      setOpenId(null);
      toast("Put back. What it replaced is kept as an earlier version");
    },
    onError: (error) =>
      toast.error(errorDetail(error, "Couldn't put the note back")),
    onSettled: () => {
      for (const queryKey of [
        listAssistantNotesQueryKey({ client }),
        listAssistantNoteVersionsQueryKey({ client, path }),
      ])
        void queryClient.invalidateQueries({ queryKey });
    },
  });
  if (isLoading) return <SettingsLoading />;
  if (isError)
    return <SettingsError>Couldn't load the earlier versions.</SettingsError>;
  if (!data?.versions.length)
    return (
      <p className="text-12 text-muted">
        No earlier versions. The next time Claude changes this note, how it
        reads now is kept.
      </p>
    );
  return (
    <ul className="space-y-1">
      {data.versions.map((version) => {
        const open = version.id === openId;
        const saved = format(version.saved_at, "d MMM yyyy, HH:mm");
        return (
          <li key={version.id}>
            <div className="flex min-h-8 items-center gap-2">
              <button
                type="button"
                aria-expanded={open}
                onClick={() => setOpenId(open ? null : version.id)}
                className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left text-12 text-normal hover:text-strong"
              >
                <FoldArrow open={open} />
                {saved}
              </button>
              {open && (
                <SoftButton
                  aria-label={`Put back the version from ${saved}`}
                  disabled={restore.isPending}
                  onClick={() =>
                    restore.mutate({
                      path: { ...path, version_id: version.id },
                    })
                  }
                >
                  Put back
                </SoftButton>
              )}
            </div>
            {open && (
              <p className={`${NOTE_TEXT} pb-2 pl-5.5`}>
                {version.content || "Empty"}
              </p>
            )}
          </li>
        );
      })}
    </ul>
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
  const [showVersions, setShowVersions] = useState(false);
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="group flex w-full items-center gap-2 py-3 text-left"
      >
        <FoldArrow open={open} />
        <span className="min-w-0 flex-1 truncate font-mono text-13 text-normal transition-colors group-hover:text-strong">
          {noteKey}
        </span>{" "}
        <span className="shrink-0 text-12 text-muted">
          Updated {formatDistanceToNow(updatedAt, { addSuffix: true })}
        </span>
      </button>
      {open && (
        <div className="space-y-3 pb-3 pl-5.5">
          <p className={NOTE_TEXT}>{content}</p>
          <SoftButton
            aria-expanded={showVersions}
            onClick={() => setShowVersions((shown) => !shown)}
          >
            Earlier versions
          </SoftButton>
          {showVersions && <NoteVersions noteKey={noteKey} />}
        </div>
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
      description="Working notes the reports keep between runs, e.g. streaks and the suggestions you turned down. The last 50 versions of each are kept, so you can put one back."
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
        <p className="py-3 text-13 text-muted">
          Nothing yet. Notes show up here once a routine like the morning report
          saves something for next time.
        </p>
      )}
    </SettingsSection>
  );
}

/** Connecting Claude to Bessel, and how it runs on this computer. What it knows about the user is on the Life page. */
export function ClaudePage() {
  return (
    <div className="space-y-8">
      <Connect />
      <Memory />
      <SystemPromptSection />
      <StartFromPhone />
      <PhoneNotificationsSection />
    </div>
  );
}
