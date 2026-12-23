// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsProvider } from "@/hooks/use-settings";
import type { LazyPage } from "@/lib/lazy-page";
import { AppSidebar, loadSidebarWidth } from "./app-sidebar";
import { PageTabs } from "./page-tabs";
import { PAGE_REGISTRY, type PageKey } from "./pages";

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
    isVisible: (page: string) => page !== "canvas",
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
    renderSidebar();
    const pages = screen.getByRole("navigation", { name: "Pages" });

    expect(pages.textContent).toContain("Today");
    expect(pages.textContent).not.toContain("Canvas");
  });

  it("marks the group while one of its pages is open", () => {
    renderSidebar("transactions");
    expect(
      screen
        .getByRole("button", { name: "Money" })
        .getAttribute("aria-current"),
    ).toBe("page");
    expect(screen.queryByRole("button", { name: "Transactions" })).toBeNull();
  });

  it("goes back to the page last open in a group", () => {
    const first = renderSidebar();
    fireEvent.click(screen.getByRole("button", { name: "Money" }));
    expect(first).toHaveBeenCalledWith("accounts");

    cleanup();
    render(
      <SettingsProvider>
        <PageTabs page="transactions" onSelectPage={() => {}} />
      </SettingsProvider>,
    );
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

describe("PageTabs", () => {
  const mount = (page: PageKey) => {
    const onSelectPage = vi.fn();
    render(
      <SettingsProvider>
        <PageTabs page={page} onSelectPage={onSelectPage} />
      </SettingsProvider>,
    );
    return onSelectPage;
  };

  it("has a tab for each page of the group and moves between them", () => {
    const select = mount("sleep");
    const tabs = screen.getByRole("navigation", { name: "Day" });
    expect(
      [...tabs.querySelectorAll("button")].map((b) => b.textContent),
    ).toEqual(["Overview", "Screen time", "Sleep", "Location history"]);
    expect(
      screen
        .getByRole("button", { name: "Sleep" })
        .getAttribute("aria-current"),
    ).toBe("page");
    fireEvent.click(screen.getByRole("button", { name: "Overview" }));
    expect(select).toHaveBeenCalledWith("timeline");
  });

  it("is nothing for a page on its own", () => {
    mount("today");
    expect(screen.queryByRole("navigation")).toBeNull();
  });
});

describe("Fetching a page ahead", () => {
  it("starts when the pointer or the keyboard reaches its link, not before", async () => {
    const tasks = vi.spyOn(
      PAGE_REGISTRY.tasks.component as LazyPage,
      "preload",
    );
    tasks.mockRejectedValue(new Error("offline"));
    render(
      <SettingsProvider>
        <AppSidebar
          activePage="today"
          onSelectPage={() => {}}
          onNewSession={() => {}}
        />
      </SettingsProvider>,
    );
    expect(tasks).not.toHaveBeenCalled();

    fireEvent.pointerEnter(screen.getByRole("button", { name: "Tasks" }));
    expect(tasks).toHaveBeenCalledTimes(1);
    fireEvent.focus(screen.getByRole("button", { name: "Tasks" }));
    expect(tasks).toHaveBeenCalledTimes(2);
    tasks.mockRestore();
  });
});
