import { Textarea } from "@bessel/ui/components/textarea";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { SettingsSection, SettingsToggleRow } from "@/components/settings-ui";
import { PrimaryButton, SoftButton } from "@/components/ui-kit";
import type { ClaudePromptSetting } from "@/types/electron";

const QUERY_KEY = ["claude-prompt"];

const showError = (error: unknown) =>
  toast.error(error instanceof Error ? error.message : "Couldn't save that");

/** Replacing Claude's system prompt in the sessions Bessel starts. */
export function SystemPromptSection() {
  const queryClient = useQueryClient();
  const api = window.electron?.claudePrompt;
  const { data } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => api?.get() ?? null,
  });
  // Null until something is edited, when the saved text is what shows.
  const [draft, setDraft] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  const save = useMutation({
    mutationFn: (setting: ClaudePromptSetting) =>
      api?.set(setting) ?? Promise.resolve(null),
    onSuccess: (saved) => {
      queryClient.setQueryData(QUERY_KEY, saved);
      toast.success(
        "System prompt updated. Open sessions change to it as soon as Claude is free.",
      );
    },
    onError: showError,
  });
  const loadOriginal = useMutation({
    mutationFn: async () => {
      const original = await api?.original();
      if (!original)
        throw new Error(
          "Claude's prompt isn't recorded on this computer yet. Start a session in Bessel, send a message and try again.",
        );
      return original;
    },
    onSuccess: setDraft,
    onError: showError,
  });

  if (!api || !data) return null;
  const open = data.enabled || editing;
  const text = draft ?? data.text;
  const unsaved = !data.enabled || text !== data.text;

  const toggle = (on: boolean) => {
    if (!on) {
      setEditing(false);
      if (data.enabled) save.mutate({ enabled: false, text: data.text });
    } else if (data.text) {
      save.mutate({ enabled: true, text: data.text });
    } else {
      setEditing(true);
      if (!draft) loadOriginal.mutate();
    }
  };

  return (
    <SettingsSection
      title="System prompt"
      description="What Claude is told before your first message. Applies to the conversations you have in Bessel, open ones too."
    >
      <SettingsToggleRow
        label="Use your own prompt"
        description={
          open
            ? "Replaces Claude's prompt. Yours stays as it is when Claude updates theirs."
            : "Off: Claude uses its own prompt, always the latest."
        }
        checked={open}
        disabled={save.isPending}
        onCheckedChange={toggle}
      />
      {open && (
        <div className="space-y-3 py-3">
          <Textarea
            aria-label="Your system prompt"
            className="max-h-80 min-h-48 resize-y font-mono text-12"
            spellCheck={false}
            value={text}
            placeholder={
              loadOriginal.isPending ? "Loading Claude's prompt…" : undefined
            }
            disabled={loadOriginal.isPending}
            onChange={(e) => setDraft(e.target.value)}
          />
          <p className="text-12 text-white/45">
            <span className="font-mono">{"{{memory_dir}}"}</span> becomes the
            project's memory folder. Without the memory part, Claude may stop
            saving what it learns.
          </p>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {unsaved && text.trim() && (
              <span className="mr-auto text-12 text-white/45">
                Not in use until you save
              </span>
            )}
            <SoftButton
              disabled={loadOriginal.isPending}
              onClick={() => loadOriginal.mutate()}
            >
              Start from Claude's prompt
            </SoftButton>
            <PrimaryButton
              size="sm"
              disabled={!unsaved || !text.trim() || save.isPending}
              onClick={() =>
                save.mutate(
                  { enabled: true, text },
                  {
                    onSuccess: () => {
                      setDraft(null);
                      setEditing(false);
                    },
                  },
                )
              }
            >
              Save
            </PrimaryButton>
          </div>
        </div>
      )}
    </SettingsSection>
  );
}
