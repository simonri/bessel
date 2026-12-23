// @vitest-environment jsdom
import type { CategorySchema, TransactionSchema } from "@bessel/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("@/components/category-cell", () => ({
  CategoryCell: ({ categoryId }: { categoryId: string | null }) => (
    <span>category picker {categoryId ?? "none"}</span>
  ),
}));

vi.mock("./transaction-documents", () => ({
  TransactionDocuments: ({ transactionId }: { transactionId: string }) => (
    <span>documents of {transactionId}</span>
  ),
}));

const { TransactionList, groupByDay } = await import("./transaction-list");
const { TransactionPanel } = await import("./transaction-panel");

const plain = (text: string | null) =>
  (text ?? "").replace(/\s/g, " ").replace(/−/g, "-");

function tx(overrides: Partial<TransactionSchema>): TransactionSchema {
  return {
    id: "t1",
    amount: 10000,
    currency: "SEK",
    transaction_date: new Date("2026-10-20"),
    direction: "debit",
    description: "ICA Nära",
    category_id: "food",
    transaction_type: null,
    dedup_hash: "h",
    bank_account_id: "a1",
    raw_id: null,
    is_business: false,
    transfer_id: null,
    created_at: new Date("2026-10-20"),
    modified_at: null,
    ...overrides,
  } as TransactionSchema;
}

const categories = [
  { id: "food", name: "Mat & dagligvaror", color: "#fb923c", parent_id: "p" },
] as CategorySchema[];

function handlers() {
  return {
    onOpen: vi.fn(),
    onDelete: vi.fn(),
    onToggleBusiness: vi.fn(),
    onUnpair: vi.fn(),
    onBulkSuggestion: vi.fn(),
    onReview: vi.fn(),
  };
}

function mount(
  transactions: TransactionSchema[],
  selected = new Set<string>(),
  on = handlers(),
) {
  const onSelectedChange = vi.fn();
  render(
    <TransactionList
      transactions={transactions}
      accounts={new Map([["a1", "Lönekonto"]])}
      categories={categories}
      selected={selected}
      onSelectedChange={onSelectedChange}
      handlers={on}
    />,
  );
  return { on, onSelectedChange };
}

afterEach(cleanup);

describe("groupByDay", () => {
  it("starts a group each time the day changes", () => {
    const groups = groupByDay([
      tx({ id: "a", transaction_date: new Date("2026-10-20") }),
      tx({ id: "b", transaction_date: new Date("2026-10-20") }),
      tx({ id: "c", transaction_date: new Date("2026-10-18") }),
    ]);
    expect(groups.map((g) => [g.key, g.transactions.map((t) => t.id)])).toEqual(
      [
        ["2026-10-20", ["a", "b"]],
        ["2026-10-18", ["c"]],
      ],
    );
  });

  describe("west of UTC", () => {
    beforeAll(() => {
      vi.stubEnv("TZ", "America/New_York");
    });
    afterAll(() => {
      vi.unstubAllEnvs();
    });

    it("keeps each transaction on the day the bank booked it", () => {
      const [group] = groupByDay([
        tx({ transaction_date: new Date("2026-10-20") }),
      ]);
      expect(group.key).toBe("2026-10-20");
      expect(group.day.getDate()).toBe(20);
    });

    it("dates the open transaction by that day too", () => {
      render(
        <QueryClientProvider client={new QueryClient()}>
          <TransactionPanel
            transaction={tx({})}
            account="Lönekonto"
            categories={categories}
            handlers={handlers()}
            onOpenChange={vi.fn()}
          />
        </QueryClientProvider>,
      );
      expect(screen.getByText("Tuesday 20 October 2026")).toBeTruthy();
    });
  });
});

describe("TransactionList", () => {
  it("totals each day's own money, leaving out transfers and company costs", () => {
    mount([
      tx({ id: "a", amount: 10000 }),
      tx({ id: "b", amount: 50000, direction: "credit" }),
      tx({ id: "c", amount: 99900, transfer_id: "x" }),
      tx({ id: "d", amount: 77700, is_business: true }),
      tx({ id: "e", amount: 33300, company_account: true }),
    ]);

    const day = screen.getByRole("region", { name: "Tue 20 Oct" });
    expect(
      plain(day.querySelector("h3")?.parentElement?.textContent ?? null),
    ).toBe("Tue 20 Oct+400 kr");
  });

  it("badges company money, whether on a company account or marked by hand", () => {
    mount([
      tx({ id: "a", description: "Hetzner", company_account: true }),
      tx({ id: "b", description: "Cloudflare", is_business: true }),
      tx({ id: "c", description: "ICA" }),
    ]);

    const badged = (name: string) =>
      within(
        screen.getByRole("button", { name: new RegExp(`^${name}`) }),
      ).queryByText("Company") !== null;
    expect(["Hetzner", "Cloudflare", "ICA"].map(badged)).toEqual([
      true,
      true,
      false,
    ]);
  });

  it("offers to mark a company expense only off the company's accounts", () => {
    mount([
      tx({ id: "a", description: "Hetzner", company_account: true }),
      tx({ id: "b", description: "ICA" }),
    ]);

    const items = (name: string) => {
      fireEvent.keyDown(
        screen.getByRole("button", { name: `More for ${name}` }),
        { key: "Enter" },
      );
      const labels = screen
        .getAllByRole("menuitem")
        .map((item) => item.textContent);
      fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
      return labels;
    };
    expect(items("ICA")).toContain("Mark as company expense");
    expect(items("Hetzner")).not.toContain("Mark as company expense");
    expect(items("Hetzner")).toContain("Delete transaction");
  });

  it("shows amounts with their sign and öre, and transfers without a category", () => {
    mount([
      tx({ id: "a", amount: 8950 }),
      tx({ id: "b", description: "Till sparkonto", transfer_id: "x" }),
    ]);

    expect(
      screen.getAllByText(/89,50 kr/).map((e) => plain(e.textContent)),
    ).toContain("-89,50 kr");
    const transfer = screen
      .getByRole("button", { name: /^Till sparkonto/ })
      .closest("li") as HTMLElement;
    expect(within(transfer).queryByText(/category picker/)).toBeNull();
    expect(
      within(transfer).getAllByText(/Between your accounts/).length,
    ).toBeGreaterThan(0);
  });

  it("shows the merchant's logo, and the category's initial if it doesn't load", () => {
    mount([
      tx({
        id: "a",
        description: "Hallon",
        logo_url: "https://assets.klarnacdn.net/image/a/b",
      }),
      tx({ id: "b", description: "ICA Nära" }),
    ]);

    const [logo] = Array.from(document.querySelectorAll("img"));
    expect(logo.getAttribute("src")).toBe(
      "https://assets.klarnacdn.net/image/a/b",
    );
    expect(document.querySelectorAll("img")).toHaveLength(1);

    fireEvent.error(logo);

    expect(document.querySelectorAll("img")).toHaveLength(0);
    expect(screen.getAllByText("M")).toHaveLength(2);
  });

  it("files a broker's movement by its kind, with nothing to categorize", () => {
    mount([
      tx({
        id: "a",
        description: "Avkastningsskatt",
        category_id: null,
        transaction_type: "UNKNOWN",
        investment_kind: "tax",
      }),
    ]);

    const row = screen
      .getByRole("button", { name: /^Avkastningsskatt/ })
      .closest("li") as HTMLElement;
    expect(within(row).queryByText(/category picker/)).toBeNull();
    expect(within(row).getAllByText(/Skatt/).length).toBeGreaterThan(0);
    expect(within(row).queryByText(/No category/)).toBeNull();
  });

  it("opens a transaction when its description is clicked", () => {
    const transaction = tx({});
    const { on } = mount([transaction]);

    fireEvent.click(screen.getByRole("button", { name: /^ICA Nära/ }));

    expect(on.onOpen).toHaveBeenCalledWith(transaction);
  });

  it("selects one row, or all of them", () => {
    const { onSelectedChange } = mount([tx({ id: "a" }), tx({ id: "b" })]);

    fireEvent.click(
      screen.getAllByRole("checkbox", { name: "Select ICA Nära" })[1],
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));

    expect(onSelectedChange.mock.calls.map(([s]) => [...s])).toEqual([
      ["b"],
      ["a", "b"],
    ]);
  });

  it("says how many are selected", () => {
    mount([tx({ id: "a" }), tx({ id: "b" })], new Set(["a"]));

    expect(screen.getByText("1 selected")).toBeTruthy();
  });
});

describe("TransactionList names", () => {
  it("shows the name the user gave in place of the bank's text", () => {
    mount([
      tx({ id: "a", description: "ANTHROPIC* CLAUDE SUB", name: "Claude" }),
      tx({ id: "b", description: "ICA Nära" }),
    ]);

    expect(screen.getByText("Claude")).toBeTruthy();
    expect(screen.queryByText("ANTHROPIC* CLAUDE SUB")).toBeNull();
    expect(screen.getByText("ICA Nära")).toBeTruthy();
  });
});

describe("TransactionList paperclip", () => {
  it("shows which rows already have an invoice or receipt", () => {
    mount([
      tx({ id: "a", description: "Kept", document_count: 2 }),
      tx({ id: "b", description: "Missing", document_count: 0 }),
    ]);

    expect(
      screen.getByLabelText("Has 2 invoices or receipts").closest("li"),
    ).toBe(screen.getByText("Kept").closest("li"));
    expect(screen.queryAllByLabelText(/invoice or receipt/)).toHaveLength(0);
  });
});

describe("TransactionPanel", () => {
  function mountPanel(transaction: TransactionSchema) {
    const on = handlers();
    const onOpenChange = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TransactionPanel
          transaction={transaction}
          account="Lönekonto"
          categories={categories}
          handlers={on}
          onOpenChange={onOpenChange}
        />
      </QueryClientProvider>,
    );
    return { on, onOpenChange };
  }

  it("marks a company expense and deletes, closing first", () => {
    const { on, onOpenChange } = mountPanel(tx({}));

    fireEvent.click(screen.getByRole("switch", { name: "Company expense" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete transaction" }));

    expect(on.onToggleBusiness).toHaveBeenCalledWith("t1", true);
    expect(on.onDelete).toHaveBeenCalledWith(["t1"]);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.getByText("category picker food")).toBeTruthy();
    expect(screen.getByText("documents of t1")).toBeTruthy();
  });

  it("keeps a company account's transaction a company expense", () => {
    const { on } = mountPanel(tx({ company_account: true }));

    const toggle = screen.getByRole("switch", { name: "Company expense" });
    fireEvent.click(toggle);

    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(toggle.hasAttribute("disabled")).toBe(true);
    expect(on.onToggleBusiness).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        "On your company's account, so it's always the company's.",
      ),
    ).not.toBeNull();
  });

  it("leaves a field on Escape without closing, and closes on Escape outside one", () => {
    const { onOpenChange } = mountPanel(tx({}));

    fireEvent.keyDown(screen.getByLabelText("Note"), { key: "Escape" });
    expect(onOpenChange).not.toHaveBeenCalled();

    fireEvent.keyDown(screen.getByRole("switch", { name: "Company expense" }), {
      key: "Escape",
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("says what a broker's movement is instead of asking for a category", () => {
    mountPanel(tx({ investment_kind: "fee", description: "Riskpremie" }));

    expect(screen.getByText("What it is")).toBeTruthy();
    expect(screen.getByText("Avgift")).toBeTruthy();
    expect(screen.queryByText(/category picker/)).toBeNull();
  });

  it("lets a transfer count again, and has no category for it", () => {
    const { on } = mountPanel(tx({ transfer_id: "x" }));

    fireEvent.click(
      screen.getByRole("button", { name: "It's not - count it" }),
    );

    expect(on.onUnpair).toHaveBeenCalledWith("t1");
    expect(screen.queryByText(/category picker/)).toBeNull();
  });
});
