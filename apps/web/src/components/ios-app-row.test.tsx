// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { IosAppRow } from "./ios-app-row";

const mount = (status: unknown) => {
  const ios = {
    status: vi.fn(async () => status),
    update: vi.fn(async () => {}),
  };
  vi.stubGlobal("electron", { ios });
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <IosAppRow />
    </QueryClientProvider>,
  );
  return { ios, view };
};
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("shows how the app on the phone is doing, and updates it when asked", async () => {
  const { ios } = mount({ tone: "good", text: "Build 12", warn: null });
  await screen.findByText("Build 12");
  fireEvent.click(screen.getByRole("button", { name: "Update now" }));
  await waitFor(() => expect(ios.update).toHaveBeenCalledOnce());
});

it("isn't there without a Mac", async () => {
  const { ios, view } = mount(null);
  await waitFor(() => expect(ios.status).toHaveBeenCalled());
  expect(view.container.textContent).toBe("");
});
