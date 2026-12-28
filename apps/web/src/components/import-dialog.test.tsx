// @vitest-environment jsdom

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
  file: vi.fn(),
  klarna: vi.fn(),
  read: vi.fn(),
  needs: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { error: api.toastError, success: vi.fn() },
}));
vi.mock("@bessel/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bessel/client")>()),
  listBankAccountsOptions: () => ({
    queryKey: ["accounts"],
    queryFn: async () => ({
      items: [{ id: "a1", name: "Savings", currency: "SEK" }],
    }),
  }),
  importTransactionsMutation: () => ({ mutationFn: api.file }),
  getKlarnaNeeds: api.needs,
  importKlarnaResponsesMutation: () => ({ mutationFn: api.klarna }),
}));

const { ImportDialog } = await import("./import-dialog");

function mount(source: string) {
  const onOpenChange = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ImportDialog
        open
        onOpenChange={onOpenChange}
        preset={{ source, bankAccountId: "a1" }}
      />
    </QueryClientProvider>,
  );
  return onOpenChange;
}

const button = (name: string) =>
  screen.getByRole("button", { name }) as HTMLButtonElement;
const plain = () => (document.body.textContent ?? "").replace(/\s/g, " ");
const imported = {
  created: 2,
  updated: 0,
  paid_at_purchase: 0,
  declined: 0,
  payments: 1,
  owed: 100_00,
  drift: 0,
  unrecognized_plans: [],
};

beforeEach(() => {
  api.file.mockReset().mockResolvedValue({ created: 4, skipped: 1 });
  api.klarna.mockReset().mockResolvedValue(imported);
  api.read.mockReset();
  api.needs.mockReset().mockResolvedValue({
    data: { newest_purchases_since: new Date("2026-12-08") },
  });
  api.toastError.mockReset();
});
afterEach(() => {
  cleanup();
  window.electron = undefined;
});

describe("importing a bank's file", () => {
  it("sends the file to the chosen account and tells what came of it", async () => {
    mount("marginalen");
    await waitFor(() => expect(button("Import").disabled).toBe(true));
    const file = new File(["a;b"], "export.csv");
    fireEvent.change(screen.getByLabelText(/^File/), {
      target: { files: [file] },
    });
    await waitFor(() => expect(button("Import").disabled).toBe(false));
    fireEvent.click(button("Import"));

    expect(await screen.findByText("4 transactions imported")).toBeTruthy();
    expect(screen.getByText("1 duplicates skipped")).toBeTruthy();
    expect(api.file.mock.calls[0][0]).toMatchObject({
      body: { file },
      query: { bank: "marginalen", bank_account_id: "a1" },
    });
    expect(screen.queryByRole("button", { name: "Import" })).toBeNull();
  });

  it("can be tried again when it fails", async () => {
    api.file.mockRejectedValue(new Error("no"));
    mount("marginalen");
    fireEvent.change(await screen.findByLabelText(/^File/), {
      target: { files: [new File(["a"], "export.csv")] },
    });
    await waitFor(() => expect(button("Import").disabled).toBe(false));
    fireEvent.click(button("Import"));
    await waitFor(() => expect(api.toastError).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(button("Import").disabled).toBe(false));
  });
});

describe("importing from Klarna in the desktop app", () => {
  const signIn = async () => {
    window.electron = {
      klarna: { read: api.read },
    } as unknown as typeof window.electron;
    mount("klarna");
    await waitFor(() =>
      expect(button("Sign in to Klarna").disabled).toBe(false),
    );
    fireEvent.click(button("Sign in to Klarna"));
  };

  const responses = {
    purchases: [{ data: {} }],
    active: {},
    completed: {},
    newest_purchases: [],
  };

  it("imports what the app read, back to the day the logos are missing from", async () => {
    api.read.mockResolvedValue(responses);
    await signIn();
    await screen.findByText("2 pay later purchases imported");
    expect(api.read).toHaveBeenCalledWith("2026-12-08");
    expect(api.klarna.mock.calls[0][0].body).toEqual({
      bank_account_id: "a1",
      ...responses,
    });
    expect(plain()).toContain("Matches Klarna: 100");
  });

  it("warns when Bessel and Klarna don't agree on what is owed", async () => {
    api.klarna.mockResolvedValue({ ...imported, drift: -25_00 });
    api.read.mockResolvedValue(responses);
    await signIn();
    await screen.findByText(/a purchase or payment is missing/);
    expect(plain()).toMatch(/you owe 100\D.*Bessel 75\D/);
  });

  it("imports nothing when the window is closed", async () => {
    api.read.mockResolvedValue(null);
    await signIn();
    await waitFor(() => expect(api.read).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(button("Sign in to Klarna").disabled).toBe(false),
    );
    expect(api.klarna).not.toHaveBeenCalled();
    expect(api.toastError).not.toHaveBeenCalled();
  });

  it("says so when the window couldn't open", async () => {
    api.read.mockRejectedValue(new Error("no"));
    await signIn();
    await waitFor(() => expect(api.toastError).toHaveBeenCalledTimes(1));
    expect(api.klarna).not.toHaveBeenCalled();
  });

  it("says where to do it when this isn't the desktop app", async () => {
    mount("klarna");
    await screen.findByText(/needs the Bessel app on your computer/);
    expect(button("Sign in to Klarna").disabled).toBe(true);
  });
});
