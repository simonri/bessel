// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Fact = {
  id: string;
  area: string;
  attribute: string;
  statement: string;
  status: "hypothesis" | "confirmed" | "rejected";
};

const api = vi.hoisted(() => ({
  facts: [] as Fact[],
  fail: false,
  corrected: [] as { id: string; statement: string }[],
  forgotten: [] as string[],
}));

vi.mock("@bessel/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bessel/client")>()),
  listMemoryFactsQueryKey: () => ["facts"],
  listMemoryFactsOptions: () => ({
    queryKey: ["facts"],
    queryFn: async () => {
      if (api.fail) throw new Error("down");
      return { facts: api.facts };
    },
  }),
  correctMemoryFactMutation: () => ({
    mutationFn: async ({
      path,
      body,
    }: {
      path: { fact_id: string };
      body: { statement: string };
    }) => {
      api.corrected.push({ id: path.fact_id, statement: body.statement });
      api.facts = api.facts.map((f) =>
        f.id === path.fact_id ? { ...f, statement: body.statement } : f,
      );
    },
  }),
  forgetMemoryFactMutation: () => ({
    mutationFn: async ({ path }: { path: { fact_id: string } }) => {
      api.forgotten.push(path.fact_id);
      api.facts = api.facts.filter((f) => f.id !== path.fact_id);
    },
  }),
}));

const { KnownAboutYou } = await import("./settings-claude-memory");

const search = (value: string) =>
  fireEvent.change(screen.getByLabelText("Search what Claude knows"), {
    target: { value },
  });
const topic = (name: string) => screen.findByRole("button", { name });

function mount() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <KnownAboutYou />
    </QueryClientProvider>,
  );
}

const fact = (
  id: string,
  area: string,
  attribute: string,
  statement: string,
  status: Fact["status"] = "confirmed",
): Fact => ({
  id,
  area,
  attribute,
  statement,
  status,
});

beforeEach(() => {
  api.facts = [
    fact("1", "sömn", "sömnmål", "Släckt 02:00, upp 10:15"),
    fact("2", "kropp/kläder", "skostorlek", "44 (EU)"),
    fact("3", "sömn", "kronotyp", "Kvällsmänniska", "hypothesis"),
  ];
  api.fail = false;
  api.corrected = [];
  api.forgotten = [];
});
afterEach(cleanup);

describe("KnownAboutYou", () => {
  it("shows only topics until one is opened, one at a time", async () => {
    api.facts.push(fact("4", "kropp", "längd", "180 cm"));
    mount();

    const body = await topic("kropp 2");
    expect(
      screen.getAllByRole("button").map((button) => button.textContent),
    ).toEqual(["kropp 2", "sömn 2"]);
    expect(screen.queryByRole("listitem")).toBeNull();
    expect(screen.getByText("4 facts")).toBeTruthy();

    fireEvent.click(body);
    expect(
      screen.getAllByRole("region").map((r) => r.getAttribute("aria-label")),
    ).toEqual(["kropp", "kropp/kläder"]);

    fireEvent.click(await topic("sömn 2"));
    expect(screen.queryByText("44 (EU)")).toBeNull();
    fireEvent.click(await topic("sömn 2"));
    expect(screen.queryByRole("listitem")).toBeNull();
  });

  it("shows a long list a part at a time", async () => {
    api.facts = Array.from({ length: 45 }, (_, i) =>
      fact(`${i}`, "mat", `rätt ${i}`, `Gillar rätt ${i}`),
    );
    mount();
    await topic("mat 45");

    search("gillar");
    expect(screen.getByText("45 of 45 facts")).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(20);
    fireEvent.click(screen.getByRole("button", { name: "Show 20 more" }));
    fireEvent.click(screen.getByRole("button", { name: "Show 5 more" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(45);
    expect(screen.queryByRole("button", { name: /^Show/ })).toBeNull();

    search("rätt");
    expect(screen.getAllByRole("listitem")).toHaveLength(20);
  });

  it("marks guesses", async () => {
    mount();

    fireEvent.click(await topic("sömn 2"));
    const sleep = within(screen.getByRole("region", { name: "sömn" }));
    expect(sleep.getByText("Släckt 02:00, upp 10:15")).toBeTruthy();
    expect(sleep.getByText("Guess")).toBeTruthy();
    expect(screen.getAllByText("Guess")).toHaveLength(1);
  });

  it("finds facts by every word typed, across area, attribute and statement", async () => {
    mount();
    await topic("sömn 2");

    search("SÖMN kväll");

    expect(screen.queryByText("44 (EU)")).toBeNull();
    expect(screen.queryByText("Släckt 02:00, upp 10:15")).toBeNull();
    expect(screen.getByText("Kvällsmänniska")).toBeTruthy();

    search("nothing like this");
    expect(screen.getByText("Nothing matches.")).toBeTruthy();
  });

  it("saves a correction", async () => {
    mount();
    fireEvent.click(await topic("kropp 1"));

    fireEvent.click(screen.getByRole("button", { name: "Correct skostorlek" }));
    fireEvent.change(
      screen.getByRole("textbox", { name: "Correct skostorlek" }),
      {
        target: { value: " 45 " },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText("45");
    expect(api.corrected).toEqual([{ id: "2", statement: "45" }]);
  });

  it("doesn't save an unchanged correction", async () => {
    mount();
    fireEvent.click(await topic("kropp 1"));

    fireEvent.click(screen.getByRole("button", { name: "Correct skostorlek" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText("44 (EU)");
    expect(api.corrected).toEqual([]);
  });

  it("forgets a fact only after a second click", async () => {
    mount();
    fireEvent.click(await topic("kropp 1"));

    fireEvent.click(screen.getByRole("button", { name: "Forget skostorlek" }));
    expect(api.forgotten).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Forget this" }));

    await waitFor(() => expect(screen.queryByText("44 (EU)")).toBeNull());
    expect(api.forgotten).toEqual(["2"]);
  });

  it("says when nothing is known yet, or when it can't load", async () => {
    api.facts = [];
    const { unmount } = mount();
    expect(await screen.findByText(/Nothing yet/)).toBeTruthy();
    unmount();

    api.fail = true;
    mount();
    expect(
      await screen.findByText("Couldn't load what Claude knows."),
    ).toBeTruthy();
  });
});
