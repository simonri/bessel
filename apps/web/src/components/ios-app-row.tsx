import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { SettingsRow } from "@/components/settings-ui";
import { SoftButton } from "@/components/ui-kit";

const TONE = {
  good: "text-success",
  busy: "text-primary-400",
  bad: "text-danger",
};

/** The iPhone app, built and installed by the user's Mac. Nothing without one. */
export function IosAppRow() {
  const ios = window.electron?.ios;
  const status = useQuery({
    queryKey: ["iosApp"],
    queryFn: async () => (await ios?.status()) ?? null,
    enabled: !!ios,
    refetchInterval: 10_000,
  });
  const update = useMutation({
    mutationFn: async () => ios?.update(),
    onError: () => toast.error("Couldn't reach the Mac"),
    onSettled: () => status.refetch(),
  });
  if (!status.data) return null;
  return (
    <SettingsRow
      label="iPhone app"
      description={
        <span className={TONE[status.data.tone]}>{status.data.text}</span>
      }
    >
      <SoftButton
        onClick={() => update.mutate()}
        disabled={update.isPending || status.data.tone === "busy"}
      >
        Update now
      </SoftButton>
    </SettingsRow>
  );
}
