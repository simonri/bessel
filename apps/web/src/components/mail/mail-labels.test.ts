import { describe, expect, it } from "vitest";
import { gmail } from "./examples";
import { labelsOf } from "./mail-labels";

const labels = (...names: string[]) =>
  labelsOf({
    ...gmail,
    folders: [
      { id: "inbox", name: "Inbox", role: "inbox", unread: 0 },
      ...names.map((name) => ({ id: name, name, role: null, unread: 0 })),
    ],
  }).map((l) => [l.depth, l.name]);

describe("labels", () => {
  it("come by name, each under the one it lies in", () => {
    expect(
      labels(
        "Work",
        "Travel/Japan/Trains",
        "Travel-old",
        "receipts",
        "Travel",
        "Travel/Japan",
      ),
    ).toEqual([
      [0, "receipts"],
      [0, "Travel"],
      [1, "Japan"],
      [2, "Trains"],
      [0, "Travel-old"],
      [0, "Work"],
    ]);
  });

  it("keep their whole name when there is nothing to lie under", () => {
    expect(labels("Travel/Japan")).toEqual([[0, "Travel/Japan"]]);
  });
});
