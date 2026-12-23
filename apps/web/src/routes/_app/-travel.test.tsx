// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ComponentType } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  places: [] as { id: string; name: string; status: string; tags: string[] }[],
  remove: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: { error: api.toastError } }));
vi.mock("@/components/place-map", () => ({ PlaceMap: () => null }));
vi.mock("@/components/add-place-dialog", () => ({
  AddPlaceDialog: () => null,
}));
vi.mock("@/components/edit-place-dialog", () => ({
  EditPlaceDialog: () => null,
}));
vi.mock("@bessel/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bessel/client")>()),
  listPlacesOptions: ({ query }: { query: object }) => ({
    queryKey: [{ _id: "listPlaces", query }],
    queryFn: async () => ({
      items: api.places,
      pagination: { total_count: api.places.length, max_page: 1 },
    }),
  }),
  listPlacesQueryKey: () => [{ _id: "listPlaces" }],
  deletePlaceMutation: () => ({ mutationFn: api.remove }),
}));

const { Route } = await import("./travel");
const Travel = Route.options.component as ComponentType & {
  preload?: () => Promise<unknown>;
};
// Routes are split from their pages, which load on first use.
await Travel.preload?.();

async function openDelete(name: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Travel />
    </QueryClientProvider>,
  );
  await screen.findByText(name);
  const at = api.places.findIndex((place) => place.name === name);
  fireEvent.click(screen.getAllByTitle("Delete place")[at]);
}

beforeEach(() => {
  api.places = ["Lighthouse", "Harbour"].map((name) => ({
    id: name.toLowerCase(),
    name,
    status: "visited",
    tags: [],
  }));
  api.remove.mockReset();
  api.toastError.mockReset();
});
afterEach(cleanup);

describe("deleting a saved place", () => {
  it("asks first, then takes away the one that was picked", async () => {
    api.remove.mockImplementation(async () => {
      api.places = api.places.filter((place) => place.id !== "harbour");
    });
    await openDelete("Harbour");
    expect(api.remove).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Delete place" }));

    await waitFor(() => expect(screen.queryByText("Harbour")).toBeNull());
    expect(api.remove.mock.calls[0][0].path).toEqual({ place_id: "harbour" });
    expect(screen.getByText("Lighthouse")).toBeTruthy();
  });

  it("brings it back, and says so, when it couldn't be deleted", async () => {
    let fail = (_: Error) => {};
    api.remove.mockImplementation(
      () =>
        new Promise((_, reject) => {
          fail = reject;
        }),
    );
    await openDelete("Harbour");
    fireEvent.click(screen.getByRole("button", { name: "Delete place" }));
    await waitFor(() => expect(screen.queryByText("Harbour")).toBeNull());

    fail(new Error("no"));

    expect(await screen.findByText("Harbour")).toBeTruthy();
    expect(api.toastError).toHaveBeenCalledTimes(1);
  });
});
