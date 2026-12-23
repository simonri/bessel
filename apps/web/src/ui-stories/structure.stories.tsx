import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@bessel/ui/components/collapsible";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@bessel/ui/components/resizable";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@bessel/ui/components/tabs";
import preview from "#.storybook/preview";
import { LONG_TEXT } from "./text";

const meta = preview.meta({ title: "UI/Structure" });

const tabs = (variant: "default" | "line") => (
  <Tabs defaultValue="week">
    <TabsList variant={variant}>
      <TabsTrigger value="day">Day</TabsTrigger>
      <TabsTrigger value="week">Week</TabsTrigger>
      <TabsTrigger value="month" disabled>
        Month
      </TabsTrigger>
    </TabsList>
    <TabsContent value="week">{LONG_TEXT}</TabsContent>
  </Tabs>
);

export const TabsFilled = meta.story({ render: () => tabs("default") });
export const TabsUnderlined = meta.story({ render: () => tabs("line") });

export const Folded = meta.story({
  render: () => (
    <Collapsible>
      <CollapsibleTrigger>Show the rest</CollapsibleTrigger>
      <CollapsibleContent>{LONG_TEXT}</CollapsibleContent>
    </Collapsible>
  ),
});

export const Unfolded = meta.story({
  render: () => (
    <Collapsible defaultOpen>
      <CollapsibleTrigger>Hide the rest</CollapsibleTrigger>
      <CollapsibleContent>{LONG_TEXT}</CollapsibleContent>
    </Collapsible>
  ),
});

export const Panels = meta.story({
  render: () => (
    <div className="h-40">
      <ResizablePanelGroup>
        <ResizablePanel>{LONG_TEXT}</ResizablePanel>
        <ResizableHandle withHandle />
        <ResizablePanel>{LONG_TEXT}</ResizablePanel>
      </ResizablePanelGroup>
    </div>
  ),
});
