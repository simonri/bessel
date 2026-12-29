import { Suspense } from "react";
import preview from "#.storybook/preview";
import { PAGE_LOADING, pageIsReady } from "#.storybook/ready";
import { wholeApi } from "#.storybook/schema-api";
import { MODULE_REGISTRY } from "@/components/canvas/module-registry";
import {
  type ModuleKey,
  WindowManager,
} from "@/components/canvas/window-manager";
import { SettingsDialogProvider } from "@/components/settings-dialog";

/** Every widget as wide as it opens: narrow, on a screen that isn't. */
function Widget({ module }: { module: ModuleKey }) {
  const { component: Component, noPadding } = MODULE_REGISTRY[module];
  return (
    <WindowManager>
      <SettingsDialogProvider>
        <div className="flex h-96 w-full max-w-[350px] flex-col overflow-hidden rounded-xl bg-surface">
          <div
            className={
              noPadding
                ? "min-h-0 flex-1"
                : "flex min-h-0 flex-1 flex-col overflow-y-auto p-4"
            }
          >
            <Suspense fallback={<p>{PAGE_LOADING}</p>}>
              <Component />
            </Suspense>
          </div>
        </div>
      </SettingsDialogProvider>
    </WindowManager>
  );
}

const meta = preview.meta({
  title: "Pages/Widgets",
  component: Widget,
  parameters: { flush: true },
  args: { module: "tasks" },
  beforeEach: ({ msw }) => msw.use(...wholeApi("filled")),
  play: pageIsReady,
});

export const Transactions = meta.story({ args: { module: "transactions" } });
export const Recurring = meta.story({ args: { module: "recurring" } });
export const Accounts = meta.story({ args: { module: "accounts" } });
export const Investments = meta.story({ args: { module: "investments" } });
export const Tasks = meta.story({ args: { module: "tasks" } });
export const Travel = meta.story({ args: { module: "travel" } });
export const Activity = meta.story({ args: { module: "activity" } });
export const Sleep = meta.story({ args: { module: "sleep" } });
export const Timeline = meta.story({ args: { module: "timeline" } });
export const Hyperliquid = meta.story({ args: { module: "hyperliquid" } });
export const GoogleTimeline = meta.story({
  args: { module: "googleTimeline" },
});
export const Calendar = meta.story({ args: { module: "calendar" } });
export const Time = meta.story({ args: { module: "time" } });
export const Climate = meta.story({ args: { module: "climate" } });
export const Recipes = meta.story({ args: { module: "recipes" } });
export const MailWidget = meta.story({ args: { module: "mail" } });
export const Contacts = meta.story({ args: { module: "contacts" } });
