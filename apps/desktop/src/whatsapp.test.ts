import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  home: "",
  linked: true,
  unlinkFails: false,
  calls: [] as string[],
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
}));

vi.mock("electron", () => ({
  app: { isPackaged: false, on: () => {} },
}));
vi.mock("./ipc.js", () => ({
  broadcast: () => {},
  ipcHandle: (name: string, handler: (...args: unknown[]) => unknown) =>
    world.handlers.set(name, handler),
}));
vi.mock("node:os", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:os")>();
  world.home = `${real.tmpdir()}/whatsapp-test-${process.pid}`;
  const homedir = () => world.home;
  return { ...real, homedir, default: { ...real, homedir } };
});
vi.mock("node:child_process", async (importOriginal) => {
  const { promisify } = await import("node:util");
  const run = async (file: string, args: string[]) => {
    world.calls.push(
      [file === "systemctl" ? "systemctl" : "reader", ...args].join(" "),
    );
    if (args[0] === "status")
      return { stdout: JSON.stringify({ linked: world.linked }), stderr: "" };
    if (args[0] === "unlink" && world.unlinkFails)
      throw Object.assign(new Error("failed"), { stderr: "no network" });
    return { stdout: "", stderr: "" };
  };
  return {
    ...(await importOriginal<typeof import("node:child_process")>()),
    execFile: Object.assign(() => {}, { [promisify.custom]: run }),
  };
});

const { registerWhatsAppHandlers } = await import("./whatsapp");
registerWhatsAppHandlers();
const call = (name: string, ...args: unknown[]) =>
  Promise.resolve().then(() => world.handlers.get(name)?.({}, ...args));

const OFF = "systemctl --user disable --now bessel-whatsapp";
const ON = "systemctl --user enable --now bessel-whatsapp";

beforeEach(() => {
  expect(os.homedir()).toContain("whatsapp-test-");
  const reader = path.join(world.home, ".local/bin/bessel-whatsapp-reader");
  fs.mkdirSync(path.dirname(reader), { recursive: true });
  fs.writeFileSync(reader, "");
  Object.assign(world, { linked: true, unlinkFails: false, calls: [] });
});
afterAll(() => fs.rmSync(world.home, { recursive: true, force: true }));

describe("unlinking WhatsApp", () => {
  it("stops the reader and then unlinks it", async () => {
    await call("whatsapp:unlink");
    expect(world.calls).toEqual([OFF, "reader status", "reader unlink"]);
  });

  it("goes on reading, and says so, when WhatsApp couldn't be reached", async () => {
    world.unlinkFails = true;
    await expect(call("whatsapp:unlink")).rejects.toThrow();
    expect(world.calls.at(-1)).toBe(ON);
  });

  it("only stops the reader when nothing was linked", async () => {
    world.linked = false;
    await call("whatsapp:unlink");
    expect(world.calls).toEqual([OFF, "reader status"]);
  });
});

describe("linking WhatsApp", () => {
  it("takes nothing but one of Bessel's own tokens", async () => {
    for (const token of [undefined, "", "bsl_short", "bsl_x\nPATH=/tmp"])
      await expect(call("whatsapp:link", token)).rejects.toThrow(
        "Invalid ingest token",
      );
    expect(world.calls).toEqual([]);
  });
});
