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

const api = vi.hoisted(() => ({
  moods: [] as object[],
  mark: vi.fn(),
  why: vi.fn(),
  undo: vi.fn(),
}));
vi.mock("@bessel/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bessel/client")>()),
  listMoodsOptions: () => ({
    queryKey: ["moods"],
    queryFn: async () => ({ moods: api.moods }),
  }),
  listMoodsQueryKey: () => ["moods"],
  markMoodMutation: () => ({ mutationFn: api.mark }),
  sayWhyMutation: () => ({ mutationFn: api.why }),
  takeBackMoodMutation: () => ({ mutationFn: api.undo }),
}));

const { MoodBlock } = await import("./mood-block");

const NOW = new Date("2026-05-04T18:00:00Z");
const SIX_HOURS = 6 * 3600_000;
const tired = (age: number, why: string | null = null) => ({
  id: "m1",
  mood: "tired",
  why,
  at: new Date(NOW.getTime() - age),
});

const mount = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MoodBlock now={NOW} />
    </QueryClientProvider>,
  );

beforeEach(() => {
  api.moods = [];
  for (const fn of [api.mark, api.why, api.undo])
    fn.mockReset().mockResolvedValue(undefined);
});
afterEach(cleanup);

describe("MoodBlock", () => {
  it("marks a feeling with one click and then asks why", async () => {
    api.mark.mockImplementation(async () => {
      api.moods = [tired(0)];
    });
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Tired" }));

    fireEvent.click(await screen.findByRole("button", { name: "Slept badly" }));
    expect(api.mark.mock.calls[0][0].body).toEqual({ mood: "tired" });
    await waitFor(() => expect(api.why).toHaveBeenCalledTimes(1));
    expect(api.why.mock.calls[0][0]).toEqual({
      path: { mood_id: "m1" },
      body: { why: "Slept badly" },
    });
  });

  it("lasts six hours, and then the day is as usual again", async () => {
    api.moods = [tired(SIX_HOURS - 1, "Long day")];
    mount();
    expect(await screen.findByText("- Long day")).toBeTruthy();
    cleanup();

    api.moods = [tired(SIX_HOURS, "Long day")];
    mount();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText("- Long day")).toBeNull();
    expect(screen.getByText("Not quite as usual?")).toBeTruthy();
  });

  it("can be taken back", async () => {
    api.moods = [tired(0, "Long day")];
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(api.undo).toHaveBeenCalledTimes(1));
    expect(api.undo.mock.calls[0][0].path).toEqual({ mood_id: "m1" });
  });
});
