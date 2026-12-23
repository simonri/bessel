import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@bessel/ui/components/tabs";
import { createFileRoute } from "@tanstack/react-router";
import { PageHeader } from "@/components/ui-kit";
import { HideAmountsButton } from "@/lib/privacy";
import { HoldingsTab } from "./-holdings-tab";
import { OverviewTab } from "./-overview-tab";
import { TradesTab } from "./-trades-tab";

export const Route = createFileRoute("/_app/investments")({
  component: Investments,
});

function Investments() {
  return (
    <Tabs
      defaultValue="overview"
      className="@container mx-auto flex w-full max-w-6xl flex-col gap-6"
    >
      <PageHeader title="Investments">
        <HideAmountsButton />
      </PageHeader>
      <TabsList>
        <TabsTrigger value="overview">Overview</TabsTrigger>
        <TabsTrigger value="holdings">Holdings</TabsTrigger>
        <TabsTrigger value="trades">Bought and sold</TabsTrigger>
      </TabsList>
      <TabsContent value="overview" className="min-h-0 flex-1">
        <OverviewTab />
      </TabsContent>
      <TabsContent value="holdings" className="min-h-0 flex-1">
        <HoldingsTab />
      </TabsContent>
      <TabsContent value="trades" className="min-h-0 flex-1">
        <TradesTab />
      </TabsContent>
    </Tabs>
  );
}
