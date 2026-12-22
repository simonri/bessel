import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import * as Sentry from "@sentry/electron/main";
import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  protocol,
  safeStorage,
  session,
  shell,
} from "electron";
import { autoUpdater } from "electron-updater";
import * as pty from "node-pty";
import {
  registerAgentUsageHandlers,
  removeLegacyCollector,
} from "./agent-usage.js";
import { isLoginAnswer, loopbackAuthState } from "./auth-callback.js";
import { registerAvanzaHandlers } from "./avanza.js";
import {
  confirmCloseWithClaudeSessions,
  noteClaudeInput,
  registerClaudeSessionHandlers,
  skipCloseConfirmation,
  stopClaudeSessions,
} from "./claude-sessions.js";
import { isSessionId, transcriptExists } from "./claude-sessions-core.js";
import { contentSecurityPolicyFor, withContentSecurityPolicy } from "./csp.js";
import { SENTRY_DSN } from "./env.js";
import { registerIosHandlers } from "./ios.js";
import {
  broadcast,
  getMainWindow,
  ipcHandle,
  ipcOn,
  isTrustedUrl,
  setIpcErrorReporter,
  setMainWindow,
  TRUSTED_ORIGINS,
} from "./ipc.js";
import { KLARNA_PARTITION, signInToKlarna } from "./klarna.js";
import { registerPortsHandlers } from "./ports.js";
import { registerRemoteControlHandlers } from "./remote-control.js";
import { insideRepo } from "./repo-paths.js";
import { isRealEncryptionAvailable } from "./secure-storage.js";
import { registerServiceInstallerHandlers } from "./service-installer.js";
import {
  getSpotifyPositionMs,
  getSpotifyStatus,
  spotifyNext,
  spotifyPlayPause,
  startSpotifyWatcher,
  stopSpotifyWatcher,
} from "./spotify.js";
import {
  isValidFolderName,
  listConfiguredHosts,
  SSH_HOST_PATTERN,
  sshConfigPath,
} from "./ssh-config.js";
import { isImageFile, MIME_TYPES, serveLocalFile } from "./static-files.js";
import { OutputCoalescer, terminalSize } from "./terminal-core.js";
import {
  approveVaultRoot,
  hasPendingVaultWrites,
  registerVaultHandlers,
  registerVaultProtocol,
  settleVaultWrites,
} from "./vault.js";
import { registerWhatsAppHandlers } from "./whatsapp.js";

const execFileAsync = promisify(execFile);

// Electron derives the userData directory from package.json's top-level
// "name" field unless overridden. The Jul 11 rebrand changed that field
// ("@metron/desktop" -> "@bessel/desktop"), which silently moved every
// user's profile to a new, empty directory on the next launch — wiping
// workspace templates, settings, and window layouts with no migration.
// Pin the path explicitly so future renames can't do that again.
//
// `pnpm dev` gets its own "-dev" suffixed profile rather than sharing the
// packaged build's: two unrelated Chromium processes hitting the same
// on-disk profile (cookies, session storage, GPU shader cache, the
// persist:browser <webview> partition) concurrently is a well-known source
// of corruption, and it let a running packaged app block dev via
// requestSingleInstanceLock() below.
const USER_DATA_DIR = path.join(
  app.getPath("appData"),
  "@bessel",
  app.isPackaged ? "desktop" : "desktop-dev",
);
app.setPath("userData", USER_DATA_DIR);

// Chromium only auto-selects a real Secret Service keyring for safeStorage when
// it recognises the desktop environment as GNOME or KDE (via XDG_CURRENT_DESKTOP).
// On anything else — Hyprland, Sway, and other wlroots compositors — it silently
// falls back to the "basic_text" backend, which isRealEncryptionAvailable() below
// (correctly) rejects as not real encryption. That makes saveAuthCache() a no-op,
// so the Auth0 token cache is never written and every app restart forces a fresh
// login. Pin the libsecret backend explicitly: it talks to org.freedesktop.secrets
// (gnome-keyring, KeePassXC, KWallet's compat service, …) regardless of DE. Where
// no Secret Service is running, isEncryptionAvailable() still returns false and we
// degrade to the same no-persistence behaviour as before — no regression. Must run
// before app "ready", since Chromium reads --password-store when os_crypt inits.
if (process.platform === "linux") {
  app.commandLine.appendSwitch("password-store", "gnome-libsecret");
  // On NVIDIA cards with a 256 MB BAR1 (no Resizable BAR), renderers mmapping
  // video frames into GPU memory exhaust BAR1 and lock up the GPU (NVIDIA
  // open-gpu-kernel-modules #1187/#1396). Keep video frames in shared memory.
  app.commandLine.appendSwitch("disable-gpu-memory-buffer-video-frames");
}

// The pin above stops *future* renames from silently switching profiles, but
// it doesn't undo the Jul 11 one — anyone who hadn't launched a build under
// the new name yet still has their real data sitting in the pre-rebrand
// "@metron/desktop" profile, invisible to the new one. Seed the new profile
// from it, but only on the very first launch under the new path: this runs
// before Chromium has opened "Local Storage" for USER_DATA_DIR (a plain file
// copy is only safe into a directory nothing has touched yet — copying into,
// or out of, an *open* LevelDB store risks corrupting it), and it must never
// clobber real usage that already happened under the new profile. Only the
// packaged profile has pre-rebrand data to migrate — the "-dev" profile is new.
if (app.isPackaged) {
  const LEGACY_USER_DATA_DIR = path.join(
    app.getPath("appData"),
    "@metron",
    "desktop",
  );
  const NEW_LOCAL_STORAGE_DIR = path.join(USER_DATA_DIR, "Local Storage");
  const LEGACY_LOCAL_STORAGE_DIR = path.join(
    LEGACY_USER_DATA_DIR,
    "Local Storage",
  );
  if (
    !fs.existsSync(NEW_LOCAL_STORAGE_DIR) &&
    fs.existsSync(LEGACY_LOCAL_STORAGE_DIR)
  ) {
    fs.mkdirSync(USER_DATA_DIR, { recursive: true });
    fs.cpSync(LEGACY_LOCAL_STORAGE_DIR, NEW_LOCAL_STORAGE_DIR, {
      recursive: true,
    });
  }
}

// Guards against two copies of the *same* profile running at once — e.g. two
// `pnpm dev` sessions, or two packaged instances — rather than dev vs. prod,
// since those now use separate profiles (see USER_DATA_DIR above).
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}
app.on("second-instance", () => {
  const win = getMainWindow();
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

// Only enabled for packaged builds — a `pnpm dev` session shouldn't spam the
// Sentry project with local-only errors. The renderer (apps/web) inherits
// this config and reports through this process — see apps/web/src/lib/sentry.ts.
// It reports over a fetch-based fallback rather than the preload IPC bridge:
// the preload script is loaded in Electron's sandboxed context, which can't
// `require()` arbitrary npm packages, so `@sentry/electron/preload` isn't an
// option there without bundling the preload script (it isn't bundled today).
// uncaughtException/unhandledRejection are still reported via the handlers
// below rather than Sentry's own integrations, so those are filtered out here
// to avoid double-reporting and Sentry's own crash dialog.
if (app.isPackaged && SENTRY_DSN) {
  Sentry.init({
    dsn: SENTRY_DSN,
    release: app.getVersion(),
    environment: "production",
    tracesSampleRate: 0,
    // No trace headers on requests to other services (Avanza, Anthropic, ...).
    tracePropagationTargets: [],
    integrations: (integrations) =>
      integrations.filter(
        (i) =>
          i.name !== "OnUncaughtException" && i.name !== "OnUnhandledRejection",
      ),
  });
}

function shQuote(s: string): string {
  return `'${s.replace(/'/g, "'\\''")}'`;
}

// Build a `cd` argument that stays safe under the remote shell while still
// letting a leading ~ expand to the remote home directory.
function assertSshHost(host: unknown): asserts host is string {
  // A leading dash would be read as an ssh option.
  if (
    typeof host !== "string" ||
    host.startsWith("-") ||
    !SSH_HOST_PATTERN.test(host)
  )
    throw new Error(`Invalid SSH host: ${String(host)}`);
}

// The host comes from the project's server-side record, so it must sit after
// `--` where ssh can't read it as an option.
function assertSshDestination(args: unknown): void {
  const end = Array.isArray(args) ? args.indexOf("--") : -1;
  if (!Array.isArray(args) || end === -1)
    throw new Error("ssh arguments must end options with --");
  assertSshHost(args[end + 1]);
}

const SSH_TIMEOUT_MS = 30_000;

// Non-interactive: keys and agents only, never a password prompt. A host seen
// for the first time is trusted (a changed key still fails), and a login that
// hangs after connecting is cut off rather than spinning forever.
async function sshRun(host: string, remoteCommand: string) {
  try {
    return await execFileAsync(
      "ssh",
      [
        "-o",
        "BatchMode=yes",
        "-o",
        "ConnectTimeout=10",
        "-o",
        "StrictHostKeyChecking=accept-new",
        "--",
        host,
        remoteCommand,
      ],
      { maxBuffer: 8 * 1024 * 1024, timeout: SSH_TIMEOUT_MS },
    );
  } catch (err) {
    // A killed process's message is just "Command failed"; say why.
    if ((err as { killed?: boolean }).killed)
      throw new Error(
        `Timed out after ${SSH_TIMEOUT_MS / 1000} seconds waiting for ${host}`,
      );
    throw err;
  }
}

function remoteCdArg(p: string): string {
  if (p === "~") return "~";
  if (p.startsWith("~/")) return `~/${shQuote(p.slice(2))}`;
  return shQuote(p);
}

interface GitFileEntry {
  path: string;
  originalPath?: string;
  status: string;
}

// Before every command the widget runs. A repo's own .git/config can name a
// program for git to run (core.fsmonitor runs on every status, and the widget
// polls status): a cloned or extracted repo must not run code by being looked
// at. Literal pathspecs: a file named `*` or `:(glob)**` must mean that file
// when discarded or staged, not every file it matches.
const GIT_SAFE_ARGS = ["-c", "core.fsmonitor=false", "--literal-pathspecs"];

async function gitRun(
  args: string[],
  cwd: string,
  opts?: { env?: NodeJS.ProcessEnv; timeoutMs?: number },
): Promise<string> {
  const { stdout } = await execFileAsync("git", [...GIT_SAFE_ARGS, ...args], {
    cwd,
    maxBuffer: 10 * 1024 * 1024,
    ...(opts?.env ? { env: { ...process.env, ...opts.env } } : {}),
    ...(opts?.timeoutMs ? { timeout: opts.timeoutMs } : {}),
  });
  return stdout;
}

// Network git commands must never sit waiting for a username/password prompt
// (the auto-fetch loop would silently hang a subprocess every cycle).
const GIT_NO_PROMPT_ENV = { GIT_TERMINAL_PROMPT: "0" };

// execFile errors read "Command failed: git pull ...\n<full stderr>" — surface
// just git's first meaningful stderr line to the widget instead.
function toGitError(err: unknown): Error {
  const stderr = (err as { stderr?: string }).stderr;
  const line = stderr
    ?.split("\n")
    .map((l) => l.trim())
    .find(Boolean);
  if (!line) return err instanceof Error ? err : new Error(String(err));
  return new Error(line.replace(/^(error|fatal):\s*/, ""));
}

// Raw-byte variant for image previews — gitRun's string stdout is decoded as
// utf8, which corrupts binary content.
async function gitRunBuffer(args: string[], cwd: string): Promise<Buffer> {
  const { stdout } = await execFileAsync("git", [...GIT_SAFE_ARGS, ...args], {
    cwd,
    maxBuffer: 10 * 1024 * 1024,
    encoding: "buffer",
  });
  return stdout;
}

function parsePorcelain(output: string): {
  staged: GitFileEntry[];
  unstaged: GitFileEntry[];
  untracked: GitFileEntry[];
  conflicted: GitFileEntry[];
} {
  if (!output)
    return { staged: [], unstaged: [], untracked: [], conflicted: [] };
  const parts = output.split("\0");
  const staged: GitFileEntry[] = [];
  const unstaged: GitFileEntry[] = [];
  const untracked: GitFileEntry[] = [];
  const conflicted: GitFileEntry[] = [];
  let i = 0;
  while (i < parts.length) {
    const entry = parts[i++];
    if (!entry || entry.length < 3) continue;
    const x = entry[0];
    const y = entry[1];
    const filePath = entry.slice(3);
    let originalPath: string | undefined;
    if (x === "R" || x === "C" || y === "R" || y === "C") {
      originalPath = parts[i++];
    }
    if (x === "?" && y === "?") {
      untracked.push({ path: filePath, status: "?" });
      continue;
    }
    // Unmerged entries (porcelain XY: DD, AU, UD, UA, DU, AA, UU) — a file in
    // conflict must not also show up as staged/unstaged.
    if (
      x === "U" ||
      y === "U" ||
      (x === "A" && y === "A") ||
      (x === "D" && y === "D")
    ) {
      conflicted.push({ path: filePath, status: "U" });
      continue;
    }
    if (x !== " " && x !== "?") {
      staged.push({ path: filePath, originalPath, status: x });
    }
    if (y !== " " && y !== "?") {
      unstaged.push({ path: filePath, status: y });
    }
  }
  return { staged, unstaged, untracked, conflicted };
}

// ─── diagnostics log ────────────────────────────────────────────────────────
// There was no logging anywhere in the main process, so a freeze (e.g. the
// browser widget hanging after extended video playback) left zero forensic
// trail. This appends timestamped crash/hang/memory diagnostics to a file so
// the next occurrence can actually be diagnosed.
let logFilePath = "";
const LOG_ROTATE_BYTES = 5 * 1024 * 1024;
// Rendered as one <pre> in the Logs dialog — a multi-MB string sent over IPC
// and dropped into the DOM in one node has crashed the renderer before (a
// persistent renderer console error repeating every poll interval grew a
// single session's log to 19MB, since rotation used to only run at startup).
const MAX_LOG_READ_BYTES = 2 * 1024 * 1024;

// A condition that logs the same line every few seconds for a whole session
// (e.g. a backend request failing on every poll) must not grow the file
// without bound — collapse runs of the exact same message into one summary.
let lastLogLine = "";
let lastLogRepeatCount = 0;

function rotateLogIfNeeded(): void {
  try {
    if (fs.statSync(logFilePath).size > LOG_ROTATE_BYTES) {
      fs.renameSync(logFilePath, `${logFilePath}.old`);
    }
  } catch {
    // no log file yet
  }
}

function writeLogLine(line: string): void {
  const entry = `[${new Date().toISOString()}] ${line}\n`;
  // Sync so a fatal error is guaranteed to be on disk before the process can
  // exit (see the uncaughtException handler below).
  try {
    fs.appendFileSync(logFilePath, entry);
    rotateLogIfNeeded();
  } catch {
    // best-effort logging only
  }
  if (!app.isPackaged) console.log(entry.trimEnd());
}

function appendLog(line: string): void {
  if (!logFilePath) return;
  if (line === lastLogLine) {
    lastLogRepeatCount++;
    return;
  }
  if (lastLogRepeatCount > 0) {
    writeLogLine(
      `(previous line repeated ${lastLogRepeatCount} more time${lastLogRepeatCount === 1 ? "" : "s"})`,
    );
  }
  lastLogLine = line;
  lastLogRepeatCount = 0;
  writeLogLine(line);
}

function initLogging(): void {
  const logDir = app.getPath("logs");
  fs.mkdirSync(logDir, { recursive: true });
  logFilePath = path.join(logDir, "main.log");
  rotateLogIfNeeded();
  appendLog(
    `app ready — version ${app.getVersion()}, platform ${process.platform}`,
  );

  // Without a listener, Node's default behavior is to crash the process on an
  // uncaught exception — log first, then exit the same way, rather than
  // silently swallowing it and limping on in a possibly-corrupt state.
  process.on("uncaughtException", (err) => {
    appendLog(`uncaughtException: ${err.stack ?? err}`);
    Sentry.captureException(err);
    // Sentry's transport is async, so give it a chance to flush before the
    // process exits — captureException alone doesn't guarantee delivery.
    void Sentry.flush(2000).finally(() => app.exit(1));
  });
  setIpcErrorReporter((channel, err) => {
    appendLog(
      `ipc "${channel}" listener threw: ${(err as Error)?.stack ?? err}`,
    );
    Sentry.captureException(err);
  });
  process.on("unhandledRejection", (reason) => {
    appendLog(`unhandledRejection: ${reason}`);
    Sentry.captureException(reason);
  });

  // Fires for any renderer (host window or a <webview> guest) that crashes,
  // gets OOM-killed, or is killed — the reason field is the key diagnostic.
  app.on("render-process-gone", (_event, webContents, details) => {
    appendLog(
      `render-process-gone type=${webContents.getType()} url=${webContents.getURL()} ` +
        `reason=${details.reason} exitCode=${details.exitCode}`,
    );
  });

  // Covers the GPU process specifically — video playback is GPU-decode heavy,
  // and a GPU process crash/restart loop is a common cause of an apparent freeze.
  app.on("child-process-gone", (_event, details) => {
    appendLog(
      `child-process-gone type=${details.type} name=${details.name ?? ""} ` +
        `reason=${details.reason} exitCode=${details.exitCode}`,
    );
  });

  // Periodic memory snapshot so a slow leak building up to a freeze shows up
  // in the log even when nothing actually crashes. pid is included so a
  // climbing process can be cross-referenced against the "webview pid=" line
  // logged once a given <webview> guest has navigated.
  setInterval(
    () => {
      const summary = app
        .getAppMetrics()
        .map(
          (m) =>
            `${m.type}${m.name ? `:${m.name}` : ""}#${m.pid}=${Math.round((m.memory?.workingSetSize ?? 0) / 1024)}MB`,
        )
        .join(" ");
      appendLog(`memory ${summary}`);
    },
    2 * 60 * 1000,
  ).unref();
}

const WEB_DIR = path.join(__dirname, "../../web/dist/client");

// Must be called before app.whenReady()
protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    privileges: {
      standard: true,
      secure: true,
      allowServiceWorkers: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
  {
    scheme: "vault",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
    },
  },
]);

// ─── auth cache ───────────────────────────────────────────────────────────────
let authCache: Record<string, string> = {};
let authCachePath = "";
let authCacheReady: Promise<void> = Promise.resolve();
// Writes run one at a time, so an older cache can't land after a newer one.
let authCacheWrites: Promise<void> = Promise.resolve();

async function loadAuthCache(): Promise<void> {
  if (!authCachePath || !(await isRealEncryptionAvailable())) return;
  if (!fs.existsSync(authCachePath)) return;
  let shouldReEncrypt = false;
  try {
    const decrypted = await safeStorage.decryptStringAsync(
      fs.readFileSync(authCachePath),
    );
    authCache = JSON.parse(decrypted.result) as Record<string, string>;
    shouldReEncrypt = decrypted.shouldReEncrypt;
  } catch {
    authCache = {};
    return;
  }
  // Re-encrypting with the newer key is best effort; the cache already loaded.
  if (shouldReEncrypt)
    await saveAuthCache().catch((err: Error) =>
      appendLog(`auth cache re-encrypt failed: ${err.message}`),
    );
}

function saveAuthCache(): Promise<void> {
  const snapshot = JSON.stringify(authCache);
  authCacheWrites = authCacheWrites
    .catch(() => {})
    .then(() => writeAuthCache(snapshot));
  return authCacheWrites;
}

async function writeAuthCache(plainText: string): Promise<void> {
  if (!authCachePath || !(await isRealEncryptionAvailable())) return;
  const encrypted = await safeStorage.encryptStringAsync(plainText);
  // tmp + rename so a crash mid-write can't leave a truncated cache behind.
  const tmp = `${authCachePath}.tmp`;
  try {
    fs.writeFileSync(tmp, encrypted, { mode: 0o600 });
    fs.renameSync(tmp, authCachePath);
    fs.chmodSync(authCachePath, 0o600);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

// ─── device identity ────────────────────────────────────────────────────────
// A project's local path/ssh_host resolve per-device on the backend (see
// api/projects/service.py) — this id is what tells the backend "this device"
// on every request, sent as the X-Device-Id header. Persisted outside the
// encrypted auth cache since it isn't a secret and must survive logout.
interface DeviceInfo {
  key: string;
  name: string;
}

let deviceInfo: DeviceInfo | null = null;

function loadOrCreateDeviceInfo(): DeviceInfo {
  const devicePath = path.join(app.getPath("userData"), "device.json");
  try {
    const existing = JSON.parse(
      fs.readFileSync(devicePath, "utf8"),
    ) as DeviceInfo;
    if (existing.key) return existing;
  } catch {
    // No file yet, or it's corrupt — fall through and create a fresh one.
  }
  const info: DeviceInfo = { key: crypto.randomUUID(), name: os.hostname() };
  fs.writeFileSync(devicePath, JSON.stringify(info));
  return info;
}

interface PtySession {
  /** Distinguishes a respawn under the same id from the PTY it replaced. */
  generation: number;
  /** null while the spawn is still resolving the child environment. */
  pty: pty.IPty | null;
  output: OutputCoalescer;
  /** What `claude` was started with, when that's what runs in it. */
  claudeArgs: readonly string[] | null;
}

const ptySessions = new Map<string, PtySession>();
let ptyGeneration = 0;

function killPtySession(sessionId: string): void {
  const session = ptySessions.get(sessionId);
  if (!session) return;
  ptySessions.delete(sessionId);
  session.output.discard();
  session.pty?.kill();
}

// macOS GUI apps inherit launchd's minimal environment (PATH is just
// /usr/bin:/bin:/usr/sbin:/sbin), not the user's shell environment — so
// anything installed via Homebrew/nvm/npm -g (claude, codex, grok, ...) is
// invisible both to pty.spawn's binary lookup and inside the shells it
// starts. Resolve the user's real PATH once by asking their login shell,
// the same way VS Code and other Electron terminal hosts do. The printf
// markers make parsing immune to rc files that print banners.
let shellPathPromise: Promise<string | null> | null = null;
function resolveShellPath(): Promise<string | null> {
  if (process.platform !== "darwin") return Promise.resolve(null);
  shellPathPromise ??= (async () => {
    const shell = process.env.SHELL ?? "/bin/zsh";
    try {
      const { stdout } = await execFileAsync(
        shell,
        ["-i", "-l", "-c", 'printf "__BSL_PATH__%s__BSL_PATH__" "$PATH"'],
        { timeout: 5000 },
      );
      const path = /__BSL_PATH__(.*)__BSL_PATH__/s.exec(stdout)?.[1];
      if (!path) throw new Error("no PATH marker in shell output");
      return path;
    } catch (err) {
      appendLog(
        `login-shell PATH resolution failed (${shell}): ${(err as Error).message}`,
      );
      return null;
    }
  })();
  return shellPathPromise;
}

async function childProcessEnv(): Promise<NodeJS.ProcessEnv> {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  // Set when Bessel itself was started from a Claude Code session (dev);
  // the claude CLI would otherwise treat its children as nested sessions.
  delete env.CLAUDECODE;
  delete env.CLAUDE_CODE_ENTRYPOINT;

  const shellPath = await resolveShellPath();
  if (shellPath) {
    env.PATH = shellPath;
  } else if (process.platform === "darwin") {
    // Resolution failed (exotic shell, slow rc files) — at least cover
    // the standard Homebrew locations rather than launchd's bare PATH.
    env.PATH = `${env.PATH}:/opt/homebrew/bin:/usr/local/bin`;
  }
  return env;
}

// Widgets persist a `claude --session-id <uuid>` across app restarts and
// reconnect with `--resume <uuid>` — but that id is captured as soon as the
// widget opens, before the CLI has necessarily written anything under
// `~/.claude/projects/<encoded-cwd>/`. If the app restarts before a single
// message was sent, that transcript file never existed and `--resume` would
// hard-fail ("No conversation found"), permanently stranding the widget on a
// dead session id. Downgrading to `--session-id` (same id, fresh start) when
// the file is missing makes that self-healing instead. The transcript may sit
// under one of the project's worktrees, if the session moved into one.
function downgradeStaleClaudeResume(args: string[], cwd: string): void {
  const resumeIdx = args.indexOf("--resume");
  if (resumeIdx === -1) return;
  const sessionId = args[resumeIdx + 1];
  if (!isSessionId(sessionId)) return;
  if (!transcriptExists(cwd, sessionId)) {
    args[resumeIdx] = "--session-id";
  }
}

// Auth0's hosted login page (VITE_AUTH0_DOMAIN in apps/web/.env) is where the
// window navigates during loginWithRedirect() before coming back to app://localhost.
// "Continue with Google" hops it on to accounts.google.com and back to Auth0.
// Kept separate from TRUSTED_ORIGINS: IPC handlers must never trust these origins,
// but the window still needs permission to navigate there and back.
const NAVIGATION_ALLOWED_ORIGINS = new Set([
  ...TRUSTED_ORIGINS,
  "https://metronapp.us.auth0.com",
  "https://accounts.google.com",
]);

// ─── OAuth loopback callback server ────────────────────────────────────────────
// Google blocks its own login page ("This browser or app may not be secure")
// when it's navigated inside an embedded webview like an Electron BrowserWindow
// — it detects this by more than the User-Agent string (Electron never sends
// the Sec-CH-UA client hints a real Chrome does, no matter what the UA string
// claims), so there's no header to spoof our way out of it. The fix Google
// documents for native/desktop apps is to run the whole OAuth flow in the
// system's real default browser and receive the redirect back via a local
// loopback server (RFC 8252) — see providers/auth.tsx on the web side, which
// opens loginWithRedirect() via shell.openExternal instead of navigating here.
//
// The server is opened on demand, right before a login attempt, rather than
// held open for the app's whole lifetime. Ideally it would also bind an
// OS-assigned ephemeral port instead of a fixed one (RFC 8252's recommended
// approach for native apps) — but Auth0 only allows wildcard placeholders in
// a callback URL's subdomain/domain, not its port, so a per-attempt random
// port can never be allow-listed. Fall back to one fixed port per build
// variant instead: that's still enough to fix the actual bug, since the only
// way two instances fight over the same port is a packaged build and
// `pnpm dev` running at once (two copies of the *same* variant already can't
// run concurrently — see requestSingleInstanceLock() above). Both ports must
// be in the Auth0 application's Allowed Callback URLs; apps/web/src/providers
// /auth.tsx asks main for the port via `auth:start-login` before calling
// loginWithRedirect() rather than hardcoding it on the renderer side too.
const AUTH_CALLBACK_PORT = app.isPackaged ? 41823 : 41824;
const AUTH_CALLBACK_PATH = "/callback";
const AUTH_CALLBACK_TIMEOUT_MS = 5 * 60 * 1000;

let authCallbackServer: http.Server | null = null;
// The `state` of the login this window just sent to the browser: only a
// callback carrying it ends the attempt (see isLoginAnswer).
let expectedAuthState: string | null = null;

function startAuthLogin(): Promise<number> {
  // A stale, abandoned attempt (user closed the login tab and tried again)
  // shouldn't keep its port bound.
  authCallbackServer?.close();

  const server = http.createServer((req, res) => {
    let url: URL;
    try {
      url = new URL(req.url ?? "/", `http://127.0.0.1:${AUTH_CALLBACK_PORT}`);
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (url.pathname !== AUTH_CALLBACK_PATH) {
      res.writeHead(404).end();
      return;
    }
    // Anything else on this path (a stray request, a prefetch) must not end
    // the attempt. Auth0 reports a denied or failed login with `error` +
    // `state` instead of `code`, which the renderer still needs to see.
    const { searchParams } = url;
    if (!isLoginAnswer(searchParams, expectedAuthState)) {
      res.writeHead(400).end();
      return;
    }
    broadcast(
      "auth:callback",
      `http://127.0.0.1:${AUTH_CALLBACK_PORT}${req.url}`,
    );
    res.writeHead(200, { "content-type": "text/html" });
    res.end(
      "<!doctype html><meta charset=utf-8><title>Bessel</title>" +
        "<body style='display:flex;align-items:center;justify-content:center;height:100vh;margin:0;" +
        "background:#0a0a0a;color:#ffffff88;font:14px system-ui,sans-serif'>" +
        "Signed in — you can close this tab and return to Bessel.</body>",
    );
    const win = getMainWindow();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
    server.close();
  });
  authCallbackServer = server;
  server.on("close", () => {
    if (authCallbackServer === server) authCallbackServer = null;
  });
  server.on("error", (err) =>
    appendLog(
      `auth callback server failed to start: ${(err as Error).message}`,
    ),
  );
  // Covers an attempt the user never finishes (closes the browser tab, etc.)
  // — without this the port would stay bound until the app quits.
  setTimeout(() => server.close(), AUTH_CALLBACK_TIMEOUT_MS).unref();

  return new Promise((resolve, reject) => {
    server.once("listening", () => resolve(AUTH_CALLBACK_PORT));
    server.once("error", reject);
    server.listen(AUTH_CALLBACK_PORT, "127.0.0.1");
  });
}

// ─── browser widget ───────────────────────────────────────────────────────────
// Shared by every browser-widget <webview> instance so logging into a site once
// (YouTube, Twitch, ...) carries over to every widget and survives app restarts.
const BROWSER_PARTITION = "persist:browser";
const YOUTUBE_EMBED_REFERRER = "https://getbessel.com/";

// Electron's default UA appends " Bessel/<version> Electron/<version>", which
// trips Google's "this browser or app may not be secure" block on login. Strip
// those tokens so the guest session presents as plain Chromium.
function chromeUserAgent(ses: Electron.Session): string {
  return ses
    .getUserAgent()
    .split(" ")
    .filter(
      (token) =>
        !token.startsWith("Electron/") && !token.startsWith(`${app.name}/`),
    )
    .join(" ");
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    title: "Bessel",
    // Hides the native gray title bar on mac while keeping the traffic lights,
    // which CanvasTopBar reserves left inset space for (MAC_TRAFFIC_LIGHT_INSET).
    // frame:false would drop the traffic lights entirely, which we still want.
    // Windows/Linux keep their native frame — no custom drag region needed there.
    ...(process.platform === "darwin"
      ? {
          titleBarStyle: "hidden" as const,
          trafficLightPosition: { x: 16, y: 12 },
        }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
    },
  });

  // Pin the browser widget's <webview> guest to its own isolated partition and
  // strip out anything (preload, node integration) it wasn't given explicitly —
  // defense-in-depth against a compromised renderer requesting a different guest.
  win.webContents.on("will-attach-webview", (event, webPreferences, params) => {
    if (params.partition !== BROWSER_PARTITION) {
      event.preventDefault();
      return;
    }
    webPreferences.nodeIntegration = false;
    webPreferences.nodeIntegrationInSubFrames = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    delete webPreferences.preload;
  });

  win.webContents.on("unresponsive", () =>
    appendLog("host window unresponsive"),
  );
  win.webContents.on("responsive", () =>
    appendLog("host window responsive again"),
  );

  // Surfaces the React app's own console.error/warn (e.g. the ErrorBoundary
  // catch) into the same forensic log as everything else, instead of it only
  // ever reaching devtools and vanishing when the window is closed.
  win.webContents.on("console-message", (event) => {
    const { level, message, lineNumber, sourceId } = event;
    if (level === "error" || level === "warning") {
      appendLog(
        `renderer console[${level}] ${sourceId}:${lineNumber} ${message}`,
      );
    }
  });

  win.webContents.on("before-input-event", (_, input) => {
    if (
      input.type === "keyDown" &&
      input.shift &&
      (input.control || input.meta) &&
      input.key.toLowerCase() === "i"
    ) {
      win.webContents.toggleDevTools();
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://") || url.startsWith("http://"))
      shell.openExternal(url);
    return { action: "deny" };
  });

  const guardNavigation = (event: Electron.Event, url: string) => {
    try {
      const parsed = new URL(url);
      if (!NAVIGATION_ALLOWED_ORIGINS.has(`${parsed.protocol}//${parsed.host}`))
        event.preventDefault();
    } catch {
      event.preventDefault();
    }
  };
  win.webContents.on("will-navigate", guardNavigation);
  win.webContents.on("will-redirect", guardNavigation);
  // A reloaded page opens its terminals anew under ids of their own, so nothing would show or end the old ones.
  win.webContents.on("did-navigate", () => {
    for (const sessionId of [...ptySessions.keys()]) killPtySession(sessionId);
  });

  setMainWindow(win);

  confirmCloseWithClaudeSessions(win);

  if (!app.isPackaged) {
    win.loadURL("http://localhost:3001");
  } else {
    win.loadURL("app://localhost");
  }
}

// Updates download while the app runs, so one restart installs them.
const UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000;
let downloadedUpdate: string | null = null;

function checkForUpdates(): void {
  if (downloadedUpdate) return;
  autoUpdater
    .checkForUpdates()
    .catch((err: Error) => appendLog(`update check failed: ${err.message}`));
}

function installUpdate(): void {
  skipCloseConfirmation();
  // The updater starts the new version while this one is still quitting; a
  // held single-instance lock would make it exit at once.
  app.releaseSingleInstanceLock();
  autoUpdater.quitAndInstall(false, true);
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  initLogging();

  if (app.isPackaged) {
    autoUpdater.on("update-downloaded", (info: { version: string }) => {
      downloadedUpdate = info.version;
      broadcast("app:update-ready", info.version);
    });
    checkForUpdates();
    setInterval(checkForUpdates, UPDATE_CHECK_INTERVAL_MS);
  }

  authCachePath = path.join(app.getPath("userData"), "auth-cache.bin");
  authCacheReady = loadAuthCache();
  deviceInfo = loadOrCreateDeviceInfo();
  // Warm the macOS login-shell PATH lookup so the first terminal spawn
  // doesn't stall on it (rc-heavy shells can take a second to start).
  void resolveShellPath();

  // Same UA fix as the browser widget below, applied to the default session so
  // the main window's Auth0/Google login (createWindow) isn't blocked too.
  session.defaultSession.setUserAgent(chromeUserAgent(session.defaultSession));
  // Electron grants every permission unless told otherwise, without asking.
  // The app itself keeps what it uses (notifications, the clipboard); any
  // other page this session shows (the login sites it may still navigate to)
  // gets nothing.
  session.defaultSession.setPermissionRequestHandler(
    (_contents, _permission, callback, details) => {
      callback(isTrustedUrl(details.requestingUrl));
    },
  );
  session.defaultSession.setPermissionCheckHandler(
    (_contents, _permission, requestingOrigin) =>
      isTrustedUrl(requestingOrigin),
  );

  const browserSession = session.fromPartition(BROWSER_PARTITION);
  browserSession.setUserAgent(chromeUserAgent(browserSession));
  // A top-level YouTube embed in a desktop WebView has no natural embedding
  // document, so Chromium sends no Referer and YouTube rejects it with player
  // error 153. Identify Bessel on embed-page requests as required by YouTube;
  // keep the override scoped so normal browser traffic is untouched.
  browserSession.webRequest.onBeforeSendHeaders(
    {
      urls: [
        "https://www.youtube.com/embed/*",
        "https://www.youtube-nocookie.com/embed/*",
      ],
    },
    (details, callback) => {
      callback({
        requestHeaders: {
          ...details.requestHeaders,
          Referer: YOUTUBE_EMBED_REFERRER,
        },
      });
    },
  );
  // Fullscreen (video player) is the only permission a browser widget guest
  // gets. Never camera or microphone: Electron asks nobody, so any page or ad
  // frame in the widget could record silently.
  browserSession.setPermissionRequestHandler(
    (_contents, permission, callback) => {
      callback(permission === "fullscreen");
    },
  );
  browserSession.setPermissionCheckHandler(
    (_contents, permission) =>
      permission === "fullscreen" || permission === "clipboard-sanitized-write",
  );

  app.on("web-contents-created", (_event, contents) => {
    if (contents.getType() !== "webview") return;

    // OAuth login (Google, Twitch, ...) opens via window.open(); let it through
    // as a real popup window so it shares the guest's session/cookies, instead
    // of swallowing the click and leaving login looking broken.
    contents.setWindowOpenHandler(({ url }) => {
      if (!url.startsWith("http://") && !url.startsWith("https://"))
        return { action: "deny" };
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
      };
    });

    // <webview> HTML5 fullscreen (a video player's fullscreen button) requests
    // fullscreen on the guest, which doesn't automatically propagate to the host
    // window — bridge it manually or the fullscreen button silently does nothing.
    contents.on("enter-html-full-screen", () => {
      if (contents.hostWebContents)
        BrowserWindow.fromWebContents(contents.hostWebContents)?.setFullScreen(
          true,
        );
    });
    contents.on("leave-html-full-screen", () => {
      if (contents.hostWebContents)
        BrowserWindow.fromWebContents(contents.hostWebContents)?.setFullScreen(
          false,
        );
    });

    // Tracked separately rather than calling contents.getURL() from the
    // "destroyed" handler, where the contents may already be torn down.
    let lastUrl = contents.getURL();
    // The guest's OS process only exists once it has actually navigated, so
    // this is logged here (not at creation) and cross-referenced against the
    // pids in the periodic "memory" line to tie a climbing process to a URL.
    contents.on("did-navigate", (_e, url) => {
      lastUrl = url;
      appendLog(
        `webview pid=${contents.getOSProcessId()} navigated to url=${lastUrl}`,
      );
    });
    contents.on("did-navigate-in-page", (_e, url) => {
      lastUrl = url;
    });

    appendLog(`webview created url=${lastUrl}`);
    contents.on("unresponsive", () =>
      appendLog(`webview unresponsive url=${lastUrl}`),
    );
    contents.on("responsive", () =>
      appendLog(`webview responsive again url=${lastUrl}`),
    );
    contents.on("destroyed", () =>
      appendLog(`webview destroyed url=${lastUrl}`),
    );
    // Surfaces guest-page JS errors/warnings (e.g. a video decode or WebGL
    // context-lost error) that might otherwise vanish along with the freeze.
    contents.on("console-message", (event) => {
      const { level, message } = event;
      if (level === "error" || level === "warning") {
        appendLog(`webview console[${level}] url=${lastUrl} ${message}`);
      }
    });
  });

  ipcHandle("auth:get", async (_, key: string): Promise<string | null> => {
    await authCacheReady;
    return authCache[key] ?? null;
  });
  ipcHandle(
    "auth:set",
    async (_, key: string, value: string): Promise<void> => {
      await authCacheReady;
      authCache[key] = value;
      await saveAuthCache();
    },
  );
  ipcHandle("auth:remove", async (_, key: string): Promise<void> => {
    await authCacheReady;
    delete authCache[key];
    await saveAuthCache();
  });
  ipcHandle("auth:all-keys", async (): Promise<string[]> => {
    await authCacheReady;
    return Object.keys(authCache);
  });
  ipcHandle("auth:start-login", (): Promise<number> => startAuthLogin());

  ipcOn("close-window", (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close();
  });

  ipcHandle("shell:open-external", (_, url: string) => {
    if (!url.startsWith("https://") && !url.startsWith("http://")) {
      throw new Error("Only http(s) URLs may be opened externally");
    }
    expectedAuthState =
      loopbackAuthState(url, AUTH_CALLBACK_PORT) ?? expectedAuthState;
    return shell.openExternal(url);
  });

  ipcHandle("app:version", () => app.getVersion());

  ipcHandle("device:get-info", (): DeviceInfo => deviceInfo!);

  ipcHandle("app:update-ready", () => downloadedUpdate);

  ipcHandle("app:install-update", () => {
    if (downloadedUpdate) installUpdate();
  });

  ipcHandle("app:check-update", () => {
    if (!app.isPackaged) return Promise.resolve({ status: "dev" });
    if (downloadedUpdate)
      return Promise.resolve({ status: "ready", version: downloadedUpdate });
    return new Promise((resolve) => {
      const cleanup = () => {
        autoUpdater.removeListener("update-available", onAvailable);
        autoUpdater.removeListener("update-not-available", onNotAvailable);
        autoUpdater.removeListener("error", onError);
      };
      const onAvailable = (info: { version: string }) => {
        cleanup();
        resolve({ status: "available", version: info.version });
      };
      const onNotAvailable = () => {
        cleanup();
        resolve({ status: "up-to-date" });
      };
      const onError = (err: Error) => {
        cleanup();
        resolve({ status: "error", message: err.message });
      };
      autoUpdater.once("update-available", onAvailable);
      autoUpdater.once("update-not-available", onNotAvailable);
      autoUpdater.once("error", onError);
      autoUpdater.checkForUpdates().catch(onError);
    });
  });

  ipcHandle("logs:read", (): string => {
    const paths = [`${logFilePath}.old`, logFilePath];
    const combined = paths
      .filter((p) => p && fs.existsSync(p))
      .map((p) => {
        try {
          return fs.readFileSync(p, "utf8");
        } catch {
          return "";
        }
      })
      .join("");
    if (combined.length <= MAX_LOG_READ_BYTES) return combined;
    // Keep only the most recent bytes, starting at a line boundary — an
    // oversized on-disk log (a stale file from before in-session rotation
    // existed, or one that grew between rotation checks) must never be
    // shipped to the renderer whole.
    const tail = combined.slice(-MAX_LOG_READ_BYTES);
    const firstNewline = tail.indexOf("\n");
    const body = firstNewline === -1 ? tail : tail.slice(firstNewline + 1);
    return `…(log truncated to the most recent ${MAX_LOG_READ_BYTES / (1024 * 1024)}MB)…\n${body}`;
  });

  ipcHandle("logs:reveal", () => {
    if (logFilePath) shell.showItemInFolder(logFilePath);
  });

  ipcHandle("dialog:select-folder", async (event, purpose?: unknown) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = {
      properties: ["openDirectory"],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    const selected = result.canceled ? null : (result.filePaths[0] ?? null);
    // The same dialog backs project pickers; only a pick made for a vault
    // grants vault access to the folder.
    if (selected && purpose === "vault") approveVaultRoot(selected);
    return selected;
  });

  ipcHandle("ssh:hosts", () => ({
    hosts: listConfiguredHosts(),
    configExists: fs.existsSync(sshConfigPath()),
  }));

  ipcHandle("ssh:open-config", async () => {
    const error = await shell.openPath(sshConfigPath());
    if (error) throw new Error(error);
  });

  ipcHandle("ssh:list-dir", async (_, host: string, dirPath: string) => {
    assertSshHost(host);
    const cdArg = remoteCdArg(dirPath?.trim() ? dirPath.trim() : "~");
    // Sentinel markers isolate our output from anything a remote rc file prints.
    const remote = `cd ${cdArg} && printf '\\n@@CWD@@\\n' && pwd && printf '@@DIRS@@\\n' && ls -1Ap`;
    const { stdout } = await sshRun(host, remote);
    const cwdTag = "@@CWD@@\n";
    const dirsTag = "@@DIRS@@\n";
    const cwdAt = stdout.indexOf(cwdTag);
    const dirsAt = stdout.indexOf(dirsTag, cwdAt);
    if (cwdAt === -1 || dirsAt === -1)
      throw new Error("Unexpected response from remote host.");
    const cwd = stdout.slice(cwdAt + cwdTag.length, dirsAt).trim();
    const dirs = stdout
      .slice(dirsAt + dirsTag.length)
      .split("\n")
      .filter((line) => line.endsWith("/"))
      .map((line) => line.slice(0, -1))
      .filter((name) => name && name !== "." && name !== "..")
      .sort((a, b) => a.localeCompare(b));
    return { cwd, dirs };
  });

  ipcHandle(
    "ssh:mkdir",
    async (_, host: string, parent: string, name: string) => {
      assertSshHost(host);
      if (typeof parent !== "string" || !parent.startsWith("/"))
        throw new Error("Parent folder must be an absolute path");
      if (typeof name !== "string" || !isValidFolderName(name.trim()))
        throw new Error("That isn't a valid folder name");
      const target = path.posix.join(parent, name.trim());
      await sshRun(host, `mkdir -- ${shQuote(target)}`);
      return target;
    },
  );

  ipcHandle(
    "terminal:spawn",
    async (
      _,
      sessionId: string,
      cols: number,
      rows: number,
      config: { command: string; args: string[]; cwd?: string },
    ): Promise<number | undefined> => {
      if (typeof sessionId !== "string" || !sessionId)
        throw new Error("Invalid terminal session id");
      if (config.command === "ssh") assertSshDestination(config.args);
      const size = terminalSize(cols, rows) ?? { cols: 80, rows: 24 };
      const existing = ptySessions.get(sessionId);
      if (existing) return existing.generation;

      // Reserved before the first await so a concurrent spawn for the same id
      // sees it, and a kill during the await can cancel this spawn.
      const generation = ++ptyGeneration;
      const session: PtySession = {
        generation,
        pty: null,
        output: new OutputCoalescer((data) =>
          broadcast("terminal:data", sessionId, data, generation),
        ),
        claudeArgs: config.command === "claude" ? config.args : null,
      };
      ptySessions.set(sessionId, session);

      let env: NodeJS.ProcessEnv;
      try {
        env = await childProcessEnv();
      } catch (err) {
        if (ptySessions.get(sessionId) === session)
          ptySessions.delete(sessionId);
        throw err;
      }
      if (ptySessions.get(sessionId) !== session) return undefined;

      const isDefaultShell = config.command === "default-shell";
      const command = isDefaultShell
        ? (env.SHELL ?? "/bin/bash")
        : config.command;
      // macOS terminal emulators start login shells — .zprofile (where
      // Homebrew puts its PATH setup) is only sourced with -l.
      const args =
        isDefaultShell && process.platform === "darwin"
          ? ["-l", ...config.args]
          : config.args;
      if (config.command === "claude") {
        downgradeStaleClaudeResume(
          args,
          config.cwd ?? env.HOME ?? process.cwd(),
        );
      }

      let p: pty.IPty;
      try {
        p = pty.spawn(command, args, {
          name: "xterm-256color",
          cols: size.cols,
          rows: size.rows,
          cwd: config.cwd ?? env.HOME ?? process.cwd(),
          env,
        });
      } catch (err) {
        ptySessions.delete(sessionId);
        appendLog(
          `terminal spawn failed command=${command} cwd=${config.cwd ?? ""} ` +
            `PATH=${env.PATH}: ${(err as Error).message}`,
        );
        throw new Error(
          `Could not launch "${command}": ${(err as Error).message}`,
        );
      }

      session.pty = p;

      p.onData((data) => {
        if (ptySessions.get(sessionId) === session) session.output.push(data);
      });

      p.onExit(({ exitCode }) => {
        // A kill + respawn under the same id has already replaced this entry;
        // its exit must neither remove the new PTY nor reach the new view.
        if (ptySessions.get(sessionId) !== session) return;
        session.output.flush();
        ptySessions.delete(sessionId);
        broadcast("terminal:exit", sessionId, exitCode ?? 0, generation);
      });
      return generation;
    },
  );

  ipcOn("terminal:input", (_, sessionId: string, data: unknown) => {
    if (typeof data !== "string") return;
    const session = ptySessions.get(sessionId);
    if (!session?.pty) return;
    session.pty.write(data);
    if (session.claudeArgs) noteClaudeInput(session.claudeArgs, data);
  });

  ipcOn(
    "terminal:resize",
    (_, sessionId: string, cols: unknown, rows: unknown) => {
      const size = terminalSize(cols, rows);
      if (size) ptySessions.get(sessionId)?.pty?.resize(size.cols, size.rows);
    },
  );

  ipcOn("terminal:kill", (_, sessionId: string) => {
    killPtySession(sessionId);
  });

  ipcHandle("git:status", async (_, repoPath: string) => {
    const branch = (
      await gitRun(["rev-parse", "--abbrev-ref", "HEAD"], repoPath)
    ).trim();
    let ahead = 0;
    let behind = 0;
    try {
      const counts = (
        await gitRun(
          ["rev-list", "--left-right", "--count", "@{upstream}...HEAD"],
          repoPath,
        )
      ).trim();
      const [b, a] = counts.split("\t").map(Number);
      ahead = a ?? 0;
      behind = b ?? 0;
    } catch {
      /* no upstream configured */
    }
    const statusOut = await gitRun(
      ["status", "--porcelain=v1", "-z"],
      repoPath,
    );
    const mergeInProgress = await gitRun(
      ["rev-parse", "-q", "--verify", "MERGE_HEAD"],
      repoPath,
    )
      .then(() => true)
      .catch(() => false);
    return {
      branch,
      ahead,
      behind,
      mergeInProgress,
      ...parsePorcelain(statusOut),
    };
  });

  // Full old/new file content, so the diff viewer can syntax-highlight against
  // complete source rather than just the visible hunk — a hunk-only highlight
  // misreads any multi-line construct (block comment, template literal, JSX)
  // that opens or closes outside the shown context lines.
  const gitShowFile = async (
    repoPath: string,
    ref: string,
    file: string,
  ): Promise<string> => {
    try {
      return await gitRun(["show", `${ref}:${file}`], repoPath);
    } catch {
      return "";
    }
  };

  const assertInsideRepo = (repoPath: string, file: unknown): void => {
    if (typeof repoPath !== "string" || typeof file !== "string" || !file)
      throw new Error("Invalid repository path");
    if (!insideRepo(repoPath, file))
      throw new Error(`Refusing to read path outside repository: ${file}`);
  };

  const readWorkingTreeFile = (repoPath: string, file: string): string => {
    try {
      return fs.readFileSync(path.join(repoPath, file), "utf8");
    } catch {
      return "";
    }
  };

  const gitShowFileBuffer = async (
    repoPath: string,
    ref: string,
    file: string,
  ): Promise<Buffer | null> => {
    try {
      return await gitRunBuffer(["show", `${ref}:${file}`], repoPath);
    } catch {
      return null;
    }
  };

  const readWorkingTreeFileBuffer = (
    repoPath: string,
    file: string,
  ): Buffer | null => {
    try {
      return fs.readFileSync(path.join(repoPath, file));
    } catch {
      return null;
    }
  };

  ipcHandle(
    "git:diff",
    async (
      _,
      repoPath: string,
      file: string,
      staged: boolean,
      untracked: boolean,
    ) => {
      assertInsideRepo(repoPath, file);
      if (isImageFile(file)) {
        const mimeType = MIME_TYPES[path.extname(file).toLowerCase()];
        const toDataUri = (buf: Buffer | null) =>
          buf ? `data:${mimeType};base64,${buf.toString("base64")}` : null;

        let oldBuf: Buffer | null;
        let newBuf: Buffer | null;
        if (untracked) {
          oldBuf = null;
          newBuf = readWorkingTreeFileBuffer(repoPath, file);
        } else if (staged) {
          [oldBuf, newBuf] = await Promise.all([
            gitShowFileBuffer(repoPath, "HEAD", file),
            gitShowFileBuffer(repoPath, "", file), // index (stage 0)
          ]);
        } else {
          oldBuf = await gitShowFileBuffer(repoPath, "", file); // index (stage 0)
          newBuf = readWorkingTreeFileBuffer(repoPath, file);
        }
        return {
          kind: "image" as const,
          oldImage: toDataUri(oldBuf),
          newImage: toDataUri(newBuf),
        };
      }

      if (untracked) {
        const newContent = readWorkingTreeFile(repoPath, file);
        try {
          const diff = await gitRun(
            ["diff", "--no-index", "--", "/dev/null", file],
            repoPath,
          );
          return { kind: "text" as const, diff, oldContent: "", newContent };
        } catch (err: any) {
          if (err.code === 1)
            return {
              kind: "text" as const,
              diff: err.stdout as string,
              oldContent: "",
              newContent,
            };
          throw err;
        }
      }

      const diff = await gitRun(
        staged ? ["diff", "--cached", "--", file] : ["diff", "--", file],
        repoPath,
      );
      if (staged) {
        const [oldContent, newContent] = await Promise.all([
          gitShowFile(repoPath, "HEAD", file),
          gitShowFile(repoPath, "", file), // index (stage 0)
        ]);
        return { kind: "text" as const, diff, oldContent, newContent };
      }
      const oldContent = await gitShowFile(repoPath, "", file); // index (stage 0)
      const newContent = readWorkingTreeFile(repoPath, file);
      return { kind: "text" as const, diff, oldContent, newContent };
    },
  );

  ipcHandle("git:stage", (_, repoPath: string, files: string[]) =>
    gitRun(["add", "--", ...files], repoPath),
  );

  ipcHandle("git:unstage", (_, repoPath: string, files: string[]) =>
    gitRun(["restore", "--staged", "--", ...files], repoPath),
  );

  ipcHandle(
    "git:discard",
    async (
      _,
      repoPath: string,
      trackedFiles: string[],
      untrackedFiles: string[],
    ) => {
      if (trackedFiles.length > 0) {
        await gitRun(["restore", "--", ...trackedFiles], repoPath);
      }
      for (const file of untrackedFiles) {
        const target =
          typeof file === "string" ? insideRepo(repoPath, file) : null;
        if (!target) {
          throw new Error(
            `Refusing to delete path outside repository: ${file}`,
          );
        }
        fs.rmSync(target, { recursive: true, force: true });
      }
    },
  );

  ipcHandle("git:commit", (_, repoPath: string, message: string) =>
    // An empty message completes an in-progress merge with git's prepared
    // MERGE_MSG; outside a merge git rejects the empty message, so this can't
    // create a normal commit without one.
    message.trim()
      ? gitRun(["commit", "-m", message], repoPath)
      : gitRun(["commit", "--no-edit"], repoPath),
  );

  ipcHandle("git:push", (_, repoPath: string) => gitRun(["push"], repoPath));

  ipcHandle("git:fetch", async (_, repoPath: string) => {
    try {
      await gitRun(["fetch", "--prune"], repoPath, {
        env: GIT_NO_PROMPT_ENV,
        timeoutMs: 60_000,
      });
    } catch (err) {
      throw toGitError(err);
    }
  });

  ipcHandle("git:pull", async (_, repoPath: string) => {
    try {
      await gitRun(["pull", "--no-rebase", "--no-edit"], repoPath, {
        env: GIT_NO_PROMPT_ENV,
        timeoutMs: 120_000,
      });
      return { status: "ok" as const };
    } catch (err) {
      // A conflicted merge is an expected outcome, not an error — the widget
      // switches into its resolve-conflicts state.
      const mergeStarted = await gitRun(
        ["rev-parse", "-q", "--verify", "MERGE_HEAD"],
        repoPath,
      )
        .then(() => true)
        .catch(() => false);
      if (mergeStarted) return { status: "conflict" as const };
      throw toGitError(err);
    }
  });

  ipcHandle("git:merge-abort", async (_, repoPath: string) => {
    try {
      await gitRun(["merge", "--abort"], repoPath);
    } catch (err) {
      throw toGitError(err);
    }
  });

  ipcHandle("git:log", async (_, repoPath: string, limit?: unknown) => {
    const count =
      typeof limit === "number" && Number.isFinite(limit)
        ? Math.min(Math.max(Math.trunc(limit), 1), 1000)
        : 30;
    const SEP = "%x1f";
    const out = await gitRun(
      [
        "log",
        `--format=%H${SEP}%h${SEP}%s${SEP}%an${SEP}%ar${SEP}%D`,
        `-${count}`,
      ],
      repoPath,
    );
    return out
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [hash, shortHash, subject, author, date, refs] =
          line.split("\x1f");
        return {
          hash,
          shortHash,
          subject: subject ?? "",
          author: author ?? "",
          date: date ?? "",
          refs: refs?.trim() ?? "",
        };
      });
  });

  registerServiceInstallerHandlers();
  registerWhatsAppHandlers();
  registerRemoteControlHandlers();
  registerClaudeSessionHandlers({
    log: appendLog,
    childEnv: childProcessEnv,
    showWindow: () => {
      const win = getMainWindow();
      if (!win) {
        createWindow();
        return;
      }
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    },
  });
  registerPortsHandlers();
  registerVaultHandlers(appendLog);
  registerAgentUsageHandlers();
  registerAvanzaHandlers();
  registerIosHandlers((host, command) => {
    assertSshHost(host);
    return sshRun(host, command);
  }, appendLog);
  void removeLegacyCollector(appendLog);

  ipcHandle("klarna:signIn", () =>
    signInToKlarna(
      getMainWindow(),
      chromeUserAgent(session.fromPartition(KLARNA_PARTITION)),
    ),
  );

  ipcHandle("spotify:status", async () => getSpotifyStatus());
  ipcHandle("spotify:position", () => getSpotifyPositionMs());

  ipcHandle("spotify:playPause", async () => {
    await spotifyPlayPause();
  });

  ipcHandle("spotify:next", async () => {
    await spotifyNext();
  });

  const INDEX_HTML = path.join(WEB_DIR, "index.html");
  protocol.handle("app", async (request) => {
    try {
      const { pathname } = new URL(request.url);
      let target = INDEX_HTML;
      if (pathname && pathname !== "/" && path.extname(pathname)) {
        const resolved = path.resolve(
          WEB_DIR,
          `.${decodeURIComponent(pathname)}`,
        );
        if (resolved.startsWith(WEB_DIR + path.sep)) target = resolved;
      }
      const response = await serveLocalFile(
        target,
        request.headers.get("range"),
      );
      return target.endsWith(".html")
        ? withContentSecurityPolicy(response, contentSecurityPolicyFor(target))
        : response;
    } catch {
      return withContentSecurityPolicy(
        await serveLocalFile(INDEX_HTML, null),
        contentSecurityPolicyFor(INDEX_HTML),
      );
    }
  });
  registerVaultProtocol(serveLocalFile);

  createWindow();
  startSpotifyWatcher();

  app.on("activate", () => {
    if (!getMainWindow()) {
      createWindow();
      startSpotifyWatcher();
    }
  });
});

// Claude sessions run in Claude's own background service, so this only
// closes terminal views — the sessions themselves keep running.
app.on("window-all-closed", () => {
  for (const sessionId of [...ptySessions.keys()]) killPtySession(sessionId);
  stopSpotifyWatcher();
  if (process.platform !== "darwin") app.quit();
});

const VAULT_WRITE_QUIT_GRACE_MS = 3000;
let vaultWritesSettled = false;

app.on("will-quit", (event) => {
  if (!vaultWritesSettled && hasPendingVaultWrites()) {
    event.preventDefault();
    vaultWritesSettled = true;
    void settleVaultWrites(VAULT_WRITE_QUIT_GRACE_MS).finally(() => app.quit());
    return;
  }
  stopClaudeSessions();
});
