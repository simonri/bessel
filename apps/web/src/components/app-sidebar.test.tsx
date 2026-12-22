// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsProvider } from "@/hooks/use-settings";
import { AppSidebar, loadSidebarWidth } from "./app-sidebar";
import type { PageKey } from "./pages";

const env = vi.hoisted(() => ({ desktop: false }));
vi.mock("@/lib/environment", () => ({
  get isDesktop() {
    return env.desktop;
  },
}));
vi.mock("@/components/canvas/project-sessions", () => ({
  ProjectSessions: () => <p>Code folders</p>,
}));
vi.mock("@/components/use-page-visibility", () => ({
  usePageVisibility: () => ({
    isVisible: (page: string) => page !== "sleep",
    isSettled: () => true,
  }),
}));

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, String(value));
    },
    removeItem: (key) => {
      data.delete(key);
    },
    clear: () => data.clear(),
    key: (index) => Array.from(data.keys())[index] ?? null,
    get length() {
      return data.size;
    },
  };
}

Object.defineProperty(window, "localStorage", {
  value: memoryStorage(),
  configurable: true,
});

beforeEach(() => {
  window.localStorage.clear();
  env.desktop = false;
});
afterEach(cleanup);

describe("loadSidebarWidth", () => {
  it("uses the default width when nothing is stored", () => {
    expect(loadSidebarWidth()).toBe(208);
  });

  it("restores and clamps a stored width", () => {
    window.localStorage.setItem("bessel:sidebarWidth", "300");
    expect(loadSidebarWidth()).toBe(300);
    window.localStorage.setItem("bessel:sidebarWidth", "10");
    expect(loadSidebarWidth()).toBe(180);
  });

  it("ignores garbage", () => {
    window.localStorage.setItem("bessel:sidebarWidth", "wide");
    expect(loadSidebarWidth()).toBe(208);
  });
});

describe("AppSidebar", () => {
  function renderSidebar(activePage: PageKey = "today") {
    const onSelectPage = vi.fn();
    render(
      <SettingsProvider>
        <AppSidebar
          activePage={activePage}
          onSelectPage={onSelectPage}
          onNewSession={() => {}}
        />
      </SettingsProvider>,
    );
    return onSelectPage;
  }

  it("leaves out pages that shouldn't show", () => {
    renderSidebar("timeline");
    const pages = screen.getByRole("navigation", { name: "Pages" });

    expect(pages.textContent).toContain("Screen time");
    expect(pages.textContent).toContain("Today");
    expect(pages.textContent).not.toContain("Sleep");
  });

  it("unfolds a group only while you're in it", () => {
    renderSidebar();
    const money = screen.getByRole("button", { name: "Money" });
    expect(money.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("button", { name: "Transactions" })).toBeNull();

    cleanup();
    renderSidebar("transactions");
    expect(
      screen
        .getByRole("button", { name: "Transactions" })
        .getAttribute("aria-current"),
    ).toBe("page");
    expect(screen.getByRole("button", { name: "Recurring" })).toBeTruthy();
  });

  it("goes back to the page last open in a group", () => {
    const first = renderSidebar();
    fireEvent.click(screen.getByRole("button", { name: "Money" }));
    expect(first).toHaveBeenCalledWith("accounts");

    cleanup();
    renderSidebar("transactions");
    cleanup();
    const again = renderSidebar();
    fireEvent.click(screen.getByRole("button", { name: "Money" }));
    expect(again).toHaveBeenCalledWith("transactions");
  });

  it("lists code folders", () => {
    renderSidebar();

    expect(screen.getByText("Code folders")).toBeTruthy();
  });
});
