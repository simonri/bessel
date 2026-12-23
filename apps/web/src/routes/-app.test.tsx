// @vitest-environment jsdom
import { getMeQueryKey } from "@bessel/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { persistQueryClientSave } from "@tanstack/react-query-persist-client";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { client } from "@/lib/client";
import { keptQueriesOptions } from "@/lib/kept-queries";
import {
  activateUserStorage,
  resetUserStorageForTests,
} from "@/lib/user-storage";
import { logOut } from "@/providers/auth";
import { makeQueryClient } from "@/providers/react-query";
import { Route } from "./_app";

const disk = vi.hoisted(() => new Map<string, unknown>());
vi.mock("idb-keyval", () => ({
  get: async (key: string) => structuredClone(disk.get(key)),
  set: async (key: string, value: unknown) => {
    disk.set(key, structuredClone(value));
  },
  del: async (key: string) => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    disk.delete(key);
  },
}));
vi.mock("@auth0/auth0-react", async (original) => ({
  ...(await original<object>()),
  useAuth0: () => ({
    isLoading: false,
    isAuthenticated: true,
    user: { sub: "auth0|anna" },
  }),
}));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<object>()),
  useNavigate: () => () => {},
}));
vi.mock("@/components/app-shell", () => ({ AppShell: () => <p>The app</p> }));
vi.mock("@/components/calendar/event-reminders", () => ({
  EventReminders: () => null,
}));
vi.mock("@/components/canvas/window-manager", () => ({
  WindowManager: ({ children }: { children: ReactNode }) => children,
}));

const App = Route.options.component as ComponentType & {
  preload?: () => Promise<unknown>;
};
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

const data = new Map<string, string>();
Object.defineProperty(window, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
    clear: () => data.clear(),
    key: (index: number) => [...data.keys()][index] ?? null,
    get length() {
      return data.size;
    },
  },
});

beforeAll(() => App.preload?.());

let server: ReturnType<typeof vi.fn>;

beforeEach(() => {
  disk.clear();
  data.clear();
  resetUserStorageForTests();
  server = vi.fn(() => new Promise(() => {}));
  client.setConfig({
    baseUrl: "http://api.test",
    fetch: server as unknown as typeof fetch,
  });
});
afterEach(cleanup);

function open() {
  render(
    <QueryClientProvider client={makeQueryClient()}>
      <App />
    </QueryClientProvider>,
  );
}

async function leaveBehind() {
  activateUserStorage("auth0|anna");
  const queryClient = makeQueryClient();
  queryClient.setQueryData(getMeQueryKey({ client }), { timezone } as never, {
    updatedAt: Date.now() - 3_600_000,
  });
  const options = keptQueriesOptions();
  await persistQueryClientSave({ queryClient, ...options });
  await waitFor(() => expect(disk.size).toBe(1), { timeout: 3_000 });
}

it("opens before the server has answered, and asks it for the latest", async () => {
  await leaveBehind();
  open();
  expect(await screen.findByText("The app")).toBeTruthy();
  expect(server).toHaveBeenCalled();
});

it("waits for the server on the first visit", async () => {
  open();
  await waitFor(() => expect(server).toHaveBeenCalled());
  expect(screen.queryByText("The app")).toBeNull();
});

it("has removed what was kept by the time it leaves for the logout page", async () => {
  await leaveBehind();
  const left = vi.fn(async () => {
    expect(disk.size).toBe(0);
  });
  logOut(left);
  await waitFor(() => expect(left).toHaveBeenCalled());
  await left.mock.results[0].value;
});
