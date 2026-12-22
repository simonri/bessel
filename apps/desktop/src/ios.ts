import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Notification } from "electron";
import { describeIos, type IosStatus, type MacReport } from "./ios-core.js";
import { ipcHandle } from "./ipc.js";

// The iPhone app can only be built on a Mac. apps/ios/scripts/keep_current.py
// does it there; this shows how it goes, and says so when it needs someone.
// {"host": "user@mac"} in this file turns it on.
const CONFIG_FILE = path.join(os.homedir(), ".config", "bessel", "ios.json");
const REMOTE_DIR = "~/.local/share/bessel/ios";
const START = "launchctl kickstart gui/$(id -u)/com.simonri.bessel.ios";
const LOOK_EVERY_MS = 30 * 60_000;

type SshRun = (host: string, command: string) => Promise<{ stdout: string }>;

function macHost(): string | null {
  try {
    const { host } = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
    return typeof host === "string" && host ? host : null;
  } catch {
    return null;
  }
}

async function look(ssh: SshRun, host: string): Promise<IosStatus> {
  let stdout: string;
  try {
    ({ stdout } = await ssh(host, `cat ${REMOTE_DIR}/status.json`));
  } catch {
    return { tone: "bad", text: "Can't reach the Mac", warn: null };
  }
  return describeIos(JSON.parse(stdout) as MacReport, Date.now());
}

export function registerIosHandlers(
  ssh: SshRun,
  log: (line: string) => void,
): void {
  ipcHandle("ios:status", async () => {
    const host = macHost();
    return host ? look(ssh, host) : null;
  });
  ipcHandle("ios:update", async () => {
    const host = macHost();
    if (!host) throw new Error("No Mac is set up");
    await ssh(host, `touch ${REMOTE_DIR}/update-now && ${START}`);
  });

  let warned: string | null = null;
  const watch = async () => {
    const host = macHost();
    if (!host) return;
    try {
      // Also gets it going should the Mac's own timer have stopped.
      await ssh(host, START).catch(() => {});
      const { warn } = await look(ssh, host);
      if (warn && warn !== warned && Notification.isSupported())
        new Notification({ title: "Bessel on the iPhone", body: warn }).show();
      warned = warn;
    } catch (err) {
      log(`iPhone app status failed: ${(err as Error).message}`);
    }
  };
  void watch();
  setInterval(watch, LOOK_EVERY_MS);
}
