// @vitest-environment jsdom
import type { AccountOverview } from "@bessel/client";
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
  bank: vi.fn(),
  avanza: vi.fn(),
  montrose: vi.fn(),
  update: vi.fn(),
  forget: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: { error: api.toastError } }));
vi.mock("@tanstack/react-router", () => ({ Link: () => null }));
vi.mock("@/lib/avanza-sync", () => ({
  desktopAvanza: () => ({ forget: api.forget }),
}));
vi.mock("@/components/accounts/account-actions", () => ({
  useAccountActions: () => ({ run: vi.fn(), pick: vi.fn(), busy: false }),
}));
vi.mock("@bessel/client", async (importOriginal) => {
  const query = (key: string, data: unknown) => () => ({
    queryKey: [key],
    queryFn: async () => data,
  });
  return {
    ...(await importOriginal<typeof import("@bessel/client")>()),
    disconnectBankConnectionMutation: () => ({ mutationFn: api.bank }),
    disconnectAvanzaMutation: () => ({ mutationFn: api.avanza }),
    disconnectMontroseMutation: () => ({ mutationFn: api.montrose }),
    updateBankAccountMutation: () => ({ mutationFn: api.update }),
    listTransactionsOptions: query("transactions", { items: [] }),
    getAvanzaOptions: query("avanza", { connection: null }),
    getMontroseOptions: query("montrose", { connection: null }),
    listBankConnectionsOptions: query("banks", {
      connections: [
        { id: "other-bank", bank_name: "Nordbanken", accounts: [] },
        { id: "this-bank", bank_name: "Testbanken", accounts: [] },
      ],
    }),
  };
});

const { AccountPanel } = await import("./account-panel");

function mount(kind: "bank" | "avanza" | "montrose", label: string) {
  const onRemove = vi.fn();
  const account = {
    id: "a1",
    name: "Savings",
    currency: "SEK",
    subtype: "checking",
    is_business: false,
    include_in_net_worth: true,
    current_balance: 0,
    group: "cash",
    source: { kind, label, logo: null, synced_at: null, issue: null },
    holdings_value: null,
    last_transaction: null,
    history: [],
  } as unknown as AccountOverview;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AccountPanel
        account={account}
        onOpenChange={() => {}}
        onRemove={onRemove}
      />
    </QueryClientProvider>,
  );
  return { account, onRemove };
}

const press = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset().mockResolvedValue({});
});
afterEach(cleanup);

describe("disconnecting an account's source", () => {
  it.each([
    ["bank", "Testbanken"],
    ["avanza", "Avanza"],
    ["montrose", "Montrose"],
  ] as const)("asks first, then disconnects only %s", async (kind, label) => {
    mount(kind, label);
    fireEvent.click(
      await screen.findByRole("button", { name: `Disconnect ${label}` }),
    );
    expect(screen.getByText(/Everything already imported stays/)).toBeTruthy();
    expect(api[kind]).not.toHaveBeenCalled();

    press(`Disconnect ${label}`);

    await waitFor(() => expect(api[kind]).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    for (const other of ["bank", "avanza", "montrose"] as const)
      if (other !== kind) expect(api[other]).not.toHaveBeenCalled();
    expect(api.forget).toHaveBeenCalledTimes(kind === "avanza" ? 1 : 0);
  });

  it("disconnects the account's own bank, not another one", async () => {
    mount("bank", "Testbanken");
    fireEvent.click(
      await screen.findByRole("button", { name: "Disconnect Testbanken" }),
    );
    press("Disconnect Testbanken");
    await waitFor(() => expect(api.bank).toHaveBeenCalledTimes(1));
    expect(api.bank.mock.calls[0][0].path).toEqual({
      connection_id: "this-bank",
    });
  });

  it("keeps the login on this computer when the server couldn't disconnect", async () => {
    api.avanza.mockRejectedValue(new Error("no"));
    mount("avanza", "Avanza");
    press("Disconnect Avanza");
    press("Disconnect Avanza");
    await waitFor(() => expect(api.toastError).toHaveBeenCalledTimes(1));
    expect(api.forget).not.toHaveBeenCalled();
  });
});

describe("removing an account", () => {
  it("happens only after a yes", () => {
    const { account, onRemove } = mount("montrose", "Montrose");
    press("Remove account");
    press("Cancel");
    expect(onRemove).not.toHaveBeenCalled();

    press("Remove account");
    press("Remove account");
    expect(onRemove.mock.calls).toEqual([[account]]);
  });
});
