// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DeleteTransactionsDialog } from "./delete-transactions-dialog";

afterEach(cleanup);

function mount(ids: string[] | null) {
  const onConfirm = vi.fn();
  const onClose = vi.fn();
  render(
    <DeleteTransactionsDialog
      ids={ids}
      onConfirm={onConfirm}
      onClose={onClose}
    />,
  );
  return { onConfirm, onClose };
}

const press = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));

describe("DeleteTransactionsDialog", () => {
  it("says how many go, and deletes them only when confirmed", () => {
    const { onConfirm, onClose } = mount(["t1", "t2", "t3"]);
    expect(onConfirm).not.toHaveBeenCalled();

    press("Delete 3 transactions");

    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(["t1", "t2", "t3"]);
    expect(onClose).toHaveBeenCalled();
  });

  it("keeps them when cancelled", () => {
    const { onConfirm, onClose } = mount(["t1"]);
    expect(
      screen.getByRole("button", { name: "Delete transaction" }),
    ).toBeTruthy();

    press("Cancel");

    expect(onConfirm).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("stays away until something is about to go", () => {
    mount(null);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
