// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ClaudePromptChange,
  ClaudeSessionView,
} from "./claude-sessions-types";

const toast = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const { PromptNotice } = await import("./prompt-notice");

const claudeSessions = {
  switchPrompt: vi.fn(async (_key: string) => {}),
  dismissPromptNotice: vi.fn(async (_key: string) => {}),
};

const mount = (prompt: ClaudePromptChange | null) =>
  render(<PromptNotice session={{ key: "k1", prompt } as ClaudeSessionView} />);

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window, "electron", {
    value: { claudeSessions },
    configurable: true,
  });
});
afterEach(cleanup);

describe("PromptNotice", () => {
  it("says nothing while nothing changed", () => {
    expect(mount(null).container.innerHTML).toBe("");
  });

  it("says when the prompt will apply, and whose it is", () => {
    const { unmount } = mount({ state: "next", custom: true });
    expect(screen.getByRole("status").textContent).toBe(
      "Your new system prompt applies from your next message.",
    );
    unmount();
    mount({ state: "next", custom: false });
    expect(screen.getByRole("status").textContent).toMatch(/^Claude's own/);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("offers to change now when unsent text holds it back", async () => {
    claudeSessions.switchPrompt.mockRejectedValueOnce(new Error("Not free"));
    mount({ state: "unsent", custom: true });
    fireEvent.click(screen.getByRole("button", { name: "Use new prompt now" }));
    expect(claudeSessions.switchPrompt).toHaveBeenCalledWith("k1");
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Not free"));
  });

  it("stays until dismissed once in use", () => {
    mount({ state: "using", custom: true });
    expect(screen.getByRole("status").textContent).toContain(
      "now uses your new system prompt",
    );
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(claudeSessions.dismissPromptNotice).toHaveBeenCalledWith("k1");
  });
});
