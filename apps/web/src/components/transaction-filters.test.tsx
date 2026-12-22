// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type TransactionFilters,
  TransactionFiltersBar,
} from "./transaction-filters";

function mount(filters: TransactionFilters, tags: string[], count?: number) {
  const onFiltersChange = vi.fn();
  render(
    <TransactionFiltersBar
      filters={filters}
      onFiltersChange={onFiltersChange}
      accounts={[]}
      categories={[]}
      tags={tags}
      toReviewCount={count}
    />,
  );
  return onFiltersChange;
}

afterEach(cleanup);

const openMore = () =>
  fireEvent.click(screen.getByRole("button", { name: /More filters/ }));

describe("more filters", () => {
  it("says how many wait for review, and turns it on and off", () => {
    const change = mount({ direction: "debit" }, [], 7);
    openMore();
    expect(screen.getByText("7")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: /To review/ }));
    expect(change).toHaveBeenLastCalledWith({
      direction: "debit",
      to_review: true,
    });

    cleanup();
    const off = mount({ to_review: true }, [], 7);
    openMore();
    fireEvent.click(screen.getByRole("checkbox", { name: /To review/ }));
    expect(off).toHaveBeenLastCalledWith({ to_review: undefined });
  });

  it("shows on the button how many are on, so none hides rows unseen", () => {
    mount({ is_business: true, transfers: "hide", tag: ["Lisbon"] }, []);
    expect(
      screen.getByRole("button", { name: /More filters/ }).textContent,
    ).toBe("More filters3");
  });

  it("offers tags only once the user has some", () => {
    mount({}, []);
    openMore();
    expect(screen.queryByText("Tags")).toBeNull();
  });

  it("adds a picked tag to those chosen, and clears them", () => {
    const change = mount({ tag: ["Lisbon"] }, ["Lisbon", "Work"]);
    openMore();
    fireEvent.click(screen.getByRole("checkbox", { name: "Work" }));
    expect(change).toHaveBeenLastCalledWith({ tag: ["Lisbon", "Work"] });
    fireEvent.click(screen.getByRole("checkbox", { name: "Lisbon" }));
    expect(change).toHaveBeenLastCalledWith({ tag: undefined });
  });
});
