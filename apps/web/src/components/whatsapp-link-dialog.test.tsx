// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const token = vi.hoisted(() => ({ mint: vi.fn() }));
vi.mock("@/lib/ingest-token", () => ({ mintIngestToken: token.mint }));

const { WhatsAppLinkDialog } = await import("./whatsapp-link-dialog");

let say: (step: WhatsAppLinkStep | null) => void = () => {};
const reader = {
  status: vi.fn(),
  link: vi.fn(),
  cancel: vi.fn(),
  start: vi.fn(),
  unlink: vi.fn(),
  onStep: (callback: typeof say) => {
    say = callback;
    return () => {};
  },
};
const onOpenChange = vi.fn();

const mount = async () => {
  render(<WhatsAppLinkDialog open onOpenChange={onOpenChange} />);
  await act(async () => {});
};
const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  for (const fn of [reader.link, reader.cancel, onOpenChange]) fn.mockReset();
  reader.status
    .mockReset()
    .mockResolvedValue({ linked: false, active: false, step: null });
  token.mint.mockReset().mockResolvedValue("bsl_token");
  window.electron = {
    platform: "linux",
    whatsapp: reader,
  } as unknown as typeof window.electron;
});
afterEach(() => {
  cleanup();
  window.electron = undefined;
});

describe("WhatsAppLinkDialog", () => {
  it("says what it does before it does anything, then goes from code to done", async () => {
    await mount();
    expect(screen.getByText(/It only reads/)).toBeTruthy();
    expect(screen.getByText(/could restrict your account/)).toBeTruthy();
    expect(reader.link).not.toHaveBeenCalled();

    click("Show the code");
    await waitFor(() => expect(reader.link).toHaveBeenCalledWith("bsl_token"));
    act(() => say({ step: "code", png: "abc" }));
    expect(screen.getByRole("img").getAttribute("src")).toBe(
      "data:image/png;base64,abc",
    );
    act(() => say({ step: "history", messages: 1200 }));
    expect(screen.getByRole("status").textContent).toBe(
      "1,200 messages so far",
    );
    act(() => say({ step: "history", messages: 1300, quiet: true }));
    expect(screen.getByRole("status").textContent).toMatch(
      /^1,300 messages\. That seems to be all/,
    );
    expect(screen.getByText(/you get a notification/)).toBeTruthy();
    act(() => say({ step: "done" }));
    expect(screen.getByText("WhatsApp is linked")).toBeTruthy();
  });

  it("gives up the code when closed, but not the messages coming in", async () => {
    await mount();
    act(() => say({ step: "history", messages: 5 }));
    expect(screen.queryByText(/you get a notification/)).toBeNull();
    click("Close window");
    expect(reader.cancel).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenLastCalledWith(false);

    act(() => say({ step: "code", png: "abc" }));
    click("Cancel");
    expect(reader.cancel).toHaveBeenCalledTimes(1);
  });

  it("picks up linking that is already under way", async () => {
    reader.status.mockResolvedValue({
      linked: false,
      active: false,
      step: { step: "history", messages: 7 },
    });
    await mount();
    expect(screen.getByText("7 messages so far")).toBeTruthy();
  });

  it("says why it failed and tries again", async () => {
    await mount();
    act(() => say({ step: "failed", error: "The code ran out. Try again." }));
    expect(screen.getByText("The code ran out. Try again.")).toBeTruthy();
    token.mint.mockRejectedValue(new Error("offline"));
    click("Try again");
    await screen.findByText(/Couldn't reach Bessel/);
    expect(reader.link).not.toHaveBeenCalled();
  });
});
