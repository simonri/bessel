// @vitest-environment jsdom
import type { TaskSchema } from "@bessel/client";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TaskRow } from "./task-row";

afterEach(cleanup);

function task(extra: Partial<TaskSchema> = {}): TaskSchema {
  return {
    id: "t1",
    title: "Water plants",
    status: "todo",
    ...extra,
  } as TaskSchema;
}

describe("TaskRow", () => {
  it("opens the task once from its title, a button Enter reaches", () => {
    const onSelect = vi.fn();
    render(<TaskRow task={task()} onSelect={onSelect} onComplete={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Water plants" }));
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it("leaves a click on the check to the check", () => {
    const onSelect = vi.fn();
    render(<TaskRow task={task()} onSelect={onSelect} onComplete={vi.fn()} />);
    const check = screen.getByRole("button", { name: "Complete Water plants" });
    fireEvent.click(check);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("leaves a click on Reopen to Reopen", () => {
    const onSelect = vi.fn();
    render(
      <TaskRow
        task={task({ status: "done" })}
        onSelect={onSelect}
        onComplete={vi.fn()}
        onReopen={vi.fn()}
      />,
    );
    const reopen = screen.getByRole("button", { name: "Reopen" });
    fireEvent.click(reopen);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("says when Claude has it", () => {
    const row = (extra: Partial<TaskSchema>) => (
      <TaskRow task={task(extra)} onSelect={vi.fn()} onComplete={vi.fn()} />
    );
    const { rerender } = render(
      row({ assignee: "claude", status: "in_progress" }),
    );
    expect(screen.getByText("Claude is on it")).toBeTruthy();
    rerender(row({ assignee: "me", status: "in_progress", priority: 3 }));
    expect(screen.queryByText(/Claude/)).toBeNull();
  });
});
