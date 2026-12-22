import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@bessel/ui/components/tabs";
import { KnownAboutYou } from "@/components/settings-claude-memory";
import { PageHeader } from "@/components/ui-kit";
import { LifePeople } from "./life-people";
import { LifeTimeline } from "./life-timeline";

/** What Claude knows, in its three parts: what happened, who is in it, and what is true about the user. */
export function LifePage() {
  return (
    <Tabs
      defaultValue="timeline"
      className="@container mx-auto flex w-full max-w-4xl flex-col gap-5"
    >
      <PageHeader
        title="Life"
        summary="What Claude knows: what happened and when, the people in your life, and you"
      />
      <TabsList>
        <TabsTrigger value="timeline">Timeline</TabsTrigger>
        <TabsTrigger value="people">People</TabsTrigger>
        <TabsTrigger value="you">About you</TabsTrigger>
      </TabsList>
      <TabsContent value="timeline">
        <LifeTimeline />
      </TabsContent>
      <TabsContent value="people">
        <LifePeople />
      </TabsContent>
      <TabsContent value="you">
        <KnownAboutYou />
      </TabsContent>
    </Tabs>
  );
}
