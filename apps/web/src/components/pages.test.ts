import { describe, expect, it } from "vitest";
import {
  moveEntry,
  navEntries,
  orderPrimaryPages,
  type PageKey,
  PRIMARY_PAGES,
} from "./pages";

describe("orderPrimaryPages", () => {
  it("keeps the default order when nothing is saved", () => {
    expect(orderPrimaryPages([])).toEqual(PRIMARY_PAGES);
  });

  it("applies a saved order", () => {
    const reversed = [...PRIMARY_PAGES].reverse();
    expect(orderPrimaryPages(reversed)).toEqual(reversed);
  });

  it("drops pages that are no longer in the sidebar", () => {
    const order = ["removed", ...PRIMARY_PAGES];
    expect(orderPrimaryPages(order)).toEqual(PRIMARY_PAGES);
  });

  it("puts pages missing from the saved order at their default slot", () => {
    const [first, second, ...rest] = PRIMARY_PAGES;
    expect(orderPrimaryPages([...rest].reverse())).toEqual([
      first,
      second,
      ...[...rest].reverse(),
    ]);
  });
});

describe("navEntries", () => {
  const rows = (pages: PageKey[]) =>
    navEntries(pages).map(({ id, group, pages }) => [id, group?.title, pages]);

  it("gathers a group where its first page is, in the group's own order", () => {
    expect(
      rows(["today", "recurring", "tasks", "transactions", "accounts"]),
    ).toEqual([
      ["today", undefined, ["today"]],
      ["money", "Money", ["accounts", "transactions", "recurring"]],
      ["tasks", undefined, ["tasks"]],
    ]);
  });

  it("shows a page left alone in its group as itself", () => {
    expect(rows(["today", "climate"])).toEqual([
      ["today", undefined, ["today"]],
      ["places", undefined, ["climate"]],
    ]);
  });

  it("leaves no page out", () => {
    expect(
      navEntries(PRIMARY_PAGES)
        .flatMap((entry) => entry.pages)
        .sort(),
    ).toEqual([...PRIMARY_PAGES].sort());
  });
});

describe("moveEntry", () => {
  const ids = (order: string[]) =>
    navEntries(orderPrimaryPages(order)).map((entry) => entry.id);

  it("moves a page onto another", () => {
    const [first, second, third] = ids([]);
    expect(ids(moveEntry([], first, third)).slice(0, 3)).toEqual([
      second,
      third,
      first,
    ]);
  });

  it("moves a whole group, also past where its pages were saved apart", () => {
    const others = PRIMARY_PAGES.filter((p) => p !== "recurring");
    const scattered = ["recurring", ...others];
    expect(ids(scattered)[0]).toBe("money");

    const moved = moveEntry(scattered, "money", "tasks");

    const at = ids(moved);
    expect(at.indexOf("money")).toBe(at.indexOf("tasks") + 1);
  });

  it("saves every page, so ones hidden from the sidebar keep their place", () => {
    expect([...moveEntry([], "life", "today")].sort()).toEqual(
      [...PRIMARY_PAGES].sort(),
    );
  });
});
