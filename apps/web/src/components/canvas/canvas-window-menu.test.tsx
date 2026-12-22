// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ status: "waiting" }));

vi.hoisted(() => {
  Object.defineProperty(window, "electron", {
    value: { claudeSessions: { lastRequest: async () => null } },
    configurable: true,
  });
  const data = new Map<string, string>();
  Object.defineProperty(window, "localStorage", {
    value: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
      clear: () => data.clear(),
      key: () => null,
      length: 0,
    },
    configurable: true,
  });
});
vi.mock("@/hooks/use-projects", () => ({
  useProjects: () => ({
    data: [{ id: "p1", name: "atlas", path: "/dev/atlas", ssh_host: null }],
  }),
}));
vi.mock("@/routes/_app/-claude-code", () => ({
  ClaudeCode: () => <p>Terminal</p>,
}));
vi.mock("@/components/claude-sessions/claude-sessions-store", () => ({
  isLive: (status: string) => status !== "ended",
  useClaudeSession: (key?: string) =>
    key
      ? {
          key,
          name: "Fix calendar",
          status: state.status,
          remoteUrl: "https://claude.ai/code/x",
        }
      : null,
  claudeSessionsApi: () => ({ lastRequest: async () => null }),
}));

const { setWindowAgentStatus } = await import("./canvas-agent-status");
const { CanvasWindow } = await import("./canvas-window");
const { useWindowManager, WindowManager } = await import("./window-manager");

let windowId = "";
function Harness() {
  const { windows } = useWindowManager();
  windowId = windows[0]?.id ?? "";
  return windows[0] ? <CanvasWindow entry={windows[0]} /> : null;
}

beforeEach(() => {
  state.status = "waiting";
  window.localStorage.setItem(
    "bessel:workspaces",
    JSON.stringify({
      activeWorkspaceId: "a",
      workspaces: [
        {
          id: "a",
          windows: [
            {
              module: "claudeCode",
              x: 0,
              y: 0,
              w: 12,
              h: 12,
              data: {
                claudeSessionKey: "k1",
                projectName: "atlas",
                projectPath: "/dev/atlas",
              },
            },
          ],
        },
        { id: "b", name: "Imports", windows: [] },
      ],
    }),
  );
});
afterEach(cleanup);

function openMenu() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <WindowManager>
        <Harness />
      </WindowManager>
    </QueryClientProvider>,
  );
  fireEvent.keyDown(screen.getByRole("button", { name: "More" }), {
    key: "Enter",
  });
}
const choose = (name: string) =>
  fireEvent.click(screen.getByRole("menuitem", { name }));

describe("a Claude window's menu", () => {
  it("opens the phone link", async () => {
    openMenu();
    choose("Open on phone");
    expect(
      await screen.findByRole("button", { name: /Copy link/ }),
    ).toBeTruthy();
  });

  it("opens the prompt that was sent", async () => {
    openMenu();
    choose("Show prompt sent");
    expect(await screen.findByText("Prompt sent to Claude")).toBeTruthy();
  });

  it("offers the folders to switch to", async () => {
    openMenu();
    choose("Switch folder");
    expect(await screen.findByText("Select folder")).toBeTruthy();
    expect(screen.getByText("/dev/atlas")).toBeTruthy();
  });

  it("puts the cursor in the name when renaming", async () => {
    openMenu();
    choose("Rename session");
    const input = await screen.findByRole("textbox", { name: "Session name" });
    await vi.waitFor(() => expect(document.activeElement).toBe(input));
  });

  it("leaves out what needs a running session once it has ended", () => {
    state.status = "ended";
    openMenu();
    expect(
      screen.queryByRole("menuitem", { name: "Open on phone" }),
    ).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "End session" })).toBeNull();
    expect(
      screen.getByRole("menuitem", { name: "Rename session" }),
    ).toBeTruthy();
  });
});

describe("a Claude window's title bar", () => {
  it("shows the session and its folder, and says when it needs you", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <WindowManager>
          <Harness />
        </WindowManager>
      </QueryClientProvider>,
    );
    expect(screen.getByText("Fix calendar")).toBeTruthy();
    expect(screen.getByText("atlas")).toBeTruthy();
    expect(screen.queryByText("Needs you")).toBeNull();

    setWindowAgentStatus(windowId, "waiting");
    expect(await screen.findByText("Needs you")).toBeTruthy();
  });
});
