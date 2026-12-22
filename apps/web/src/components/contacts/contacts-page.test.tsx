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
import { format } from "date-fns";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  contacts: [] as unknown[],
  sources: [] as unknown[],
  people: [] as unknown[],
  sync: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
  remove: vi.fn(),
  authorize: vi.fn(),
  tags: vi.fn(),
  photo: vi.fn(),
  entries: {} as Record<string, unknown[]>,
  log: vi.fn(),
  removeEntry: vi.fn(),
  openSettings: vi.fn(),
}));

vi.mock("@/components/settings-dialog", () => ({
  useOpenSettings: () => api.openSettings,
}));

vi.mock("@bessel/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bessel/client")>()),
  listContacts: async () => ({
    data: {
      items: api.contacts,
      pagination: { total_count: api.contacts.length, max_page: 1 },
    },
  }),
  listMemoryPeopleQueryKey: () => ["people"],
  listMemoryPeopleOptions: () => ({
    queryKey: ["people"],
    queryFn: async () => ({ people: api.people }),
  }),
  getMemoryPersonOptions: ({ path }: { path: { person_id: string } }) => ({
    queryKey: ["person", path.person_id],
    queryFn: async () => ({
      known: true,
      person: {
        ...(api.people as { id: string }[]).find(
          (p) => p.id === path.person_id,
        ),
        birthday: null,
        lives_in: "Oslo",
        socials: [],
      },
      others: [],
      facts: [
        { id: "f1", attribute: "job", statement: "A doctor", mentioned: false },
      ],
      life: [],
      timeline: [],
      contact: { phones: ["070-123 45 67"], emails: [], organization: null },
      other_contacts: [],
      moments: [],
    }),
  }),
  listContactSources: async () => ({ data: api.sources }),
  syncContactsMutation: () => ({ mutationFn: api.sync }),
  updateContactMutation: () => ({ mutationFn: api.update }),
  createContactMutation: () => ({ mutationFn: api.create }),
  deleteContactMutation: () => ({ mutationFn: api.remove }),
  authorizeContactEditingMutation: () => ({ mutationFn: api.authorize }),
  updateContactTagsMutation: () => ({ mutationFn: api.tags }),
  updateContactPhotoMutation: () => ({ mutationFn: api.photo }),
  suggestAddressesOptions: ({ query }: { query: { text: string } }) => ({
    queryKey: ["suggest", query.text],
    queryFn: async () => ({
      suggestions: [
        { place_id: "p1", main_text: "Storgatan 1", secondary_text: "Lund" },
      ],
    }),
  }),
  getAddressOptions: () => ({
    queryKey: ["address", "p1"],
    queryFn: async () => PICKED,
  }),
  listContactInteractionsOptions: ({
    path,
  }: {
    path: { contact_id: string };
  }) => ({
    queryKey: ["interactions", path.contact_id],
    queryFn: async () => api.entries[path.contact_id] ?? [],
  }),
  listContactInteractionsQueryKey: ({
    path,
  }: {
    path: { contact_id: string };
  }) => ["interactions", path.contact_id],
  logContactInteractionMutation: () => ({ mutationFn: api.log }),
  deleteContactInteractionMutation: () => ({ mutationFn: api.removeEntry }),
}));

vi.mock("./contact-photo", () => ({
  photoForUpload: async (file: File) => `resized:${file.name}`,
}));

const PICKED = vi.hoisted(() => ({
  formatted: "Storgatan 1, 222 22 Lund, Sverige",
  street_address: "Storgatan 1",
  postal_code: "222 22",
  city: "Lund",
  region: null,
  country: "Sverige",
  country_code: "SE",
  latitude: 55.7,
  longitude: 13.19,
}));

const { ContactsPage } = await import("./contacts-page");

const contact = (
  id: string,
  name: string,
  extra: Record<string, unknown> = {},
) => ({
  id,
  source_id: "s1",
  display_name: name,
  given_name: null,
  family_name: null,
  nickname: null,
  organization: null,
  job_title: null,
  birthday: null,
  photo_url: null,
  notes: null,
  external_url: `https://contacts.google.com/person/${id}`,
  phones: [],
  emails: [],
  addresses: [],
  urls: [],
  name_prefix: null,
  middle_name: null,
  name_suffix: null,
  dates: [],
  tags: [],
  last_seen: null,
  created_at: new Date(),
  modified_at: null,
  ...extra,
});

function mount() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ContactsPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.entries = {};
  api.people = [];
  for (const fn of [
    api.sync,
    api.update,
    api.create,
    api.remove,
    api.authorize,
    api.tags,
    api.photo,
    api.log,
    api.removeEntry,
  ])
    fn.mockReset();
  api.sync.mockResolvedValue(undefined);
  api.sources = [
    {
      id: "s1",
      email: "me@gmail.com",
      synced_at: new Date(),
      sync_error: null,
      can_edit: true,
    },
  ];
  api.contacts = [
    contact("c1", "Anna Berg", {
      organization: "Acme",
      phones: [
        { label: "Mobile", value: "+46701234567", display: "070-123 45 67" },
      ],
      emails: [
        { label: null, value: "anna@example.com", display: "anna@example.com" },
      ],
      addresses: [
        {
          label: "Home",
          value: "Storgatan 1, Lund",
          display: "Storgatan 1, Lund",
        },
      ],
    }),
    contact("c2", "Bo Ek", {
      phones: [
        { label: null, value: "+46731234567", display: "073-123 45 67" },
      ],
    }),
  ];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function pickLabel(trigger: HTMLElement, option: string) {
  fireEvent.keyDown(trigger, { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: option }));
}

describe("ContactsPage details", () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView ??= () => {};
    Element.prototype.hasPointerCapture ??= () => false;
  });

  it("shows how old someone is in the list when the year they were born is known", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 9, 27, 12));
    api.contacts = [
      contact("c1", "Anna Berg", {
        birthday: { year: 1990, month: 11, day: 1 },
      }),
      contact("c2", "Bo Ek", { birthday: { year: 1990, month: 10, day: 27 } }),
      contact("c3", "Cia Dahl", { birthday: { year: null, month: 1, day: 5 } }),
    ];
    mount();
    await screen.findByText("Anna Berg");

    expect(screen.getByTitle("35 years old").textContent).toBe("35");
    expect(screen.getByTitle("36 years old").textContent).toBe("36");
    expect(screen.queryAllByTitle(/years old/)).toHaveLength(2);
  });

  it("picks a phone's label from Google's, or a custom one", async () => {
    api.update.mockImplementation(async () => api.contacts[0]);
    mount();
    fireEvent.click(await screen.findByText("Anna Berg"));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    const phoneLabel = screen.getByRole("combobox", { name: "Phones 1 label" });
    expect(phoneLabel.textContent).toBe("Mobile");
    await pickLabel(phoneLabel, "Work mobile");
    await pickLabel(
      screen.getByRole("combobox", { name: "Addresses 1 label" }),
      "Custom…",
    );
    fireEvent.change(
      screen.getByRole("textbox", { name: "Addresses 1 label" }),
      {
        target: { value: "Summer house" },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    const { body } = api.update.mock.calls[0][0];
    expect(body.phones).toEqual([
      { label: "Work mobile", value: "070-123 45 67" },
    ]);
    expect(body.addresses).toEqual([
      { label: "Summer house", value: "Storgatan 1, Lund" },
    ]);
  });

  it("saves a suggested address with its parts", async () => {
    api.update.mockImplementation(async () => api.contacts[0]);
    mount();
    fireEvent.click(await screen.findByText("Anna Berg"));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    const address = screen.getByRole("combobox", { name: "Addresses 1" });
    fireEvent.focus(address);
    fireEvent.change(address, { target: { value: "Storgatan 1" } });
    fireEvent.mouseDown(
      await screen.findByRole("option", { name: /Storgatan 1/ }),
    );
    await waitFor(() =>
      expect((address as HTMLInputElement).value).toBe(PICKED.formatted),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    expect(api.update.mock.calls[0][0].body.addresses).toEqual([
      { label: "Home", value: PICKED.formatted, address: PICKED },
    ]);
  });

  it("keeps a custom label as an option of its own", async () => {
    api.contacts = [
      contact("c1", "Anna Berg", {
        phones: [
          { label: "Gym", value: "+46701234567", display: "070-123 45 67" },
        ],
      }),
    ];
    mount();
    fireEvent.click(await screen.findByText("Anna Berg"));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    const phoneLabel = screen.getByRole("combobox", { name: "Phones 1 label" });
    expect(phoneLabel.textContent).toBe("Gym");
    fireEvent.keyDown(phoneLabel, { key: "Enter" });
    const options = (await screen.findAllByRole("option")).map(
      (o) => o.textContent,
    );
    expect(options).toEqual([
      "Mobile",
      "Home",
      "Work",
      "Main",
      "Work mobile",
      "Other",
      "Gym",
      "Custom…",
    ]);
  });

  it("changes the photo through Google when the address book can be edited", async () => {
    api.photo.mockImplementation(async () => ({
      ...(api.contacts[0] as object),
      photo_url: "https://lh3.googleusercontent.com/new",
    }));
    mount();
    fireEvent.click(await screen.findByText("Anna Berg"));

    const input = (await screen.findByLabelText(
      "Change photo",
    )) as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(["x"], "anna.png", { type: "image/png" })] },
    });

    await waitFor(() => expect(api.photo).toHaveBeenCalledTimes(1));
    expect(api.photo.mock.calls[0][0]).toMatchObject({
      path: { contact_id: "c1" },
      body: { photo: "resized:anna.png" },
    });
    await waitFor(() =>
      expect(
        document.querySelector(
          'img[src="https://lh3.googleusercontent.com/new"]',
        ),
      ).not.toBeNull(),
    );
  });

  it("offers no photo change when the address book can only be read", async () => {
    api.sources = [{ ...(api.sources[0] as object), can_edit: false }];
    mount();
    fireEvent.click(await screen.findByText("Anna Berg"));

    expect(screen.queryByLabelText("Change photo")).toBeNull();
  });
});

describe("ContactsPage", () => {
  it("syncs on opening and lists people under their letter", async () => {
    mount();

    await screen.findByText("Anna Berg");
    expect(screen.getByText("073-123 45 67")).toBeTruthy();
    expect(screen.getByText("A")).toBeTruthy();
    expect(screen.getByText("B")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sync now" }).title).toMatch(
      /^Sync now - last synced .+ ago$/,
    );
    expect(api.sync).toHaveBeenCalledTimes(1);
  });

  it("searches and shows the person with links to call, write and find them", async () => {
    mount();
    await screen.findByText("Anna Berg");

    fireEvent.change(screen.getByLabelText("Search people"), {
      target: { value: "0701234" },
    });
    expect(screen.queryByText("Bo Ek")).toBeNull();
    fireEvent.click(screen.getByText("Anna Berg"));

    expect(
      screen.getByRole("link", { name: "Call" }).getAttribute("href"),
    ).toBe("tel:+46701234567");
    expect(
      screen.getByRole("link", { name: "070-123 45 67" }).getAttribute("href"),
    ).toBe("tel:+46701234567");
    expect(
      screen
        .getByRole("link", { name: "anna@example.com" })
        .getAttribute("href"),
    ).toBe("mailto:anna@example.com");
    expect(
      screen
        .getByRole("link", { name: "Storgatan 1, Lund" })
        .getAttribute("href"),
    ).toContain("google.com/maps");
    expect(
      screen
        .getByRole("link", { name: /Open in Google Contacts/ })
        .getAttribute("href"),
    ).toBe("https://contacts.google.com/person/c1");
    expect(screen.getByText("From me@gmail.com")).toBeTruthy();
  });

  it("shows why a sync failed instead of when it last worked", async () => {
    api.sources = [
      {
        id: "s1",
        email: "me@gmail.com",
        synced_at: new Date(),
        sync_error: "Google refused access to contacts. Reconnect the account.",
      },
    ];
    mount();

    await waitFor(() =>
      expect(screen.getByText(/Reconnect the account/)).toBeTruthy(),
    );
  });

  it("explains how to connect an address book when there is none", async () => {
    api.sources = [];
    api.contacts = [];
    mount();

    expect(await screen.findByText("No address book connected")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Connect Google" }));
    expect(api.openSettings).toHaveBeenCalledWith("integrations", "add");
  });

  it("edits a contact, sending only what changed, and shows what Google stored", async () => {
    api.update.mockImplementation(async ({ body }) => ({
      ...(api.contacts[0] as object),
      nickname: body.nickname,
    }));
    mount();
    fireEvent.click(await screen.findByText("Anna Berg"));

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Nickname"), {
      target: { value: "Nana" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    expect(api.update.mock.calls[0][0]).toMatchObject({
      path: { contact_id: "c1" },
      body: { nickname: "Nana" },
    });
    expect(Object.keys(api.update.mock.calls[0][0].body)).toEqual(["nickname"]);
    expect(await screen.findByText('"Nana"')).toBeTruthy();
  });

  it("closes the editor without asking Google when nothing changed", async () => {
    mount();
    fireEvent.click(await screen.findByText("Anna Berg"));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("button", { name: "Edit" })).toBeTruthy();
    expect(api.update).not.toHaveBeenCalled();
  });

  it("asks Google for permission when the account can only be read", async () => {
    api.sources = [
      {
        id: "s1",
        email: "me@gmail.com",
        synced_at: new Date(),
        sync_error: null,
        can_edit: false,
      },
    ];
    api.authorize.mockResolvedValue({
      url: "https://accounts.google.com/o/oauth2/v2/auth?scope=contacts",
    });
    const popup = { location: { href: "" }, close: vi.fn() };
    vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
    mount();
    fireEvent.click(await screen.findByText("Anna Berg"));

    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "New contact" })).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Allow editing from Bessel" }),
    );

    await waitFor(() =>
      expect(popup.location.href).toContain("accounts.google.com"),
    );
    expect(api.authorize.mock.calls[0][0]).toMatchObject({
      path: { source_id: "s1" },
    });
  });

  it("adds a contact to the editable address book and opens it", async () => {
    api.create.mockImplementation(async ({ body }) =>
      contact("c9", body.given_name),
    );
    mount();
    await screen.findByText("Anna Berg");

    fireEvent.click(screen.getByRole("button", { name: "New contact" }));
    fireEvent.change(screen.getByLabelText("First name"), {
      target: { value: "Cia" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add contact" }));

    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    expect(api.create.mock.calls[0][0].body).toEqual({
      given_name: "Cia",
      source_id: "s1",
    });
    expect(await screen.findByRole("heading", { name: "Cia" })).toBeTruthy();
  });

  it("deletes a contact only after confirming", async () => {
    api.remove.mockResolvedValue(undefined);
    mount();
    fireEvent.click(await screen.findByText("Bo Ek"));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(api.remove).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(api.remove).toHaveBeenCalledTimes(1));
    expect(api.remove.mock.calls[0][0]).toMatchObject({
      path: { contact_id: "c2" },
    });
    await waitFor(() => expect(screen.queryByText("Bo Ek")).toBeNull());
  });

  describe("the log", () => {
    const today = format(new Date(), "yyyy-MM-dd");
    const utcDay = (iso: string) => new Date(`${iso}T00:00:00Z`);
    const entry = (extra: Record<string, unknown>) => ({
      id: "e1",
      occurred_on: utcDay(today),
      kind: "met",
      source: "manual",
      note: null,
      event_title: null,
      ...extra,
    });

    it("logs what happened, of the kind picked, and shows it in the timeline", async () => {
      api.log.mockImplementation(async ({ path, body }) => {
        const added = entry({ id: "e9", kind: body.kind, note: body.note });
        api.entries[path.contact_id] = [added];
        return added;
      });
      mount();
      fireEvent.click(await screen.findByText("Anna Berg"));

      fireEvent.click(screen.getByRole("button", { name: "Call" }));
      fireEvent.change(screen.getByLabelText("What happened?"), {
        target: { value: "  Moving to Berlin " },
      });
      fireEvent.click(screen.getByRole("button", { name: "Log" }));

      await waitFor(() => expect(api.log).toHaveBeenCalledTimes(1));
      expect(api.log.mock.calls[0][0]).toMatchObject({
        path: { contact_id: "c1" },
        body: { kind: "call", note: "Moving to Berlin" },
      });
      const timeline = await screen.findByRole("list", { name: "Timeline" });
      expect(within(timeline).getByText("Moving to Berlin")).toBeTruthy();
      expect(
        (screen.getByLabelText("What happened?") as HTMLTextAreaElement).value,
      ).toBe("");
    });

    it("logs a plain meeting when nothing is written", async () => {
      api.log.mockResolvedValue(entry({}));
      mount();
      fireEvent.click(await screen.findByText("Anna Berg"));

      fireEvent.click(screen.getByRole("button", { name: "Log" }));

      await waitFor(() => expect(api.log).toHaveBeenCalledTimes(1));
      expect(api.log.mock.calls[0][0].body).toEqual({
        kind: "met",
        note: null,
      });
    });

    it("deletes logged entries but not calendar events", async () => {
      api.entries.c1 = [
        entry({ id: "e1", note: "Coffee" }),
        entry({
          id: null,
          kind: "event",
          source: "calendar",
          event_title: "Anna Berg 1:1",
          occurred_on: utcDay("2020-01-01"),
        }),
      ];
      api.removeEntry.mockResolvedValue(undefined);
      mount();
      fireEvent.click(await screen.findByText("Anna Berg"));

      const timeline = await screen.findByRole("list", { name: "Timeline" });
      expect(within(timeline).getByText(/from your calendar/)).toBeTruthy();
      const deletes = within(timeline).getAllByRole("button", {
        name: "Delete entry",
      });
      expect(deletes).toHaveLength(1);
      fireEvent.click(deletes[0]);

      await waitFor(() => expect(api.removeEntry).toHaveBeenCalledTimes(1));
      expect(api.removeEntry.mock.calls[0][0]).toMatchObject({
        path: { contact_id: "c1", interaction_id: "e1" },
      });
    });

    it("says how they were last seen", async () => {
      api.contacts[0] = contact("c1", "Anna Berg", {
        last_seen: { on: utcDay(today), kind: "call", summary: "Boat" },
      });
      mount();
      fireEvent.click(await screen.findByText("Anna Berg"));

      expect(screen.getByText("Called today - Boat")).toBeTruthy();
    });

    it("shows other dates from the address book", async () => {
      api.contacts[0] = contact("c1", "Anna Berg", {
        dates: [{ label: "Anniversary", month: 6, day: 1, year: 2015 }],
      });
      mount();
      fireEvent.click(await screen.findByText("Anna Berg"));

      expect(screen.getByRole("heading", { name: "Anniversary" })).toBeTruthy();
      expect(screen.getByText("1 June 2015")).toBeTruthy();
    });

    it("adds and removes tags, and filters the list by one", async () => {
      api.contacts[1] = contact("c2", "Bo Ek", { tags: ["Lund"] });
      api.tags.mockImplementation(async ({ path, body }) => ({
        ...(api.contacts.find(
          (c) => (c as { id: string }).id === path.contact_id,
        ) as object),
        tags: body.tags,
      }));
      mount();
      fireEvent.click(await screen.findByText("Anna Berg"));

      const input = screen.getByLabelText("Add tag");
      fireEvent.change(input, { target: { value: " Climbing " } });
      fireEvent.keyDown(input, { key: "Enter" });
      await waitFor(() => expect(api.tags).toHaveBeenCalledTimes(1));
      expect(api.tags.mock.calls[0][0].body).toEqual({ tags: ["Climbing"] });
      fireEvent.click(
        await screen.findByRole("button", { name: "Remove Climbing" }),
      );
      await waitFor(() => expect(api.tags).toHaveBeenCalledTimes(2));
      expect(api.tags.mock.calls[1][0].body).toEqual({ tags: [] });

      const filters = screen.getByRole("group", { name: "Filter people" });
      fireEvent.click(within(filters).getByRole("button", { name: "Lund" }));
      const list = screen.getByRole("complementary");
      expect(within(list).queryByText("Anna Berg")).toBeNull();
      expect(within(list).getByText("Bo Ek")).toBeTruthy();

      fireEvent.click(within(list).getByText("Bo Ek"));
      fireEvent.click(screen.getByRole("button", { name: "Remove Lund" }));
      expect(await within(list).findByText("Anna Berg")).toBeTruthy();
    });
  });
});

describe("people in the user's life", () => {
  const person = (id: string, name: string, extra = {}) => ({
    id,
    name,
    aliases: [],
    relation: null,
    contact_id: null,
    ...extra,
  });

  beforeEach(() => {
    api.people = [
      person("p1", "Anna", {
        contact_id: "c1",
        aliases: ["Annie"],
        relation: "Cousin",
      }),
      person("p2", "Axel", { relation: "Neighbour" }),
      person("p3", "Cia", { contact_id: "gone" }),
    ];
  });

  it("are in the same list, once each, by name", async () => {
    mount();
    await screen.findByText("Neighbour");
    const rows = screen
      .getAllByRole("button")
      .map((b) => b.textContent ?? "")
      .filter((t) => /Anna|Axel|Bo Ek|Cia/.test(t));
    expect(
      rows.map((t) => t.replace(/^[A-ZÅÄÖ]{1,2}(?=[A-ZÅÄÖ])/, "")),
    ).toEqual([
      "Anna BergCousin",
      "AxelNeighbour",
      "Bo Ek073-123 45 67",
      "Cia",
    ]);
  });

  it("are found by what else they're called, and can be shown alone", async () => {
    mount();
    await screen.findByText("Neighbour");
    fireEvent.change(screen.getByLabelText("Search people"), {
      target: { value: "annie" },
    });
    expect(screen.getByText("Anna Berg")).toBeTruthy();
    expect(screen.queryByText("Bo Ek")).toBeNull();

    fireEvent.change(screen.getByLabelText("Search people"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "In your life" }));
    expect(screen.queryByText("Bo Ek")).toBeNull();
    expect(screen.getByText("Axel")).toBeTruthy();
  });

  it("have the contact card and what Claude knows on one page, the number once", async () => {
    mount();
    await screen.findByText("Neighbour");
    fireEvent.click(screen.getByText("Anna Berg"));

    expect(await screen.findByText("A doctor")).toBeTruthy();
    expect(screen.getAllByText("070-123 45 67")).toHaveLength(1);
    expect(screen.getByText("Oslo")).toBeTruthy();
  });

  it("open without a contact too", async () => {
    mount();
    fireEvent.click(await screen.findByText("Axel"));
    expect(await screen.findByText("A doctor")).toBeTruthy();
    expect(screen.queryByText("Address")).toBeNull();
  });
});
