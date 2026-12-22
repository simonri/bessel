// @vitest-environment jsdom
import type { CategoryRuleSchema } from "@bessel/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  rules: [] as unknown[],
  remove: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { error: api.toastError, success: vi.fn() },
}));
vi.mock("./rule-dialog", () => ({ RuleDialog: () => null }));
vi.mock("@bessel/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bessel/client")>()),
  listCategoryRulesOptions: () => ({
    queryKey: [{ _id: "listCategoryRules" }],
    queryFn: async () => ({ items: api.rules }),
  }),
  deleteCategoryRuleMutation: () => ({ mutationFn: api.remove }),
}));

const { RulesTab } = await import("./rules-tab");

const rule = (id: string, pattern: string, transaction_count: number) =>
  ({
    id,
    pattern,
    category_id: "food",
    transaction_count,
  }) as CategoryRuleSchema;

async function mount() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RulesTab categories={[]} />
    </QueryClientProvider>,
  );
  await screen.findAllByTitle("Delete rule");
}

const openDelete = (index: number) =>
  fireEvent.click(screen.getAllByTitle("Delete rule")[index]);
const press = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));
const confirm = () => {
  const dialog = screen.getByRole("alertdialog");
  fireEvent.click(
    [...dialog.querySelectorAll("button")].find(
      (b) => b.textContent === "Delete rule",
    ) as HTMLElement,
  );
};

beforeEach(() => {
  api.rules = [rule("r1", "ica", 3), rule("r2", "sj", 0)];
  api.remove.mockReset().mockResolvedValue(undefined);
  api.toastError.mockReset();
});
afterEach(cleanup);

describe("deleting a rule", () => {
  it("leaves what it sorted alone unless told otherwise, and drops it from the list", async () => {
    await mount();
    openDelete(0);
    expect(screen.getByText(/The 3 transactions it sorted keep/)).toBeTruthy();
    expect(api.remove).not.toHaveBeenCalled();

    api.rules = [api.rules[1]];
    confirm();

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(api.remove.mock.calls[0][0]).toEqual({
      path: { rule_id: "r1" },
      query: { release: false },
    });
    await waitFor(() =>
      expect(screen.getAllByTitle("Delete rule")).toHaveLength(1),
    );
  });

  it("takes the categories back when that is ticked", async () => {
    await mount();
    openDelete(0);
    fireEvent.click(screen.getByRole("checkbox"));
    confirm();
    await waitFor(() => expect(api.remove).toHaveBeenCalledTimes(1));
    expect(api.remove.mock.calls[0][0].query).toEqual({ release: true });
  });

  it("forgets the tick when it's cancelled", async () => {
    await mount();
    openDelete(0);
    fireEvent.click(screen.getByRole("checkbox"));
    press("Cancel");
    openDelete(0);
    confirm();
    await waitFor(() => expect(api.remove).toHaveBeenCalledTimes(1));
    expect(api.remove.mock.calls[0][0].query).toEqual({ release: false });
  });

  it("offers nothing to take back for a rule that sorted nothing", async () => {
    await mount();
    openDelete(1);
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("stays open and says so when it fails", async () => {
    api.remove.mockRejectedValue(new Error("no"));
    await mount();
    openDelete(0);
    confirm();
    await waitFor(() => expect(api.toastError).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("alertdialog")).toBeTruthy();
  });
});
