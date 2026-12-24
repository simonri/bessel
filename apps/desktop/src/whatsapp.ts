import { type ChildProcess, execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { app, Notification } from "electron";
import { broadcast, ipcHandle } from "./ipc.js";
import {
  assertIngestToken,
  queryUnitStatus,
  resolvePayloadSrcDir,
  SYSTEMD_USER_DIR,
  upsertEnvVars,
} from "./service-installer.js";
import { type LinkStep, readerError, stepReader } from "./whatsapp-core.js";

const execFileAsync = promisify(execFile);

// The reader (services/whatsapp) runs as a systemd user service, so it keeps
// reading when the app is closed. Same places as `make install` there uses.
const SERVICE = "bessel-whatsapp";
const UNIT = `${SERVICE}.service`;
const READER = path.join(
  os.homedir(),
  ".local",
  "bin",
  "bessel-whatsapp-reader",
);
const ENV_FILE = path.join(os.homedir(), ".config", "bessel", "whatsapp.env");

const bundled = () => {
  const dir = resolvePayloadSrcDir("whatsapp", "services/whatsapp");
  return {
    reader: path.join(dir, app.isPackaged ? "" : "build", "whatsapp-reader"),
    unit: path.join(dir, UNIT),
  };
};

const systemctl = (...args: string[]) =>
  execFileAsync("systemctl", ["--user", ...args]);

let linking: ChildProcess | null = null;
let step: LinkStep | null = null;

function tell(next: LinkStep | null) {
  step = next;
  broadcast("whatsapp:step", next);
}

/** Puts the bundled reader in place. A running one keeps its old file, so replace rather than write over it. */
function installFiles() {
  const { reader, unit } = bundled();
  if (!fs.existsSync(reader))
    throw new Error("This version of the app has no WhatsApp reader");
  fs.mkdirSync(path.dirname(READER), { recursive: true });
  fs.mkdirSync(SYSTEMD_USER_DIR, { recursive: true });
  const fresh = `${READER}.new`;
  fs.copyFileSync(reader, fresh);
  fs.chmodSync(fresh, 0o700);
  fs.renameSync(fresh, READER);
  fs.copyFileSync(unit, path.join(SYSTEMD_USER_DIR, UNIT));
}

async function isLinked(): Promise<boolean> {
  if (!fs.existsSync(READER)) return false;
  try {
    const { stdout } = await execFileAsync(READER, ["status"], {
      timeout: 10_000,
    });
    return JSON.parse(stdout).linked === true;
  } catch {
    return false;
  }
}

async function removeLink() {
  await systemctl("disable", "--now", SERVICE).catch(() => {});
  if (!(await isLinked())) return;
  try {
    await execFileAsync(READER, ["unlink"], { timeout: 60_000 });
  } catch (err) {
    // Still linked, so it goes on reading as before.
    await systemctl("enable", "--now", SERVICE).catch(() => {});
    throw new Error(readerError((err as { stderr?: string }).stderr ?? ""));
  }
}

function runLink(): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(READER, ["link", "--json"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    linking = child;
    let stderr = "";
    let done = false;
    const read = stepReader((next) => {
      if (next.step === "done") done = true;
      else tell(next);
    });
    child.stdout.setEncoding("utf8").on("data", read);
    child.stderr.setEncoding("utf8").on("data", (text: string) => {
      stderr += text;
    });
    child.on("error", reject);
    child.on("close", () => {
      if (done) resolve();
      else reject(new Error(readerError(stderr)));
    });
  });
}

/** The messages take a while to arrive, so the user may be somewhere else by now. */
function notify(title: string, body: string) {
  if (Notification.isSupported()) new Notification({ title, body }).show();
}

async function link(ingestToken: string) {
  tell({ step: "starting" });
  let cancelled = false;
  try {
    // First: the old token stopped working when this one was made, and the reader goes on if it can't be unlinked.
    upsertEnvVars(ENV_FILE, { BESSEL_INGEST_TOKEN: ingestToken });
    await removeLink();
    installFiles();
    await systemctl("daemon-reload");
    const run = runLink();
    linking?.once("exit", (_code, signal) => {
      cancelled = signal !== null;
    });
    await run;
    await systemctl("enable", SERVICE);
    await systemctl("restart", SERVICE);
    tell({ step: "done" });
    notify(
      "WhatsApp is linked",
      "Your earlier messages have arrived, and new ones come in by themselves.",
    );
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    if (!cancelled && step?.step === "history")
      notify("WhatsApp isn't linked", error);
    tell(cancelled ? null : { step: "failed", error });
  } finally {
    linking = null;
  }
}

/** WhatsApp stops accepting old readers, so a linked one follows the app's version. */
async function updateReader() {
  if (!app.isPackaged || !fs.existsSync(READER)) return;
  const { reader } = bundled();
  if (!fs.existsSync(reader)) return;
  if (fs.readFileSync(reader).equals(fs.readFileSync(READER))) return;
  // Enabled rather than running: a reader WhatsApp turned away as too old has stopped, and this is what revives it.
  const { enabled } = await queryUnitStatus(UNIT);
  installFiles();
  await systemctl("daemon-reload");
  if (enabled) await systemctl("restart", SERVICE);
}

export function registerWhatsAppHandlers(): void {
  ipcHandle("whatsapp:status", async () => ({
    linked: linking ? false : await isLinked(),
    active: (await queryUnitStatus(UNIT)).active,
    step,
  }));

  // Answers at once: linking goes on while the user finds their phone, and is told with whatsapp:step.
  ipcHandle("whatsapp:link", (_, ingestToken: unknown) => {
    assertIngestToken(ingestToken);
    if (step && step.step !== "done" && step.step !== "failed") return;
    void link(ingestToken);
  });

  ipcHandle("whatsapp:cancel", () => {
    if (linking) linking.kill("SIGKILL");
    else if (step?.step !== "starting") tell(null);
  });

  ipcHandle("whatsapp:start", async () => {
    await systemctl("enable", "--now", SERVICE);
  });

  ipcHandle("whatsapp:unlink", async () => {
    if (linking) throw new Error("It's being linked right now");
    await removeLink();
    tell(null);
  });

  app.on("before-quit", () => linking?.kill("SIGKILL"));
  if (process.platform === "linux")
    updateReader().catch((err) =>
      console.error("Couldn't update the WhatsApp reader", err),
    );
}
