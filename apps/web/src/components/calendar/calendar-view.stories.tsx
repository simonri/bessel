import { fireEvent, screen } from "storybook/test";
import preview from "#.storybook/preview";
import { CalendarView } from "./calendar-page";
import type { CalendarEvent, CalendarEventDetails } from "./calendar-types";
import type { CalendarActions } from "./use-calendar-data";

const days = [5, 6, 7, 8, 9, 10, 11].map((day) => new Date(2026, 9, day));

const details: CalendarEventDetails = {
  location: "Meeting room with a long name on the third floor",
  description: null,
  creatorName: null,
  creatorEmail: null,
  attendees: [],
  myResponse: null,
  conferenceUrl: null,
  htmlLink: null,
  busy: true,
  recurring: false,
  visibility: null,
  editable: true,
  colorId: null,
  rule: null,
  recurrence: null,
};

function timed(
  title: string,
  day: number,
  [from, to]: [number, number],
): CalendarEvent {
  const at = (hours: number) =>
    new Date(2026, 9, day, Math.floor(hours), (hours % 1) * 60);
  return {
    id: `${title}-${day}-${from}`,
    calendarId: "calendar",
    title,
    details,
    allDay: false,
    start: at(from),
    end: at(to),
  };
}

const busyWeek: CalendarEvent[] = [
  timed("Planning", 5, [9, 10]),
  timed("Review of everything that was planned last week", 5, [9.5, 11]),
  timed("Call", 5, [9.75, 10.25]),
  timed("Lunch", 6, [12, 13]),
  timed("Dentist", 7, [8.25, 8.5]),
  timed("Workshop", 8, [9, 16]),
  timed("Train home", 9, [16.5, 19]),
  timed("Dinner", 10, [18, 22]),
  {
    id: "trip",
    calendarId: "calendar",
    title: "A trip with quite a long name",
    details,
    allDay: true,
    startDate: "2026-10-09",
    endDate: "2026-10-12",
  },
  {
    id: "birthday",
    calendarId: "calendar",
    title: "Birthday",
    details,
    allDay: true,
    startDate: "2026-10-10",
    endDate: "2026-10-11",
  },
];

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

export const BusyWeek = meta.story({
  args: { data: { ...meta.input.args.data, events: busyWeek } },
});

export const BusyDay = meta.story({
  args: {
    nav: { ...meta.input.args.nav, view: "day", days: [days[0]] },
    data: { ...meta.input.args.data, events: busyWeek },
  },
});

export const EventOpen = meta.story({
  args: { data: { ...meta.input.args.data, events: busyWeek } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: /Workshop/ }));
    await screen.findByRole("dialog");
  },
});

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
