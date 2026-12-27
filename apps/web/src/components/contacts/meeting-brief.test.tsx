// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { localIsoDay, wakingDay } from "@/lib/local-day";

const api = vi.hoisted(() => ({
  followUps: [] as unknown[],
  brief: { event: {}, people: [] as unknown[] },
  log: vi.fn(),
  dismiss: vi.fn(),
}));

vi.mock("@bessel/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bessel/client")>()),
  listContactFollowUpsOptions: () => ({
    queryKey: ["follow-ups"],
    queryFn: async () => api.followUps,
  }),
  getMeetingBriefOptions: () => ({
    queryKey: ["brief"],
    queryFn: async () => api.brief,
  }),
  logContactInteractionMutation: () => ({ mutationFn: api.log }),
  dismissContactAtEventMutation: () => ({ mutationFn: api.dismiss }),
}));

const { MeetingBrief } = await import("./meeting-brief");

const today = localIsoDay(wakingDay(new Date()));
const utcDay = (iso: string) => new Date(`${iso}T00:00:00Z`);
const ref = (id: string, display_name: string) => ({
  id,
  display_name,
  photo_url: null,
});
const event = { id: "ev1", title: "Planning", on: utcDay(today) };

function mount(node: React.ReactNode, queryClient = new QueryClient()) {
  return render(
    <QueryClientProvider client={queryClient}>{node}</QueryClientProvider>,
  );
}

beforeEach(() => {
  api.log.mockReset();
  api.dismiss.mockReset();
  api.followUps = [];
  api.brief = { event, people: [] };
});
afterEach(cleanup);

describe("MeetingBrief", () => {
  it("names who's coming with when they were last seen, the latest note and dates ahead", async () => {
    api.brief = {
      event,
      people: [
        {
          contact: ref("c1", "Anna Berg"),
          sure: true,
          last_seen: { on: utcDay(today), kind: "call", summary: "Boat" },
          recent: [
            {
              id: "e1",
              occurred_on: utcDay(today),
              kind: "call",
              source: "manual",
              note: null,
              event_title: null,
            },
            {
              id: "e2",
              occurred_on: utcDay(today),
              kind: "met",
              source: "manual",
              note: "Moving to Berlin",
              event_title: null,
            },
          ],
          upcoming: {
            contact: ref("c1", "Anna Berg"),
            label: "Birthday",
            on: utcDay(today),
            years: 37,
          },
        },
        {
          contact: ref("c2", "Ada Ny"),
          sure: false,
          last_seen: null,
          recent: [],
          upcoming: null,
        },
      ],
    };
    mount(<MeetingBrief eventId="ev1" />);

    expect(await screen.findByText(/called today - Boat/)).toBeTruthy();
    expect(screen.getByText("“Moving to Berlin”")).toBeTruthy();
    expect(screen.getByText(/Birthday, turns 37 - Today/)).toBeTruthy();
    expect(screen.getByText("(maybe)")).toBeTruthy();
    expect(screen.getByText(/not seen in the past year/)).toBeTruthy();
  });

  it("shows nothing when none of the user's contacts are coming", async () => {
    const queryClient = new QueryClient();
    const { container } = mount(<MeetingBrief eventId="ev1" />, queryClient);

    await waitFor(() =>
      expect(queryClient.getQueryState(["brief"])?.status).toBe("success"),
    );
    expect(container.innerHTML).toBe("");
  });
});
