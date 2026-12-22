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

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const EVENT = {
  id: "e1",
  kind: "event",
  about: null,
  category: "other",
  precision: "day",
  approximate: false,
  happened_on: day("2026-05-03"),
  ended_on: null,
  title: "Dinner by the sea",
  detail: null,
  importance: 3,
  sensitivity: "private",
  people: ["Anna"],
};
const PERSON = {
  id: "p1",
  name: "Anna",
  aliases: ["Annie"],
  relation: "Cousin",
  birthday: "1992-05-03",
  lives_in: "Oslo",
  socials: [{ platform: "Instagram", handle: "anna.b", url: null, note: null }],
};
const BORN = {
  ...EVENT,
  id: "e2",
  title: "Born in Umeå",
  about: "Anna",
  category: "birth",
  precision: "year",
  happened_on: day("1992-01-01"),
  people: [],
};

const api = vi.hoisted(() => ({
  listed: [] as { query?: string; diary?: boolean }[],
  saved: [] as Record<string, unknown>[],
  forgotten: [] as string[],
  updated: [] as unknown[],
}));

vi.mock("@/components/settings-claude-memory", () => ({
  KnownAboutYou: () => null,
}));
vi.mock("@bessel/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bessel/client")>()),
  listMemoryEventsQueryKey: () => ["events"],
  listMemoryEventsOptions: ({ query }: { query: { query?: string } }) => ({
    queryKey: ["events", query],
    queryFn: async () => {
      api.listed.push(query);
      return { events: [EVENT], total: 1 };
    },
  }),
  saveMemoryEventMutation: () => ({
    mutationFn: async ({ body }: { body: Record<string, unknown> }) => {
      api.saved.push(body);
    },
  }),
  forgetMemoryEventMutation: () => ({
    mutationFn: async ({ path }: { path: { event_id: string } }) => {
      api.forgotten.push(path.event_id);
    },
  }),
  listMemoryPeopleQueryKey: () => ["people"],
  listMemoryPeopleOptions: () => ({
    queryKey: ["people"],
    queryFn: async () => ({ people: [PERSON] }),
  }),
  getMemoryPersonQueryKey: () => ["person"],
  getMemoryPersonOptions: () => ({
    queryKey: ["person"],
    queryFn: async () => ({
      known: true,
      person: PERSON,
      others: [],
      facts: [
        { id: "f1", attribute: "job", statement: "A doctor", mentioned: false },
        {
          id: "f2",
          attribute: "diving",
          statement: "Dives with Anna",
          mentioned: true,
        },
      ],
      life: [BORN],
      timeline: [EVENT],
      contact: null,
      other_contacts: [],
      moments: [],
    }),
  }),
  updateMemoryPersonMutation: () => ({
    mutationFn: async (args: unknown) => {
      api.updated.push(args);
    },
  }),
}));

class NoResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", NoResizeObserver);

const { LifePage } = await import("./life-page");

function mount() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LifePage />
    </QueryClientProvider>,
  );
}
const openTab = (name: string) =>
  fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 });

beforeEach(() => {
  api.listed = [];
  api.saved = [];
  api.forgotten = [];
  api.updated = [];
});
afterEach(cleanup);

describe("timeline", () => {
  it("shows what happened, with whom and how private it is, and leaves out the diary", async () => {
    mount();
    expect(await screen.findByText("Dinner by the sea")).toBeTruthy();
    expect(screen.getByRole("region", { name: "May 2026" })).toBeTruthy();
    expect(screen.getByText("Anna - Private")).toBeTruthy();
    expect(api.listed[0]?.diary).toBe(false);
  });

  it("corrects an event as itself, on the same day", async () => {
    mount();
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit Dinner by the sea" }),
    );
    fireEvent.change(screen.getByLabelText("With, separated by commas"), {
      target: { value: "Anna, Bo ," },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(api.saved).toHaveLength(1));
    expect(api.saved[0]).toMatchObject({
      event_id: "e1",
      happened_on: day("2026-05-03"),
      people: ["Anna", "Bo"],
      sensitivity: "private",
    });
  });

  it("asks before forgetting", async () => {
    mount();
    fireEvent.click(
      await screen.findByRole("button", { name: "Forget Dinner by the sea" }),
    );
    expect(api.forgotten).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Forget it" }));
    await waitFor(() => expect(api.forgotten).toEqual(["e1"]));
  });
});

describe("people", () => {
  it("finds someone by what else they are called and tells what is known", async () => {
    mount();
    openTab("People");
    const search = await screen.findByLabelText("Search people");
    fireEvent.change(search, { target: { value: "bo" } });
    expect(await screen.findByText("Nobody by that name")).toBeTruthy();
    fireEvent.change(search, { target: { value: "annie" } });
    fireEvent.click(await screen.findByRole("button", { name: /Anna/ }));

    const known = await screen.findByRole("region", {
      name: "What Claude knows",
    });
    expect(known.textContent).toContain("A doctor");
    expect(known.textContent).not.toContain("Dives with Anna");
    expect(
      screen.getByRole("region", { name: "Also mentioned in" }).textContent,
    ).toContain("Dives with Anna");
  });

  it("changes who they are", async () => {
    mount();
    openTab("People");
    fireEvent.click(await screen.findByRole("button", { name: /Anna/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit Anna" }));
    fireEvent.change(screen.getByLabelText("Who they are to you"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(api.updated).toEqual([
        {
          path: { person_id: "p1" },
          body: {
            name: "Anna",
            aliases: ["Annie"],
            relation: null,
            birthday: "1992-05-03",
            lives_in: "Oslo",
            socials: [
              {
                platform: "Instagram",
                handle: "anna.b",
                url: null,
                note: null,
              },
            ],
          },
        },
      ]),
    );
  });

  it("keeps their own life apart from what you did together", async () => {
    mount();
    openTab("People");
    fireEvent.click(await screen.findByRole("button", { name: /Anna/ }));

    const life = await screen.findByRole("region", { name: "Their life" });
    const shared = screen.getByRole("region", { name: "You and them" });
    expect(life.textContent).toContain("1992Born in Umeå");
    expect(life.textContent).not.toContain("Dinner by the sea");
    expect(shared.textContent).toContain("Dinner by the sea");
    expect(
      screen.getByRole("link", { name: "@anna.b" }).getAttribute("href"),
    ).toBe("https://www.instagram.com/anna.b");
  });

  it("adds to their life, not yours", async () => {
    mount();
    openTab("People");
    fireEvent.click(await screen.findByRole("button", { name: /Anna/ }));
    const life = await screen.findByRole("region", { name: "Their life" });
    fireEvent.click(within(life).getByRole("button", { name: "Add" }));
    fireEvent.change(screen.getByLabelText("What happened"), {
      target: { value: "Moved to Oslo" },
    });
    expect(screen.queryByLabelText("With, separated by commas")).toBeNull();
    fireEvent.click(screen.getByLabelText("Around then, not exactly"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(api.saved).toHaveLength(1));
    expect(api.saved[0]).toMatchObject({
      about: "Anna",
      title: "Moved to Oslo",
      approximate: true,
      sensitivity: "relationships",
      people: [],
    });
  });
});
