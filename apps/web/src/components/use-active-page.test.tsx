// @vitest-environment jsdom
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { activateUserStorage } from "@/lib/user-storage";
import { useActivePage } from "./use-active-page";

const onLink = vi.fn();

function Shell() {
  const [page, openPage] = useActivePage(onLink);
  return (
    <button type="button" onClick={() => openPage("tasks")}>
      {page}
    </button>
  );
}

async function open(address: string) {
  const root = createRootRoute({ component: Shell });
  const router = createRouter({
    routeTree: root.addChildren(
      ["/", "/accounts", "/transactions"].map((path) =>
        createRoute({ getParentRoute: () => root, path }),
      ),
    ),
    history: createMemoryHistory({ initialEntries: [address] }),
  });
  const view = render(<RouterProvider router={router as never} />);
  const page = await screen.findByRole("button");
  const go = (to: string) =>
    act(() => router.navigate({ href: to } as never) as Promise<void>);
  return { router, page, go, close: view.unmount };
}

afterEach(cleanup);

beforeEach(() => {
  onLink.mockClear();
  localStorage.clear();
  activateUserStorage("auth0|alice");
});

it("opens the page a link goes to, also when another is showing", async () => {
  const { page, go } = await open("/");
  expect(page.textContent).toBe("today");

  expect(onLink).not.toHaveBeenCalled();
  await go("/transactions?bank_account_id=1");
  expect(page.textContent).toBe("transactions");
  expect(onLink).toHaveBeenCalled();

  act(() => page.click());
  await go("/transactions?bank_account_id=1");
  expect(page.textContent).toBe("transactions");
});

it("forgets the link, with its filters, once another page is opened", async () => {
  const { page, router } = await open("/transactions?bank_account_id=1");
  expect(page.textContent).toBe("transactions");

  await act(async () => page.click());

  expect(page.textContent).toBe("tasks");
  await waitFor(() => expect(router.state.location.href).toBe("/"));
});

it("comes back to the last page", async () => {
  const first = await open("/");
  await act(async () => first.page.click());
  first.close();

  expect((await open("/")).page.textContent).toBe("tasks");
});
