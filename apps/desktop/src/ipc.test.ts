import { beforeEach, describe, expect, it, vi } from "vitest";

const electron = vi.hoisted(() => ({
  app: { isPackaged: true },
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
}));
vi.mock("electron", () => ({
  app: electron.app,
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: {
    handle: (channel: string, listener: (...args: unknown[]) => unknown) =>
      electron.handlers.set(channel, listener),
  },
}));

const load = async (isPackaged: boolean) => {
  vi.resetModules();
  electron.app.isPackaged = isPackaged;
  return import("./ipc.js");
};
beforeEach(() => electron.handlers.clear());

describe("who may use the app's own functions", () => {
  it("is the app itself, and a dev server only in development", async () => {
    const packaged = await load(true);
    expect(packaged.isTrustedUrl("app://localhost/today")).toBe(true);
    for (const url of [
      "http://localhost:3001/",
      "https://example.com/",
      "app://elsewhere/",
      "not a url",
      undefined,
    ])
      expect(packaged.isTrustedUrl(url)).toBe(false);
    expect((await load(false)).isTrustedUrl("http://localhost:3001/")).toBe(
      true,
    );
  });

  it("turns away a call from any other page before it does anything", async () => {
    const { ipcHandle } = await load(true);
    const listener = vi.fn(() => "done");
    ipcHandle("secret:read", listener);
    const call = (url: string) =>
      electron.handlers.get("secret:read")?.({ senderFrame: { url } });
    expect(() => call("https://example.com/")).toThrow("untrusted");
    expect(listener).not.toHaveBeenCalled();
    expect(call("app://localhost/")).toBe("done");
  });
});
