import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@bessel/ui/components/tabs";
import { KnownAboutYou } from "@/components/settings-claude-memory";
import { PreparedBlock } from "@/components/today/prepared-block";
import { PageHeader } from "@/components/ui-kit";
import { LifeChanges } from "./life-changes";
import { LifeStory } from "./life-story";
import { LifeTimeline } from "./life-timeline";

/** What Claude knows about the user: what happened, and what is true. The people in it are on the People page. */
export function LifePage() {
  return (
    <Tabs
      defaultValue="timeline"
      className="@container mx-auto flex w-full max-w-6xl flex-col gap-6"
    >
      <PageHeader title="Life" />
      <PreparedBlock on="life" />
      <TabsList>
        <TabsTrigger value="timeline">Timeline</TabsTrigger>
        <TabsTrigger value="story">Story</TabsTrigger>
        <TabsTrigger value="you">About you</TabsTrigger>
        <TabsTrigger value="changes">Changes</TabsTrigger>
      </TabsList>
      <TabsContent value="timeline">
        <LifeTimeline />
      </TabsContent>
      <TabsContent value="story">
        <LifeStory />
      </TabsContent>
      <TabsContent value="you">
        <KnownAboutYou />
      </TabsContent>
      <TabsContent value="changes">
        <LifeChanges />
      </TabsContent>
    </Tabs>
  );
}
