import { ScrollText, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { IconButton, SoftButton } from "@/components/ui-kit";
import { claudeSessionsApi } from "./claude-sessions-store";
import type {
  ClaudePromptChange,
  ClaudeSessionView,
} from "./claude-sessions-types";

export function promptChangeText({
  state,
  custom,
}: ClaudePromptChange): string {
  switch (state) {
    case "busy":
      return "System prompt updated. Claude changes to it when it's done here.";
    case "unsent":
      return "System prompt updated. Claude changes to it after your next message, as changing now could clear text you haven't sent.";
    case "onResume":
      return "System prompt updated. Claude changes to it when you resume.";
    case "next":
      return custom
        ? "Your new system prompt applies from your next message."
        : "Claude's own system prompt applies from your next message.";
    case "using":
      return custom
        ? "Claude now uses your new system prompt."
        : "Claude now uses its own system prompt again.";
  }
}

/** Says above a session's terminal when its system prompt is about to change, and when it has. */
export function PromptNotice({ session }: { session: ClaudeSessionView }) {
  const [switching, setSwitching] = useState(false);
  const { prompt } = session;
  if (!prompt) return null;

  const switchNow = () => {
    setSwitching(true);
    claudeSessionsApi()
      .switchPrompt(session.key)
      .catch((err: unknown) =>
        toast.error(
          err instanceof Error ? err.message : "Couldn't change the prompt",
        ),
      )
      .finally(() => setSwitching(false));
  };

  return (
    <div
      role="status"
      className="flex shrink-0 items-center gap-2 border-b border-white/[0.06] bg-primary-500/10 px-3 py-1.5 text-12 text-white/75"
    >
      <ScrollText className="size-3.5 shrink-0 text-primary-300" />
      <p className="min-w-0 flex-1">{promptChangeText(prompt)}</p>
      {prompt.state === "unsent" && (
        <SoftButton disabled={switching} onClick={switchNow}>
          Change now
        </SoftButton>
      )}
      {prompt.state === "using" && (
        <IconButton
          title="Dismiss"
          aria-label="Dismiss"
          onClick={() =>
            void claudeSessionsApi().dismissPromptNotice(session.key)
          }
        >
          <X />
        </IconButton>
      )}
    </div>
  );
}
