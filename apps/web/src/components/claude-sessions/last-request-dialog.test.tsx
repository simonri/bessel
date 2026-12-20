// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClaudeRequest } from "./claude-sessions-types";
import { LastRequestDialog } from "./last-request-dialog";

const lastRequest = vi.fn(
  async (_key: string): Promise<ClaudeRequest | null> => null,
);
const writeText = vi.fn(async (_text: string) => {});

const request: ClaudeRequest = {
  at: new Date(2026, 11, 20, 14, 5).getTime(),
  model: "claude-opus-5-5",
  system: "Be useful.",
  tools: [{ title: "Bash", text: "Runs a command.\nCarefully." }],
  messages: [{ title: "system", text: "Contents of CLAUDE.md" }],
  otherMessages: 12,
};

const mount = (open = true) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <LastRequestDialog sessionKey="k1" open={open} onClose={() => {}} />
    </QueryClientProvider>,
  );

beforeEach(() => {
  lastRequest.mockReset();
  writeText.mockClear();
  Object.defineProperty(window, "electron", {
    value: { claudeSessions: { lastRequest } },
    configurable: true,
  });
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
});
afterEach(cleanup);

describe("LastRequestDialog", () => {
  it("shows the system prompt, and tools and messages once opened", async () => {
    lastRequest.mockResolvedValue(request);
    mount();

    expect(await screen.findByText("Be useful.")).toBeTruthy();
    expect(lastRequest).toHaveBeenCalledWith("k1");
    expect(
      screen.getByText("The latest request, 20 Dec 14:05, to claude-opus-5-5"),
    ).toBeTruthy();
    expect(screen.getByText(/12 more messages from the chat/)).toBeTruthy();

    const tools = within(screen.getByRole("region", { name: "Tools" }));
    expect(tools.queryByText(/Carefully/)).toBeNull();
    fireEvent.click(tools.getByRole("button", { name: /^Bash/ }));
    expect(tools.getByText(/Carefully/)).toBeTruthy();
  });

  it("copies all of it, opened or not", async () => {
    lastRequest.mockResolvedValue(request);
    mount();
    await screen.findByText("Be useful.");

    fireEvent.click(
      screen.getByRole("button", { name: "Copy the whole prompt" }),
    );
    expect(writeText).toHaveBeenCalledWith(
      "=== System prompt ===\nBe useful.\n\n=== Tool: Bash ===\nRuns a command.\nCarefully.\n\n=== System ===\nContents of CLAUDE.md",
    );
  });

  it("says when nothing was sent yet, or it can't be read", async () => {
    lastRequest.mockResolvedValue(null);
    const { unmount } = mount();
    expect(await screen.findByText(/Nothing has been sent yet/)).toBeTruthy();
    unmount();

    lastRequest.mockRejectedValue(new Error("gone"));
    mount();
    expect(await screen.findByText("Couldn't read the prompt.")).toBeTruthy();
  });

  it("reads nothing until it's opened", () => {
    mount(false);
    expect(lastRequest).not.toHaveBeenCalled();
  });
});
