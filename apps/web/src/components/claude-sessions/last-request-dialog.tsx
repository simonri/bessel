import {
  GlassDialog,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogTitle,
} from "@bessel/ui/components/glass-dialog";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { ChevronRight } from "lucide-react";
import { type ReactNode, useState } from "react";
import { CopyButton } from "@/components/copy-button";
import { SettingsError, SettingsLoading } from "@/components/settings-ui";
import { SoftButton } from "@/components/ui-kit";
import { cn } from "@/lib/utils";
import { claudeSessionsApi } from "./claude-sessions-store";
import type { ClaudeRequest, ClaudeRequestPart } from "./claude-sessions-types";

const PAGE_SIZE = 50;

const ROLE_LABEL: Record<string, string> = {
  user: "User",
  system: "System",
  assistant: "Claude",
};

const label = (title: string) => ROLE_LABEL[title] ?? title;

const firstLine = (text: string) =>
  text.trimStart().split("\n", 1)[0]?.slice(0, 200) ?? "";

const characters = (count: number) =>
  `${count.toLocaleString("en-US")} characters`;

function asText(request: ClaudeRequest): string {
  const section = (title: string, text: string) => `=== ${title} ===\n${text}`;
  return [
    section("System prompt", request.system),
    ...request.tools.map((tool) => section(`Tool: ${tool.title}`, tool.text)),
    ...request.messages.map((m) => section(label(m.title), m.text)),
  ].join("\n\n");
}

function Part({
  title,
  text,
  defaultOpen = false,
}: ClaudeRequestPart & { defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="group flex w-full items-center gap-2 py-2 text-left"
      >
        <ChevronRight
          className={cn(
            "size-3.5 shrink-0 text-white/40 transition-transform",
            open && "rotate-90",
          )}
        />
        <span className="shrink-0 text-13 text-white/75 transition-colors group-hover:text-white/90">
          {title}
        </span>{" "}
        <span className="min-w-0 flex-1 truncate text-12 text-white/35">
          {!open && firstLine(text)}
        </span>{" "}
        <span className="shrink-0 text-11 text-white/35 tabular-nums">
          {characters(text.length)}
        </span>
      </button>
      {open && (
        <pre className="whitespace-pre-wrap break-words pb-3 pl-5.5 font-mono text-11 leading-relaxed text-white/65">
          {text}
        </pre>
      )}
    </li>
  );
}

function Group({
  title,
  parts,
  note,
}: {
  title: string;
  parts: ClaudeRequestPart[];
  note?: ReactNode;
}) {
  const [limit, setLimit] = useState(PAGE_SIZE);
  const hidden = parts.length - limit;
  return (
    <section aria-label={title}>
      <h3 className="text-13 font-semibold text-white/85">
        {title}{" "}
        <span className="font-normal text-white/40 tabular-nums">
          {parts.length}
        </span>
      </h3>
      {note && <p className="mt-0.5 text-12 text-white/45">{note}</p>}
      <ul className="mt-1 divide-y divide-white/[0.05]">
        {parts.slice(0, limit).map((part, i) => (
          <Part
            // biome-ignore lint/suspicious/noArrayIndexKey: a request never changes, and nothing else tells two messages apart
            key={i}
            {...part}
            title={label(part.title)}
          />
        ))}
      </ul>
      {hidden > 0 && (
        <SoftButton
          className="mt-2"
          onClick={() => setLimit(limit + PAGE_SIZE)}
        >
          Show {Math.min(hidden, PAGE_SIZE)} more
        </SoftButton>
      )}
    </section>
  );
}

function Request({ request }: { request: ClaudeRequest }) {
  const { otherMessages } = request;
  return (
    <div className="space-y-6">
      <section aria-label="System prompt">
        <ul>
          <Part title="System prompt" text={request.system} defaultOpen />
        </ul>
      </section>
      <Group title="Tools" parts={request.tools} />
      <Group
        title="Messages"
        parts={request.messages}
        note={
          otherMessages > 0 &&
          `What Claude Code added, such as CLAUDE.md and reminders. ${otherMessages} more ${otherMessages === 1 ? "message" : "messages"} from the chat itself went along too: those are in the terminal.`
        }
      />
    </div>
  );
}

/** Everything behind the last message in a Claude session, as Claude got it. */
export function LastRequestDialog({
  sessionKey,
  open,
  onClose,
}: {
  sessionKey: string;
  open: boolean;
  onClose: () => void;
}) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ["claude-last-request", sessionKey],
    queryFn: () => claudeSessionsApi().lastRequest(sessionKey),
    enabled: open,
    staleTime: 0,
    // Megabytes of text in a long conversation.
    gcTime: 0,
  });
  return (
    <GlassDialog open={open} onOpenChange={(o) => !o && onClose()}>
      <GlassDialogContent className="flex h-[80vh] w-[min(900px,calc(100vw-2rem))] flex-col">
        <header className="flex items-center justify-between gap-4 border-b border-white/[0.06] py-3.5 pr-14 pl-5">
          <div className="min-w-0">
            <GlassDialogTitle>Prompt sent to Claude</GlassDialogTitle>
            <GlassDialogDescription className="mt-0.5">
              {data
                ? `The latest request, ${format(data.at, "d MMM HH:mm")}${data.model ? `, to ${data.model}` : ""}`
                : "The latest request in this session"}
            </GlassDialogDescription>
          </div>
          <CopyButton
            text={data ? asText(data) : undefined}
            label="Copy all"
            ariaLabel="Copy the whole prompt"
          />
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {isLoading ? (
            <SettingsLoading />
          ) : isError ? (
            <SettingsError>Couldn't read the prompt.</SettingsError>
          ) : data ? (
            <Request request={data} />
          ) : (
            <p className="text-13 text-white/45">
              Nothing has been sent yet. Write to Claude first.
            </p>
          )}
        </div>
      </GlassDialogContent>
    </GlassDialog>
  );
}
