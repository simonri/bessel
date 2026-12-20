// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NewFolderDialog } from "./new-folder-dialog";

afterEach(cleanup);

function renderDialog(parent: string | null) {
  const onCreate = vi.fn();
  const onClose = vi.fn();
  render(
    <NewFolderDialog parent={parent} onClose={onClose} onCreate={onCreate} />,
  );
  return { onCreate, onClose };
}

describe("NewFolderDialog", () => {
  it.each([
    ["", "Ideas"],
    ["Work/2026", "Work/2026/Ideas"],
  ])("creates in %j as %s", (parent, rel) => {
    const { onCreate, onClose } = renderDialog(parent);

    fireEvent.change(screen.getByLabelText("Folder name"), {
      target: { value: "  Ideas " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create folder" }));

    expect(onCreate).toHaveBeenCalledExactlyOnceWith(rel);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("creates nothing without a name, or on cancel", () => {
    const { onCreate, onClose } = renderDialog("");

    const field = screen.getByLabelText("Folder name");
    fireEvent.change(field, { target: { value: "   " } });
    fireEvent.submit(field);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onClose).toHaveBeenCalledOnce();
    expect(onCreate).not.toHaveBeenCalled();
  });
});
