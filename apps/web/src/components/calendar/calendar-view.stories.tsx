import { fireEvent, screen } from "storybook/test";
import preview from "#.storybook/preview";
import { CalendarView } from "./calendar-page";
import type { CalendarActions } from "./use-calendar-data";

const days = [5, 6, 7, 8, 9, 10, 11].map((day) => new Date(2026, 9, day));

const meta = preview.meta({
  component: CalendarView,
  parameters: { flush: true },
  args: {
    nav: {
      date: days[0],
      view: "week",
      days,
      setDate: () => {},
      setView: () => {},
    },
    data: {
      accounts: [
        {
          id: "account",
          provider: "google",
          email: "me@example.com",
          lastSyncedAt: null,
          syncError: null,
          canWrite: true,
          canReadPeople: false,
        },
      ],
      calendars: [
        {
          id: "calendar",
          accountId: "account",
          name: "Me",
          color: "#4986e7",
          hidden: false,
          writable: true,
          primary: true,
        },
      ],
      events: [],
      isLoading: false,
    },
    actions: {} as CalendarActions,
    mutations: { isSaving: false, isReplying: false } as never,
    timeZone: "Europe/Stockholm",
    onTimeZoneChange: () => {},
  },
  decorators: [
    (Story) => (
      <div className="h-screen">
        <Story />
      </div>
    ),
  ],
});

/** Presses and double-clicks a spot on the grid, as a share of its width. */
async function addEventAt(canvasElement: HTMLElement, across: number) {
  const grid = canvasElement.querySelector(".select-none.touch-none");
  if (!grid) throw new Error("No time grid");
  const { left, top, width } = grid.getBoundingClientRect();
  const at = { clientX: left + width * across, clientY: top + 20 };
  fireEvent.pointerDown(grid, { ...at, button: 0, pointerId: 1 });
  fireEvent.pointerUp(grid, { ...at, pointerId: 1 });
  fireEvent.doubleClick(grid, at);
  await screen.findByPlaceholderText("New event");
}

export const Week = meta.story();

export const NewEventFirstDay = meta.story({
  play: ({ canvasElement }) => addEventAt(canvasElement, 0.02),
});

export const NewEventMidweek = meta.story({
  play: ({ canvasElement }) => addEventAt(canvasElement, 0.5),
});

export const NewEventLastDay = meta.story({
  play: ({ canvasElement }) => addEventAt(canvasElement, 0.98),
});

export const TimeZones = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByTitle("Change time zone"));
    await screen.findByLabelText("Search time zones");
  },
});
