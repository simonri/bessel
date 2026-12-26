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
  connector: null as Promise<{ url: string }> | null,
  notes: [] as { key: string; content: string; updated_at: Date }[],
  fail: false,
  versions: [] as { id: string; content: string; saved_at: Date }[],
  versionsFail: false,
  restore: vi.fn(),
}));

vi.mock("@bessel/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bessel/client")>()),
  getMcpConnectorOptions: () => ({
    queryKey: ["connector"],
    queryFn: () =>
      api.connector ?? Promise.resolve({ url: "https://api.example.com/mcp" }),
  }),
  listAssistantNotesOptions: () => ({
    queryKey: ["notes"],
    queryFn: async () => {
      if (api.fail) throw new Error("down");
      return { notes: api.notes };
    },
  }),
  listAssistantNotesQueryKey: () => ["notes"],
  listAssistantNoteVersionsOptions: ({ path }: { path: { key: string } }) => ({
    queryKey: ["versions", path.key],
    queryFn: async () => {
      if (api.versionsFail) throw new Error("down");
      return { versions: api.versions };
    },
  }),
  listAssistantNoteVersionsQueryKey: ({ path }: { path: { key: string } }) => [
    "versions",
    path.key,
  ],
  restoreAssistantNoteVersionMutation: () => ({ mutationFn: api.restore }),
}));

vi.mock("./settings-claude-memory", () => ({ KnownAboutYou: () => null }));

const { ClaudePage } = await import("./settings-claude-page");

const writeText = vi.fn(async (_text: string) => {});

function mount() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ClaudePage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.notes = [];
  api.fail = false;
  api.connector = null;
  api.versions = [];
  api.versionsFail = false;
  api.restore.mockReset();
  writeText.mockClear();
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
});
afterEach(cleanup);

describe("ClaudePage connect", () => {
  it("shows the connector address and copies it", async () => {
    mount();

    expect(await screen.findByText("https://api.example.com/mcp")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Copy the connector address" }),
    );
    expect(writeText).toHaveBeenCalledWith("https://api.example.com/mcp");
    expect(await screen.findByText("Copied")).toBeTruthy();
  });

  it("waits for the API's address instead of guessing one", () => {
    api.connector = new Promise(() => {});
    mount();

    const copy = screen.getByRole("button", {
      name: "Copy the connector address",
    }) as HTMLButtonElement;
    expect(copy.disabled).toBe(true);
    expect(screen.queryByText(/\/mcp/)).toBeNull();
    fireEvent.click(copy);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("copies a Claude Code command for the same address", async () => {
    mount();
    await screen.findByText("https://api.example.com/mcp");

    fireEvent.click(screen.getByRole("button", { name: "How to connect" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Copy the Claude Code command" }),
    );
    expect(writeText).toHaveBeenCalledWith(
      "claude mcp add --scope user --transport http bessel https://api.example.com/mcp",
    );
  });

  it("walks through adding the connector in Claude", () => {
    mount();
    expect(screen.queryByRole("listitem")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "How to connect" }));

    const steps = screen.getAllByRole("listitem").map((li) => li.textContent);
    expect(steps[0]).toContain("Connectors");
    expect(steps[1]).toContain("Add custom connector");
    expect(steps[2]).toContain("Sign in");
  });
});

describe("ClaudePage memory", () => {
  it("lists the notes in the order the API gives, each opened on its own", async () => {
    api.notes = [
      {
        key: "morgonrapport",
        content: "Sömnsteg 1\nNej tack: Fars dag",
        updated_at: new Date(Date.now() - 60 * 60 * 1000),
      },
      {
        key: "kvallsrapport",
        content: "Gym: 3 dagar",
        updated_at: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
      },
    ];
    mount();

    const morning = await screen.findByRole("button", {
      name: "morgonrapport Updated about 1 hour ago",
    });
    const evening = screen.getByRole("button", {
      name: "kvallsrapport Updated 2 days ago",
    });
    expect(
      morning.compareDocumentPosition(evening) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.queryByText(/Nej tack: Fars dag/)).toBeNull();

    fireEvent.click(morning);
    expect(screen.getByText(/Nej tack: Fars dag/)).toBeTruthy();
    expect(screen.queryByText("Gym: 3 dagar")).toBeNull();
    fireEvent.click(morning);
    expect(screen.queryByText(/Nej tack: Fars dag/)).toBeNull();
  });

  it("says when there's nothing yet", async () => {
    mount();

    expect(await screen.findByText(/Nothing yet/)).toBeTruthy();
  });

  it("says when the notes can't be loaded", async () => {
    api.fail = true;
    mount();

    await waitFor(() =>
      expect(screen.getByText("Couldn't load Claude's notes.")).toBeTruthy(),
    );
    expect(screen.queryByText(/Nothing yet/)).toBeNull();
  });
});

describe("earlier versions of a note", () => {
  async function openVersions() {
    api.notes = [
      { key: "rules", content: "Now", updated_at: new Date(2026, 4, 3) },
    ];
    mount();
    fireEvent.click(await screen.findByRole("button", { name: /^rules/ }));
    fireEvent.click(screen.getByRole("button", { name: "Earlier versions" }));
  }

  it("shows how it read and puts it back", async () => {
    api.versions = [
      { id: "v2", content: "Second", saved_at: new Date(2026, 4, 2, 8, 30) },
      { id: "v1", content: "First", saved_at: new Date(2026, 4, 1, 8, 30) },
    ];
    api.restore.mockImplementation(async () => {
      api.notes = [{ ...api.notes[0], content: "First, again" }];
      api.versions = [
        { id: "v3", content: "Now", saved_at: new Date(2026, 4, 3) },
        ...api.versions,
      ];
    });
    await openVersions();

    fireEvent.click(
      await screen.findByRole("button", { name: "1 May 2026, 08:30" }),
    );
    expect(screen.getByText("First")).toBeTruthy();
    expect(screen.queryByText("Second")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Put back the version from 1 May 2026, 08:30",
      }),
    );

    expect(await screen.findByText("First, again")).toBeTruthy();
    expect(api.restore.mock.calls[0][0]).toEqual({
      path: { key: "rules", version_id: "v1" },
    });
    expect(
      await screen.findByRole("button", { name: "3 May 2026, 00:00" }),
    ).toBeTruthy();
  });

  it("says when there are none, and when they can't be loaded", async () => {
    await openVersions();
    expect(await screen.findByText(/No earlier versions/)).toBeTruthy();
    cleanup();
    api.versionsFail = true;
    await openVersions();
    expect(
      await screen.findByText("Couldn't load the earlier versions."),
    ).toBeTruthy();
  });
});
