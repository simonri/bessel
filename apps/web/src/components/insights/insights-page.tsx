import { PageHeader } from "@/components/ui-kit";
import { EveryMinute } from "./every-minute";

export function InsightsPage() {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <PageHeader title="Insights" />
      <EveryMinute />
    </div>
  );
}
