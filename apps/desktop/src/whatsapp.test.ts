import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  home: "",
  linked: true,
  unlinkFails: false,
  calls: [] as string[],
  notified: [] as string[],
  reader: null as
    | null
    | (EventEmitter & Record<"stdout" | "stderr", PassThrough>),
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
}));

vi.mock("electron", () => ({
  app: { isPackaged: false, on: () => {} },
  Notification: class {
    static isSupported = () => true;
    constructor(private said: { title: string }) {}
    show = () => world.notified.push(this.said.title);
  },
}));
vi.mock("./ipc.js", () => ({
  broadcast: () => {},
  ipcHandle: (name: string, handler: (...args: unknown[]) => unknown) =>
    world.handlers.set(name, handler),
}));
vi.mock("./service-installer.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  resolvePayloadSrcDir: () => path.join(world.home, "bundled"),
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
    spawn: () => {
      const child = Object.assign(new EventEmitter(), {
        stdout: new PassThrough(),
        stderr: new PassThrough(),
      });
      world.reader = child;
      return child;
    },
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
  const bundled = path.join(world.home, "bundled");
  fs.mkdirSync(path.join(bundled, "build"), { recursive: true });
  fs.writeFileSync(path.join(bundled, "build/whatsapp-reader"), "");
  fs.writeFileSync(path.join(bundled, "build/bessel-parakeet"), "speech");
  fs.writeFileSync(path.join(bundled, "bessel-whatsapp.service"), "");
  Object.assign(world, {
    linked: true,
    unlinkFails: false,
    calls: [],
    notified: [],
  });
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

describe("linking WhatsApp", () => {
  const begin = async () => {
    world.linked = false;
    world.reader = null;
    await call(
      "whatsapp:link",
      "bsl_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    );
    await vi.waitFor(() => expect(world.reader).not.toBeNull());
    return world.reader as NonNullable<typeof world.reader>;
  };
  const step = async () =>
    ((await call("whatsapp:status")) as { step: { step: string } | null }).step;

  it("lets the old link go on with the new token when it can't be unlinked", async () => {
    world.unlinkFails = true;
    const token = "bsl_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    await call("whatsapp:link", token);
    await vi.waitFor(() => expect(world.calls.at(-1)).toBe(ON));
    expect(
      fs.readFileSync(
        path.join(world.home, ".config/bessel/whatsapp.env"),
        "utf8",
      ),
    ).toContain(token);
  });

  it("installs what writes out voice messages beside the reader", async () => {
    const reader = await begin();
    reader.emit("close");
    const speech = path.join(world.home, ".local/bin/bessel-parakeet");
    expect(fs.readFileSync(speech, "utf8")).toBe("speech");
    expect(fs.statSync(speech).mode & 0o777).toBe(0o700);
  });

  it("tells when the earlier messages have arrived", async () => {
    const reader = await begin();
    reader.stdout.write('{"step":"history","messages":3,"quiet":false}\n');
    await vi.waitFor(async () => expect((await step())?.step).toBe("history"));
    expect(world.notified).toEqual([]);

    reader.stdout.write('{"step":"done"}\n');
    await new Promise((resolve) => setImmediate(resolve));
    reader.emit("close");
    await vi.waitFor(() =>
      expect(world.notified).toEqual(["WhatsApp is linked"]),
    );
  });

  it("tells when it breaks while they arrive, but not when the code just ran out", async () => {
    const early = await begin();
    early.emit("close");
    await vi.waitFor(async () => expect((await step())?.step).toBe("failed"));
    expect(world.notified).toEqual([]);

    const late = await begin();
    late.stdout.write('{"step":"history","messages":3}\n');
    await vi.waitFor(async () => expect((await step())?.step).toBe("history"));
    late.emit("close");
    await vi.waitFor(() =>
      expect(world.notified).toEqual(["WhatsApp isn't linked"]),
    );
  });
});
