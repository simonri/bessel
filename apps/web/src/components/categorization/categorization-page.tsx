import { listCategoriesOptions } from "@bessel/client";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@bessel/ui/components/tabs";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft } from "lucide-react";
import { useState } from "react";
import { PageHeader, SoftButton } from "@/components/ui-kit";
import { client } from "@/lib/client";
import { CategoriesTab } from "./categories-tab";
import { RulesTab } from "./rules-tab";

export type CategorizationTab = "rules" | "categories";

/** Rules and categories, opened from the transactions page. */
export function CategorizationPage({
  onBack,
  initialTab = "rules",
}: {
  onBack: () => void;
  initialTab?: CategorizationTab;
}) {
  const [tab, setTab] = useState<CategorizationTab>(initialTab);
  const { data, isLoading } = useQuery(
    listCategoriesOptions({ client, query: { limit: 200 } }),
  );
  const categories = data?.items ?? [];

  return (
    <Tabs
      value={tab}
      onValueChange={(v) => setTab(v as CategorizationTab)}
      className="@container flex flex-col gap-6"
    >
      <PageHeader
        title="Rules and categories"
        summary={
          tab === "rules"
            ? "Rules sort imports by their bank text; a category you chose yourself always wins."
            : "Your categories, by group."
        }
      >
        <SoftButton onClick={onBack}>
          <ChevronLeft />
          Transactions
        </SoftButton>
      </PageHeader>
      <TabsList>
        <TabsTrigger value="rules">Rules</TabsTrigger>
        <TabsTrigger value="categories">Categories</TabsTrigger>
      </TabsList>
      <TabsContent value="rules">
        <RulesTab categories={categories} />
      </TabsContent>
      <TabsContent value="categories">
        <CategoriesTab categories={categories} isLoading={isLoading} />
      </TabsContent>
    </Tabs>
  );
}
