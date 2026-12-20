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
import type { ClaudePromptSetting } from "@/types/electron";

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const { SystemPromptSection } = await import("./settings-claude-prompt");

let saved: ClaudePromptSetting;
const claudePrompt = {
  get: vi.fn(async () => saved),
  set: vi.fn(async (next: ClaudePromptSetting) => {
    saved = next;
    return next;
  }),
  original: vi.fn(async (): Promise<string | null> => "Claude's own"),
};

function mount() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <SystemPromptSection />
    </QueryClientProvider>,
  );
}

const editor = () =>
  screen.queryByRole("textbox", {
    name: "Your system prompt",
  }) as HTMLTextAreaElement | null;
const button = (name: string) =>
  screen.getByRole("button", { name }) as HTMLButtonElement;

beforeEach(() => {
  saved = { enabled: false, text: "" };
  vi.clearAllMocks();
  Object.defineProperty(window, "electron", {
    value: { claudePrompt },
    configurable: true,
  });
});
afterEach(cleanup);

describe("SystemPromptSection", () => {
  it("is off by default, and starts from Claude's prompt without using it yet", async () => {
    mount();
    const toggle = await screen.findByRole("switch");
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(editor()).toBeNull();

    fireEvent.click(toggle);

    await waitFor(() => expect(editor()?.value).toBe("Claude's own"));
    expect(claudePrompt.set).not.toHaveBeenCalled();
    expect(screen.getByText("Not in use until you save")).toBeTruthy();
  });

  it("saves the edited prompt", async () => {
    saved = { enabled: true, text: "Old" };
    mount();
    await waitFor(() => expect(editor()?.value).toBe("Old"));
    expect(button("Save").disabled).toBe(true);

    fireEvent.change(editor() as HTMLElement, { target: { value: " " } });
    expect(button("Save").disabled).toBe(true);
    fireEvent.change(editor() as HTMLElement, { target: { value: "New" } });
    fireEvent.click(button("Save"));

    await waitFor(() =>
      expect(claudePrompt.set).toHaveBeenCalledWith({
        enabled: true,
        text: "New",
      }),
    );
    await waitFor(() => expect(button("Save").disabled).toBe(true));
    expect(editor()?.value).toBe("New");
    expect(toast.success).toHaveBeenCalledWith(
      expect.stringContaining("Open sessions change to it"),
    );
  });

  it("goes back to Claude's prompt and keeps yours for later", async () => {
    saved = { enabled: true, text: "Mine" };
    mount();
    const toggle = await screen.findByRole("switch");

    fireEvent.click(toggle);
    await waitFor(() => expect(editor()).toBeNull());
    expect(saved).toEqual({ enabled: false, text: "Mine" });

    fireEvent.click(toggle);
    await waitFor(() => expect(editor()?.value).toBe("Mine"));
    expect(saved).toEqual({ enabled: true, text: "Mine" });
    expect(claudePrompt.original).not.toHaveBeenCalled();
  });

  it("says when Claude's prompt isn't known", async () => {
    claudePrompt.original.mockResolvedValueOnce(null);
    mount();
    fireEvent.click(await screen.findByRole("switch"));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining("isn't recorded on this computer yet"),
      ),
    );
    expect(editor()?.value).toBe("");
  });

  it("isn't there in a desktop app without it", () => {
    Object.defineProperty(window, "electron", {
      value: {},
      configurable: true,
    });
    expect(mount().container.innerHTML).toBe("");
  });
});
