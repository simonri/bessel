import type {
  AccountOverview,
  CategoryRuleSchema,
  CategorySchema,
  EventBrief,
  PlaceSchema,
  RecipeSchema,
  TaskSchema,
  TimeProjectSchema,
  TransactionSchema,
} from "@bessel/client";
import { Dialog } from "@bessel/ui/components/dialog";
import { HttpResponse, http } from "msw";
import { expect, fireEvent, screen, waitFor } from "storybook/test";
import preview from "#.storybook/preview";
import { pageIsReady } from "#.storybook/ready";
import { example, examples, wholeApi } from "#.storybook/schema-api";
import { AccountActionsProvider } from "./accounts/account-actions";
import { AccountPanel } from "./accounts/account-panel";
import { AddAccountDialog } from "./accounts/add-account-dialog";
import { AddPlaceDialog } from "./add-place-dialog";
import { AvanzaConnectDialog } from "./avanza/avanza-connect-dialog";
import { AgentUsageDropdown } from "./canvas/agent-usage-dropdown";
import { NotificationBell } from "./canvas/notification-bell";
import { TimeSinceDropdown } from "./canvas/time-since-dropdown";
import { WindowManager } from "./canvas/window-manager";
import { CategoryDialog } from "./categorization/category-dialog";
import { DeleteCategoryDialog } from "./categorization/delete-category-dialog";
import { RuleDialog } from "./categorization/rule-dialog";
import { ConfirmDeleteDialog } from "./confirm-delete-dialog";
import { TaskFormDialog } from "./create-task-dialog";
import { EditPlaceDialog } from "./edit-place-dialog";
import { ImportDialog } from "./import-dialog";
import { EventDialog } from "./life/event-dialog";
import { CookedMenu } from "./recipes/recipe-cooked";
import { RecipeImportDialog } from "./recipes/recipe-import-dialog";
import { SettingsDialogProvider } from "./settings-dialog";
import { ShortcutsDialog } from "./shortcuts-dialog";
import { TaskDetailDialog } from "./task-detail-dialog";
import { SendToClaudeDialog } from "./tasks/send-to-claude";
import { ProjectsPopover } from "./time-tracking/projects-popover";
import { DeleteTransactionsDialog } from "./transactions/delete-transactions-dialog";
import { TransactionPanel } from "./transactions/transaction-panel";
import { TagsField } from "./transactions/transaction-tags";
import { WhatsAppLinkDialog } from "./whatsapp-link-dialog";

async function dialogIsOpen() {
  await waitFor(() => {
    if (!document.querySelector("[role=dialog], [role=alertdialog]")) {
      throw new Error("Nothing opened");
    }
  });
  await pageIsReady();
}

/** What opens on top of a page: the page's own stories never open it. */
const meta = preview.meta({
  title: "Pages/Dialogs",
  decorators: [
    (Story) => (
      <WindowManager>
        <SettingsDialogProvider>
          <AccountActionsProvider
            onReview={nothing}
            onAvanzaConnected={nothing}
            onPick={nothing}
          >
            <Story />
          </AccountActionsProvider>
        </SettingsDialogProvider>
      </WindowManager>
    ),
  ],
  beforeEach: ({ msw }) => msw.use(...wholeApi("filled")),
  play: dialogIsOpen,
});

function nothing() {}
const shown = { open: true, onOpenChange: nothing };
const LONG = 1;
const ONE_WORD = 2;

const categories = examples<CategorySchema>("CategorySchema");
const projects = examples<TimeProjectSchema>("TimeProjectSchema");

export const NewTask = meta.story(() => <TaskFormDialog {...shown} />);

function OneTask({ row, ...changed }: { row: number } & Partial<TaskSchema>) {
  return (
    <Dialog open>
      <TaskDetailDialog
        task={{ ...example<TaskSchema>("TaskSchema", row), ...changed }}
        projects={["Home", "Work"]}
        onUpdate={nothing}
        onStatusChange={nothing}
        onComplete={nothing}
        onReopen={nothing}
        onDelete={nothing}
        onSaveDescription={async () => {}}
        onDeleteAttachment={nothing}
        completePending={false}
        reopenPending={false}
      />
    </Dialog>
  );
}
export const Task = meta.story(() => <OneTask row={LONG} />);
export const TaskWithLongWord = meta.story(() => <OneTask row={ONE_WORD} />);
export const TaskWithClaude = meta.story(() => (
  <OneTask row={LONG} assignee="claude" status="todo" returned_reason={null} />
));
export const TaskGivenBack = meta.story(() => (
  <OneTask
    row={LONG}
    assignee="me"
    status="todo"
    returned_reason={`Which evening, and for how many? ${"x".repeat(90)}`}
  />
));
export const TaskWithLongNotes = meta.story({
  render: () => (
    <OneTask
      row={LONG}
      description={Array.from(
        { length: 40 },
        (_, i) =>
          `Note ${i + 1}: the caretaker came by and measured the noise.`,
      ).join("\n\n")}
    />
  ),
  play: async () => {
    await dialogIsOpen();
    const body = screen.getByTestId("task-body");
    const buttons = screen.getByRole("button", { name: "Mark as done" });
    const dialog = screen.getByRole("dialog");
    await expect(body.scrollHeight).toBeGreaterThan(body.clientHeight);
    await expect(body.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      buttons.getBoundingClientRect().top,
    );
    await expect(buttons.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      dialog.getBoundingClientRect().bottom,
    );
    // The editor draws the lines you scroll to.
    await waitFor(
      async () => {
        screen.getByLabelText("Description").scrollIntoView({ block: "end" });
        await expect(
          screen.getByText(/Note 40:/).getBoundingClientRect().bottom,
        ).toBeLessThanOrEqual(buttons.getBoundingClientRect().top);
      },
      { timeout: 15_000 },
    );
  },
});

export const SendToClaude = meta.story(() => (
  <SendToClaudeDialog
    {...shown}
    tasks={examples<TaskSchema>("TaskSchema")}
    onSent={nothing}
  />
));

function OneTransaction({ row }: { row: number }) {
  return (
    <TransactionPanel
      transaction={example<TransactionSchema>("TransactionSchema", row)}
      account="Everyday"
      categories={categories}
      handlers={{
        onOpen: nothing,
        onDelete: nothing,
        onToggleBusiness: nothing,
        onUnpair: nothing,
        onBulkSuggestion: nothing,
        onReview: nothing,
      }}
      onOpenChange={nothing}
    />
  );
}
export const Transaction = meta.story(() => <OneTransaction row={LONG} />);
export const TransactionWithLongWord = meta.story(() => (
  <OneTransaction row={ONE_WORD} />
));

export const TransactionTags = meta.story({
  render: () => (
    <TagsField
      transaction={example<TransactionSchema>("TransactionSchema", LONG)}
    />
  ),
  play: pageIsReady,
});

export const Account = meta.story(() => (
  <AccountPanel
    account={example<AccountOverview>("AccountOverview", LONG)}
    onOpenChange={nothing}
    onRemove={nothing}
  />
));

export const AddAccount = meta.story(() => (
  <AddAccountDialog state={{ step: "choose" }} onStateChange={nothing} />
));
export const AddAccountByHand = meta.story(() => (
  <AddAccountDialog
    state={{ step: "details", via: "manual" }}
    onStateChange={nothing}
  />
));
export const PickBankAccounts = meta.story(() => (
  <AddAccountDialog
    state={{ step: "pick", source: "bank", bankName: "The Bank" }}
    onStateChange={nothing}
  />
));

export const ConnectAvanza = meta.story(() => (
  <AvanzaConnectDialog {...shown} onConnect={async () => {}} />
));
export const ImportStatement = meta.story(() => <ImportDialog {...shown} />);

export const Category = meta.story(() => (
  <CategoryDialog
    target={{ kind: "edit", category: categories[LONG] }}
    groups={categories}
    onDone={nothing}
  />
));
export const DeleteCategory = meta.story(() => (
  <DeleteCategoryDialog
    category={categories[ONE_WORD]}
    categories={categories}
    onDone={nothing}
  />
));
export const Rule = meta.story({
  render: () => (
    <RuleDialog
      {...shown}
      rule={example<CategoryRuleSchema>("CategoryRuleSchema", LONG)}
      categories={categories}
    />
  ),
  beforeEach: ({ msw }) =>
    msw.use(
      http.post("*/v1/categories/rules/preview", () =>
        HttpResponse.json(example<object>("CategoryRulePreview")),
      ),
    ),
});

export const LifeEvent = meta.story(() => (
  <EventDialog
    open
    event={example<EventBrief>("EventBrief", LONG)}
    onClose={nothing}
    onSaved={nothing}
  />
));

export const ImportRecipe = meta.story(() => (
  <RecipeImportDialog {...shown} onImported={nothing} />
));

export const Confirm = meta.story(() => (
  <ConfirmDeleteDialog
    confirmLabel="Delete recipe"
    {...shown}
    title={`Delete ${"Unbroken".repeat(9)}?`}
    description="It can't be brought back."
    onConfirm={nothing}
  />
));

export const Shortcuts = meta.story(() => <ShortcutsDialog {...shown} />);
export const LinkWhatsApp = meta.story(() => <WhatsAppLinkDialog {...shown} />);

export const LinkingWhatsApp = meta.story({
  render: () => <WhatsAppLinkDialog {...shown} />,
  beforeEach: () => {
    window.electron = {
      platform: "linux",
      whatsapp: {
        onStep: () => nothing,
        status: async () => ({
          linked: false,
          active: false,
          step: { step: "history", messages: 2486, quiet: true },
        }),
      },
    } as unknown as typeof window.electron;
    return () => {
      window.electron = undefined;
    };
  },
});

/** Opened by its own button, as when used. */
const opened = {
  play: async () => {
    await pageIsReady();
    fireEvent.click(screen.getAllByRole("button")[0]);
    await dialogIsOpen();
  },
};

export const NewPlace = meta.story({
  render: () => <AddPlaceDialog />,
  ...opened,
});
export const EditPlace = meta.story({
  render: () => (
    <EditPlaceDialog place={example<PlaceSchema>("PlaceSchema", LONG)} />
  ),
  ...opened,
});
export const Notifications = meta.story({
  render: () => <NotificationBell />,
  ...opened,
});
export const TimeSince = meta.story({
  render: () => <TimeSinceDropdown />,
  ...opened,
});
export const AgentUsage = meta.story({
  render: () => <AgentUsageDropdown />,
  ...opened,
});
export const TimeProjects = meta.story({
  render: () => (
    <ProjectsPopover
      projects={projects}
      writes={{ createProject: nothing, updateProject: nothing } as never}
    />
  ),
  ...opened,
});
export const RecipeCooked = meta.story({
  render: () => (
    <CookedMenu
      recipe={example<RecipeSchema>("RecipeSchema", LONG)}
      today="2026-10-05"
      onLog={nothing}
      onRemove={nothing}
    />
  ),
  ...opened,
});
export const DeleteTransactions = meta.story(() => (
  <DeleteTransactionsDialog
    ids={["t1", "t2", "t3"]}
    onConfirm={nothing}
    onClose={nothing}
  />
));
