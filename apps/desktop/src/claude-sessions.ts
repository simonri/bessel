import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { app, BrowserWindow, dialog, Notification } from "electron";
import * as pty from "node-pty";
import {
  type ClaudePromptSetting,
  findOriginalPrompt,
  promptArgs,
  promptId,
  readPromptSetting,
  sentPromptId,
  writePromptSetting,
} from "./claude-prompt-core.js";
import { readLastRequest } from "./claude-request-core.js";
import {
  agentStatus,
  appendTail,
  conversationLost,
  findTranscript,
  hasUnsentInput,
  isRunning,
  isSessionId,
  isUntrustedWorkspaceError,
  listConversations,
  parseAgents,
  parseBackgroundedId,
  parseRemoteUrl,
  pruneEnded,
  reconcile,
  saidSince,
  sessionContinuing,
  sessionStatus,
  transcriptExists,
  transcriptHasConversation,
  transcriptPreview,
} from "./claude-sessions-core.js";
import {
  type ClaudeAgentEntry,
  type ClaudeConversation,
  type ClaudeConversationPreview,
  type ClaudePromptChange,
  type ClaudeRequest,
  type ClaudeSessionStatus,
  type ClaudeSessionsSnapshot,
  type ClaudeSessionView,
  CONVERSATION_LOST_ERROR,
  type CreateClaudeSessionInput,
  type ExternalClaudeSession,
  type StoredClaudeSession,
  UNTRUSTED_WORKSPACE_ERROR,
} from "./claude-sessions-types.js";
import { broadcast, ipcHandle } from "./ipc.js";

const POLL_MS = 2_000;
// Nothing of ours is live: only external sessions could change, and those
// don't need a two-second refresh.
const IDLE_POLL_MS = 15_000;
const CLI_TIMEOUT_MS = 30_000;
// A session Bessel just started or woke may take a moment to report as
// running; until then it's "starting", not ended.
const PENDING_GRACE_MS = 30_000;
// A message just sent may not show as Claude working yet.
const INPUT_QUIET_MS = 5_000;
const REMOTE_URL_RETRY_MS = 15_000;
const AGENT_LOOKUP_ATTEMPTS = 10;
const AGENT_LOOKUP_INTERVAL_MS = 300;
const ENDED_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const ENDED_MAX_COUNT = 30;
const MAX_NAME_LENGTH = 100;
const CONVERSATION_LIMIT = 25;
// Only the tail matters (the latest Remote Control URL), and a long-running
// session's log can be large.
const LOGS_TAIL_CHARS = 256 * 1024;
// Sending a message attaches invisibly, waits for the screen to settle,
// pastes, submits and detaches (detaching leaves the session running).
const SEND_SETTLE_MS = 800;
const SEND_ATTACH_TIMEOUT_MS = 15_000;
const SEND_SUBMIT_DELAY_MS = 400;
const SEND_DETACH_DELAY_MS = 1_500;
const MAX_MESSAGE_LENGTH = 100_000;

interface StoreFile {
  sessions: StoredClaudeSession[];
  quitPromptDismissed?: boolean;
}

interface StartedSession {
  bgId: string;
  sessionId: string;
  promptId: string;
}

interface CliResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export interface ClaudeSessionDeps {
  log: (line: string) => void;
  /** Environment for `claude` child processes (PATH fix-ups etc.). */
  childEnv: () => Promise<NodeJS.ProcessEnv>;
  /** Brings the app window to the front, creating it if needed. */
  showWindow: () => void;
}

const promptSettingPath = () =>
  path.join(app.getPath("userData"), "claude-prompt.json");

function nameFor(input: string): string {
  // A leading dash would read as a flag on the claude command line.
  const trimmed = input
    .replace(/\s+/g, " ")
    .replace(/^[\s-]+/, "")
    .trim();
  return (trimmed || "Claude").slice(0, MAX_NAME_LENGTH);
}

function assertDirectory(cwd: unknown): asserts cwd is string {
  if (typeof cwd !== "string" || !path.isAbsolute(cwd))
    throw new Error("Session directory must be an absolute path");
  if (!fs.statSync(cwd, { throwIfNoEntry: false })?.isDirectory())
    throw new Error(`${cwd} is not a directory`);
}

class ClaudeSessionManager {
  private store: StoreFile;
  private agents: ClaudeAgentEntry[] = [];
  private available = true;
  private startupReconciled = false;
  // Whether `claude agents` has been asked at all since launch; before that
  // every session's state is unknown.
  private checked = false;
  private readonly pending = new Map<string, number>();
  private wasRunning = new Set<string>();
  /** Sessions known to have a message in their transcript; it never goes away. */
  private readonly conversed = new Set<string>();
  private readonly lastStatus = new Map<string, ClaudeSessionStatus>();
  private readonly remoteUrlCheckedAt = new Map<string, number>();
  private lastSnapshot = "";
  private readonly reservedNames = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private polling: Promise<void> | null = null;
  private stopped = false;
  private readonly reviving = new Map<string, Promise<void>>();
  private promptSetting: ClaudePromptSetting;
  private readonly promptIds = new Map<string, string>();
  private readonly lastInputAt = new Map<string, number>();

  constructor(
    private readonly storePath: string,
    private readonly deps: ClaudeSessionDeps,
  ) {
    this.promptSetting = readPromptSetting(promptSettingPath());
    this.store = this.load();
  }

  start(): void {
    void this.refresh();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  get quitPromptDismissed(): boolean {
    return this.store.quitPromptDismissed === true;
  }

  dismissQuitPrompt(): void {
    this.store.quitPromptDismissed = true;
    this.save();
  }

  runningCount(): number {
    return this.views().filter(
      (v) => isRunning(v.status) || v.status === "starting",
    ).length;
  }

  snapshot(): ClaudeSessionsSnapshot {
    return {
      sessions: this.views(),
      external: this.external(),
      available: this.available,
    };
  }

  async create(input: CreateClaudeSessionInput): Promise<ClaudeSessionView> {
    const cwd = input.cwd || app.getPath("home");
    assertDirectory(cwd);
    const resumeId = input.resumeSessionId;
    if (resumeId && !isSessionId(resumeId))
      throw new Error("Invalid Claude session id");
    if (resumeId) {
      const known = sessionContinuing(this.store.sessions, resumeId, (s) =>
        this.hasConversation(s.cwd, s.sessionId),
      );
      if (known) return this.resume(known.key);
    }
    if (resumeId && !transcriptExists(cwd, resumeId))
      throw new Error(CONVERSATION_LOST_ERROR);
    // Held until the session is stored: windows opened together all create
    // at once, and must not all pick the same free name.
    const name = this.uniqueName(nameFor(input.name));
    this.reservedNames.add(name);
    const before = resumeId
      ? await this.sentPrompt(cwd, resumeId)
      : this.currentPromptId(cwd);
    const switched = before !== this.currentPromptId(cwd);
    let started: StartedSession;
    try {
      started = await this.startBackground(cwd, name, resumeId, switched);
    } finally {
      this.reservedNames.delete(name);
    }
    const session: StoredClaudeSession = {
      key: crypto.randomUUID(),
      ...started,
      name,
      cwd,
      ...(input.projectId ? { projectId: input.projectId } : {}),
      ...(resumeId
        ? { previousSessionIds: [resumeId], untouchedSince: Date.now() }
        : {}),
      ...(switched
        ? { promptSwitched: true, promptNotice: { at: Date.now() } }
        : {}),
      createdAt: Date.now(),
    };
    this.store.sessions.push(session);
    this.markPending(session.key);
    this.save();
    await this.refresh();
    return this.view(session);
  }

  /** Brings a stopped or ended session back; a no-op for a running one. */
  async resume(key: string): Promise<ClaudeSessionView> {
    const session = this.require(key);
    await this.revive(session);
    await this.refresh();
    return this.view(session);
  }

  // Startup reconcile, a poll and the user's "Resume" can all ask for the
  // same session at once; they share one attempt instead of each spawning a
  // background session.
  private revive(session: StoredClaudeSession): Promise<void> {
    const inFlight = this.reviving.get(session.key);
    if (inFlight) return inFlight;
    const status = agentStatus(this.agentFor(session));
    if (
      session.endedAt === undefined &&
      (isRunning(status) || this.pending.has(session.key))
    )
      return Promise.resolve();

    return this.restarting(session, () => this.reviveNow(session, status));
  }

  private restarting(
    session: StoredClaudeSession,
    restart: () => Promise<void>,
  ): Promise<void> {
    const wasPending = this.pending.has(session.key);
    this.markPending(session.key);
    const attempt = restart()
      .catch((err: unknown) => {
        if (!wasPending) this.pending.delete(session.key);
        throw err;
      })
      .finally(() => this.reviving.delete(session.key));
    this.reviving.set(session.key, attempt);
    return attempt;
  }

  private async reviveNow(
    session: StoredClaudeSession,
    status: ClaudeSessionStatus,
  ): Promise<void> {
    if (!isRunning(status) && this.lost(session))
      throw new Error(CONVERSATION_LOST_ERROR);
    await this.recordPrompt(session);
    const outdated =
      session.promptId !== this.currentPromptId(session.cwd) &&
      !session.adopted;
    // Left registered, Claude would continue it as a copy under a new id.
    if (status === "stopped" && outdated) await this.discardAgent(session);
    // Claude may have dropped a stopped session since the last poll.
    const respawned =
      status === "stopped" &&
      !outdated &&
      (await this.cli(["respawn", session.bgId]).then(
        () => true,
        () => false,
      ));
    if (!respawned && !isRunning(status)) await this.startAgain(session);
    delete session.endedAt;
    delete session.unsentInput;
    this.markPending(session.key);
    this.save();
  }

  /** Starts a session Claude no longer has, continuing its conversation if it had one. */
  private async startAgain(session: StoredClaudeSession): Promise<void> {
    const resume = transcriptHasConversation(session.cwd, session.sessionId)
      ? session.sessionId
      : undefined;
    const before = session.promptId;
    const switched = before !== this.currentPromptId(session.cwd);
    const started = await this.startBackground(
      session.cwd,
      session.name,
      resume,
      switched || session.promptSwitched,
    );
    // Only a resumed conversation carries the old one on; a fresh start
    // leaves it behind, to be found in the list of past conversations.
    if (resume) {
      session.previousSessionIds = [
        ...new Set([session.sessionId, ...(session.previousSessionIds ?? [])]),
      ];
      session.untouchedSince = Date.now();
    }
    Object.assign(session, started);
    if (switched) {
      session.promptSwitched = true;
      session.promptNotice = { at: Date.now() };
    }
    delete session.adopted;
    delete session.remoteUrl;
    delete session.unsentInput;
  }

  private async discardAgent(session: StoredClaudeSession): Promise<void> {
    await this.cli(["stop", session.bgId], undefined, { allowFailure: true });
    await this.cli(["rm", session.bgId], undefined, { allowFailure: true });
    this.forgetAgent(session.bgId);
  }

  // --- system prompt ---------------------------------------------------

  setPrompt(value: unknown): ClaudePromptSetting {
    this.promptSetting = writePromptSetting(promptSettingPath(), value);
    this.promptIds.clear();
    this.publish();
    void this.refresh();
    return this.promptSetting;
  }

  /** Changes the prompt at once, even if it clears what's typed but not sent. */
  async switchPrompt(key: string): Promise<void> {
    const session = this.require(key);
    if (!this.promptOutdated(session)) return;
    if (this.status(session) !== "idle")
      throw new Error(`${session.name} isn't free right now`);
    await this.restartWithPrompt(session);
    await this.refresh();
  }

  dismissPromptNotice(key: string): void {
    delete this.require(key).promptNotice;
    this.save();
    this.publish();
  }

  /** Follows what is typed into a session's terminal, so a restart doesn't throw it away. */
  terminalInput(bgId: string, data: string): void {
    const session = this.store.sessions.find((s) => s.bgId === bgId);
    if (!session) return;
    const before = session.unsentInput === true;
    const unsent = hasUnsentInput(before, data);
    if (!data.startsWith("\x1b")) this.lastInputAt.set(session.key, Date.now());
    if (unsent === before) return;
    session.unsentInput = unsent;
    this.save();
    this.publish();
  }

  private currentPromptId(cwd: string): string {
    let id = this.promptIds.get(cwd);
    if (id === undefined) {
      id = promptId(this.promptSetting, cwd);
      this.promptIds.set(cwd, id);
    }
    return id;
  }

  private promptOutdated(session: StoredClaudeSession): boolean {
    return (
      session.promptId !== undefined &&
      session.promptId !== this.currentPromptId(session.cwd) &&
      !session.adopted &&
      !this.lost(session)
    );
  }

  /** The prompt a conversation last ran with; Claude's own if none was sent. */
  private async sentPrompt(cwd: string, sessionId: string): Promise<string> {
    const file = findTranscript(cwd, sessionId);
    const request = file ? await readLastRequest(file) : null;
    return sentPromptId(request?.system ?? "", this.promptSetting, cwd);
  }

  /** For sessions from before Bessel kept track of it. */
  private async recordPrompt(session: StoredClaudeSession): Promise<void> {
    if (session.promptId !== undefined) return;
    session.promptId = await this.sentPrompt(session.cwd, session.sessionId);
    // What was typed there until now is unknown.
    if (this.promptOutdated(session)) session.unsentInput = true;
    this.save();
  }

  private restartWithPrompt(session: StoredClaudeSession): Promise<void> {
    const inFlight = this.reviving.get(session.key);
    if (inFlight) return inFlight;
    this.deps.log(`claude session restarts for new prompt key=${session.key}`);
    return this.restarting(session, async () => {
      // So that failing to start shows as stopped, not as ended by the user.
      this.wasRunning.delete(session.key);
      await this.discardAgent(session);
      this.publish();
      await this.startAgain(session);
      this.markPending(session.key);
      this.save();
    });
  }

  /** One at a time: what the others are doing may change meanwhile. */
  private async switchNextPrompt(): Promise<void> {
    const session = this.store.sessions.find(
      (s) =>
        this.promptOutdated(s) &&
        this.status(s) === "idle" &&
        !s.unsentInput &&
        Date.now() - (this.lastInputAt.get(s.key) ?? 0) > INPUT_QUIET_MS,
    );
    if (!session) return;
    await this.restartWithPrompt(session).catch((err: Error) =>
      this.deps.log(
        `claude session restart failed key=${session.key}: ${err.message}`,
      ),
    );
  }

  private promptChange(
    session: StoredClaudeSession,
    status: ClaudeSessionStatus,
  ): ClaudePromptChange | null {
    const custom = this.promptSetting.enabled;
    if (this.promptOutdated(session)) {
      if (status === "starting") return null;
      if (!isRunning(status)) return { state: "onResume", custom };
      const held = status === "idle" && session.unsentInput === true;
      return { state: held ? "unsent" : "busy", custom };
    }
    if (!session.promptNotice || session.endedAt !== undefined) return null;
    return { state: session.promptNotice.used ? "using" : "next", custom };
  }

  async end(key: string): Promise<void> {
    const session = this.require(key);
    // Ending it halfway through a restart would leave the new one running.
    await this.reviving.get(key)?.catch(() => undefined);
    // Tolerant: the session may stop on its own (or a poll may clean it up)
    // between these steps.
    if (agentStatus(this.agentFor(session)) !== "missing")
      await this.discardAgent(session);
    this.markEnded(session);
    await this.refresh();
  }

  async endAll(): Promise<void> {
    for (const s of this.store.sessions.filter((s) => s.endedAt === undefined))
      await this.end(s.key).catch((err: Error) =>
        this.deps.log(`claude session end failed key=${s.key}: ${err.message}`),
      );
  }

  /**
   * Renames the session in Bessel. Claude keeps the name it was started with
   * (there's no CLI to change it) and takes the new one on its next restart.
   */
  rename(key: string, name: string): ClaudeSessionView {
    const session = this.require(key);
    const base = nameFor(name);
    if (base !== session.name) {
      session.name = this.uniqueName(base, session.key);
      this.save();
      this.publish();
    }
    return this.view(session);
  }

  /**
   * Sends `text` to a session as one message, as if typed into it. Only a
   * session that's idle (or a fresh one waiting for its first message) takes
   * it, so nothing in progress is interrupted.
   */
  async send(key: string, text: string): Promise<void> {
    const session = this.require(key);
    if (!text.trim() || text.length > MAX_MESSAGE_LENGTH)
      throw new Error("Nothing to send, or too much at once");
    const status = this.status(session);
    if (status !== "idle" && status !== "waiting")
      throw new Error(`${session.name} isn't free right now`);

    const env = (await this.deps.childEnv()) as Record<string, string>;
    // Not restarted for a new prompt while the message is on its way.
    this.lastInputAt.set(session.key, Number.POSITIVE_INFINITY);
    const term = pty.spawn("claude", ["attach", session.bgId], {
      name: "xterm-256color",
      cols: 120,
      rows: 40,
      cwd: session.cwd,
      env,
    });
    try {
      await new Promise<void>((resolve, reject) => {
        let quiet: ReturnType<typeof setTimeout> | null = null;
        const giveUp = setTimeout(() => {
          sub.dispose();
          exit.dispose();
          reject(new Error(`Couldn't reach ${session.name}`));
        }, SEND_ATTACH_TIMEOUT_MS);
        const ready = () => {
          clearTimeout(giveUp);
          sub.dispose();
          exit.dispose();
          resolve();
        };
        // Ready once it has drawn its screen and gone quiet.
        const sub = term.onData(() => {
          if (quiet) clearTimeout(quiet);
          quiet = setTimeout(ready, SEND_SETTLE_MS);
        });
        const exit = term.onExit(() => {
          clearTimeout(giveUp);
          if (quiet) clearTimeout(quiet);
          reject(
            new Error(`${session.name} closed before the message was sent`),
          );
        });
      });
      // Bracketed paste keeps line breaks inside the one message; escape
      // characters are dropped so the text can't end the paste early.
      // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping escapes is the point
      const pasted = text.replace(/\x1b/g, "");
      term.write(`\x1b[200~${pasted}\x1b[201~`);
      await new Promise((resolve) => setTimeout(resolve, SEND_SUBMIT_DELAY_MS));
      term.write("\r");
      await new Promise((resolve) => setTimeout(resolve, SEND_DETACH_DELAY_MS));
    } finally {
      this.lastInputAt.set(session.key, Date.now());
      term.kill();
    }
    this.deps.log(
      `claude session sent message key=${session.key} chars=${text.length}`,
    );
    await this.refresh();
  }

  remove(key: string): void {
    const session = this.require(key);
    if (session.endedAt === undefined)
      throw new Error("End the session before removing it");
    this.store.sessions = this.store.sessions.filter((s) => s.key !== key);
    this.save();
    this.publish();
  }

  /** Takes over a background session started outside Bessel. */
  async adopt(bgId: string, projectId?: string): Promise<ClaudeSessionView> {
    const existing = this.store.sessions.find((s) => s.bgId === bgId);
    if (existing) return this.resume(existing.key);
    const agent = this.agents.find(
      (a) => a.kind === "background" && a.id === bgId,
    );
    if (!agent) throw new Error("That background session no longer exists");
    const session: StoredClaudeSession = {
      key: crypto.randomUUID(),
      bgId,
      sessionId: agent.sessionId,
      name: nameFor(agent.name ?? bgId),
      cwd: agent.cwd,
      ...(projectId ? { projectId } : {}),
      createdAt: agent.startedAt || Date.now(),
      adopted: true,
    };
    this.store.sessions.push(session);
    this.save();
    return this.resume(session.key);
  }

  async remoteUrl(key: string): Promise<string | null> {
    const session = this.require(key);
    if (session.remoteUrl) return session.remoteUrl;
    await this.fetchRemoteUrl(session);
    return session.remoteUrl ?? null;
  }

  conversations(cwd: string): ClaudeConversation[] {
    assertDirectory(cwd);
    return listConversations(cwd, CONVERSATION_LIMIT);
  }

  conversationPreview(
    cwd: string,
    sessionId: string,
  ): ClaudeConversationPreview | null {
    assertDirectory(cwd);
    if (!isSessionId(sessionId)) throw new Error("Invalid Claude session id");
    return transcriptPreview(cwd, sessionId);
  }

  // --- polling ---------------------------------------------------------

  private refresh(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.polling ??= this.poll().finally(() => {
      this.polling = null;
      if (this.stopped) return;
      this.timer = setTimeout(() => void this.refresh(), this.pollInterval());
    });
    return this.polling;
  }

  private pollInterval(): number {
    const live =
      this.pending.size > 0 ||
      this.store.sessions.some((s) => s.endedAt === undefined);
    return live ? POLL_MS : IDLE_POLL_MS;
  }

  private async poll(): Promise<void> {
    try {
      const result = await this.cli(["agents", "--json", "--all"]);
      this.agents = parseAgents(result.stdout);
      this.available = true;
    } catch (err) {
      if (this.available)
        this.deps.log(`claude agents failed: ${(err as Error).message}`);
      this.available = false;
      this.checked = true;
      this.publish();
      return;
    }

    const now = Date.now();
    for (const [key, deadline] of this.pending) {
      if (this.reviving.has(key)) continue;
      const session = this.store.sessions.find((s) => s.key === key);
      if (
        !session ||
        now > deadline ||
        isRunning(agentStatus(this.agentFor(session)))
      )
        this.pending.delete(key);
    }

    const byId = this.backgroundAgentsById();
    const actions = reconcile(this.store.sessions, byId, {
      startup: !this.startupReconciled,
      pending: new Set(this.pending.keys()),
      wasRunning: this.wasRunning,
    });
    this.startupReconciled = true;
    for (const action of actions) {
      const session = this.store.sessions.find((s) => s.key === action.key);
      if (!session) continue;
      const lost = action.kind !== "end" && this.lost(session);
      if (lost)
        this.deps.log(
          `claude session not restarted, its conversation is gone key=${session.key}`,
        );
      if (action.kind === "end" || lost) {
        // Ended from the session itself (/exit) or elsewhere; drop Claude's
        // stopped entry so `claude agents` doesn't fill up with them.
        if (agentStatus(byId.get(session.bgId)) === "stopped")
          await this.cli(["rm", session.bgId]).then(
            () => this.forgetAgent(session.bgId),
            () => undefined,
          );
        this.markEnded(session);
        continue;
      }
      this.deps.log(
        `claude session ${action.kind} key=${session.key} bg=${session.bgId}`,
      );
      // Not resume(): that waits for a refresh, i.e. for this very poll.
      await this.revive(session).catch((err: Error) =>
        this.deps.log(
          `claude session ${action.kind} failed key=${session.key}: ${err.message}`,
        ),
      );
    }

    // Only now: during the startup revives above, sessions not reached yet
    // would otherwise read as stopped for a moment.
    this.checked = true;

    for (const session of this.store.sessions)
      if (session.endedAt === undefined && session.sessionId)
        await this.recordPrompt(session);

    let changed = false;
    for (const session of this.store.sessions) {
      const agent = byId.get(session.bgId);
      if (agent && agent.sessionId !== session.sessionId) {
        session.sessionId = agent.sessionId;
        changed = true;
      }
      if (
        session.conversedId !== session.sessionId &&
        this.hasConversation(session.cwd, session.sessionId)
      ) {
        session.conversedId = session.sessionId;
        changed = true;
      }
      if (
        session.untouchedSince !== undefined &&
        (agentStatus(agent) === "working" ||
          saidSince(session.cwd, session.sessionId, session.untouchedSince))
      ) {
        delete session.untouchedSince;
        changed = true;
      }
      const notice = session.promptNotice;
      if (
        notice &&
        !notice.used &&
        saidSince(session.cwd, session.sessionId, notice.at)
      ) {
        notice.used = true;
        changed = true;
      }
    }
    if (changed) this.save();

    this.wasRunning = new Set(
      this.store.sessions
        .filter(
          (s) =>
            s.endedAt === undefined && isRunning(agentStatus(byId.get(s.bgId))),
        )
        .map((s) => s.key),
    );
    this.notifyTransitions();
    await this.fillRemoteUrl(now);
    this.publish();
    await this.switchNextPrompt();
    this.publish();
  }

  private notifyTransitions(): void {
    for (const view of this.views()) {
      const previous = this.lastStatus.get(view.key);
      this.lastStatus.set(view.key, view.status);
      if (
        previous !== "working" ||
        (view.status !== "waiting" && view.status !== "idle")
      )
        continue;
      if (BrowserWindow.getFocusedWindow() || !Notification.isSupported())
        continue;
      const notification = new Notification({
        title: view.name,
        body: view.status === "waiting" ? "Needs your input" : "Finished",
        silent: false,
      });
      notification.on("click", () => {
        this.deps.showWindow();
        broadcast("claudeSessions:open", view.key);
      });
      notification.show();
    }
  }

  /** One `claude logs` per poll at most, for a running session without a link yet. */
  private async fillRemoteUrl(now: number): Promise<void> {
    const session = this.store.sessions.find(
      (s) =>
        s.endedAt === undefined &&
        !s.remoteUrl &&
        isRunning(agentStatus(this.agentFor(s))) &&
        now - (this.remoteUrlCheckedAt.get(s.key) ?? 0) > REMOTE_URL_RETRY_MS,
    );
    if (session) await this.fetchRemoteUrl(session);
  }

  private async fetchRemoteUrl(session: StoredClaudeSession): Promise<void> {
    this.remoteUrlCheckedAt.set(session.key, Date.now());
    try {
      const url = parseRemoteUrl(
        (
          await this.cli(["logs", session.bgId], undefined, {
            tailChars: LOGS_TAIL_CHARS,
          })
        ).stdout,
      );
      if (url && url !== session.remoteUrl) {
        session.remoteUrl = url;
        this.save();
      }
    } catch (err) {
      this.deps.log(
        `claude logs failed bg=${session.bgId}: ${(err as Error).message}`,
      );
    }
  }

  private publish(): void {
    const snapshot = this.snapshot();
    const serialized = JSON.stringify(snapshot);
    if (serialized === this.lastSnapshot) return;
    this.lastSnapshot = serialized;
    broadcast("claudeSessions:changed", snapshot);
  }

  // --- CLI -------------------------------------------------------------

  private async startBackground(
    cwd: string,
    name: string,
    resumeSessionId: string | undefined,
    promptSwitched = false,
  ): Promise<StartedSession> {
    const prompt = this.promptSetting;
    const id = promptId(prompt, cwd);
    // Remote Control is requested explicitly rather than relying on the
    // user's `remoteControlAtStartup` setting: reaching these sessions from
    // claude.ai and the phone is the point of running them in the background.
    const args = [
      "--bg",
      "--name",
      name,
      "--remote-control",
      name,
      "--dangerously-skip-permissions",
      ...promptArgs(
        prompt,
        cwd,
        path.join(app.getPath("userData"), "claude-prompts"),
      ),
      ...(prompt.enabled || promptSwitched
        ? ["--system-prompt-snapshot", "off"]
        : []),
      ...(resumeSessionId ? ["--resume", resumeSessionId] : []),
    ];
    const result = await this.cli(args, cwd, { allowFailure: true });
    const output = `${result.stdout}\n${result.stderr}`;
    if (isUntrustedWorkspaceError(output))
      throw new Error(UNTRUSTED_WORKSPACE_ERROR);
    const bgId = parseBackgroundedId(output);
    if (!bgId)
      throw new Error(`Claude didn't start: ${output.trim().slice(0, 300)}`);

    for (let attempt = 0; attempt < AGENT_LOOKUP_ATTEMPTS; attempt++) {
      const agents = parseAgents(
        (await this.cli(["agents", "--json", "--all"])).stdout,
      );
      this.agents = agents;
      const agent = agents.find(
        (a) => a.kind === "background" && a.id === bgId,
      );
      if (agent) {
        return { bgId, sessionId: agent.sessionId, promptId: id };
      }
      await new Promise((resolve) =>
        setTimeout(resolve, AGENT_LOOKUP_INTERVAL_MS),
      );
    }
    // The poll fills the id in once Claude lists the session.
    return { bgId, sessionId: "", promptId: id };
  }

  private async cli(
    args: string[],
    cwd?: string,
    {
      allowFailure = false,
      tailChars = Number.POSITIVE_INFINITY,
    }: { allowFailure?: boolean; tailChars?: number } = {},
  ): Promise<CliResult> {
    const env = await this.deps.childEnv();
    return new Promise((resolve, reject) => {
      // stdin is closed: some subcommands wait on a TTY otherwise.
      const child = spawn("claude", args, {
        cwd: cwd ?? app.getPath("home"),
        env,
        stdio: ["ignore", "pipe", "pipe"],
        timeout: CLI_TIMEOUT_MS,
      });
      let stdout = "";
      let stderr = "";
      child.stdout.on(
        "data",
        (d: Buffer) => (stdout = appendTail(stdout, d.toString(), tailChars)),
      );
      child.stderr.on(
        "data",
        (d: Buffer) => (stderr = appendTail(stderr, d.toString(), tailChars)),
      );
      child.on("error", reject);
      child.on("close", (code) => {
        if (code === 0 || allowFailure) resolve({ code, stdout, stderr });
        else
          reject(
            new Error(
              `claude ${args[0]} exited ${code}: ${(stderr || stdout).trim().slice(0, 300)}`,
            ),
          );
      });
    });
  }

  // --- state -----------------------------------------------------------

  /** Live sessions get distinct names — it's how they're told apart on the phone. */
  private uniqueName(base: string, exceptKey?: string): string {
    const taken = new Set([
      ...this.reservedNames,
      ...this.store.sessions
        .filter((s) => s.endedAt === undefined && s.key !== exceptKey)
        .map((s) => s.name),
    ]);
    if (!taken.has(base)) return base;
    for (let n = 2; ; n++)
      if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
  }

  private backgroundAgentsById(): Map<string, ClaudeAgentEntry> {
    const byId = new Map<string, ClaudeAgentEntry>();
    for (const a of this.agents)
      if (a.kind === "background" && a.id) byId.set(a.id, a);
    return byId;
  }

  private forgetAgent(bgId: string): void {
    this.agents = this.agents.filter(
      (a) => !(a.kind === "background" && a.id === bgId),
    );
  }

  private agentFor(session: StoredClaudeSession): ClaudeAgentEntry | undefined {
    return this.agents.find(
      (a) => a.kind === "background" && a.id === session.bgId,
    );
  }

  private require(key: unknown): StoredClaudeSession {
    const session = this.store.sessions.find((s) => s.key === key);
    if (!session) throw new Error("Unknown session");
    return session;
  }

  private markPending(key: string): void {
    this.pending.set(key, Date.now() + PENDING_GRACE_MS);
  }

  private markEnded(session: StoredClaudeSession): void {
    session.endedAt = Date.now();
    delete session.remoteUrl;
    this.pending.delete(session.key);
    this.wasRunning.delete(session.key);
    this.store.sessions = pruneEnded(this.store.sessions, Date.now(), {
      maxAgeMs: ENDED_MAX_AGE_MS,
      maxCount: ENDED_MAX_COUNT,
    });
    this.save();
  }

  private hasConversation(cwd: string, sessionId: string): boolean {
    if (this.conversed.has(sessionId)) return true;
    const has = transcriptHasConversation(cwd, sessionId);
    if (has) this.conversed.add(sessionId);
    return has;
  }

  // Asks the disk each time: Claude may delete it while Bessel runs.
  private lost(session: StoredClaudeSession): boolean {
    return conversationLost(session, transcriptHasConversation);
  }

  /** What was last sent to Claude in the session, or null if nothing was yet. */
  async lastRequest(key: string): Promise<ClaudeRequest | null> {
    const session = this.require(key);
    const file = findTranscript(session.cwd, session.sessionId);
    return file ? readLastRequest(file) : null;
  }

  private status(session: StoredClaudeSession): ClaudeSessionStatus {
    const agent = this.agentFor(session);
    return sessionStatus(session, agent, {
      checked: this.checked,
      pending: this.pending.has(session.key),
      spokenTo:
        session.untouchedSince === undefined &&
        this.hasConversation(
          session.cwd,
          agent?.sessionId ?? session.sessionId,
        ),
    });
  }

  private view(session: StoredClaudeSession): ClaudeSessionView {
    const status = this.status(session);
    return {
      key: session.key,
      bgId: session.bgId,
      sessionId: session.sessionId,
      name: session.name,
      cwd: session.cwd,
      projectId: session.projectId ?? null,
      createdAt: session.createdAt,
      endedAt: session.endedAt ?? null,
      status,
      remoteUrl: session.remoteUrl ?? null,
      conversationIds: [
        session.sessionId,
        ...(session.previousSessionIds ?? []),
      ].filter(Boolean),
      conversationLost:
        (status === "ended" || status === "stopped" || status === "missing") &&
        this.lost(session),
      prompt: this.promptChange(session, status),
    };
  }

  private views(): ClaudeSessionView[] {
    return this.store.sessions.map((s) => this.view(s));
  }

  private external(): ExternalClaudeSession[] {
    const ownBgIds = new Set(this.store.sessions.map((s) => s.bgId));
    const ownSessionIds = new Set(this.store.sessions.map((s) => s.sessionId));
    return this.agents
      .filter((a) =>
        a.kind === "background"
          ? a.id !== null && !ownBgIds.has(a.id)
          : a.pid !== null && !ownSessionIds.has(a.sessionId),
      )
      .map((a) => ({
        bgId: a.kind === "background" ? a.id : null,
        sessionId: a.sessionId,
        name: a.name,
        cwd: a.cwd,
        kind: a.kind,
        status: agentStatus(a),
        startedAt: a.startedAt,
      }));
  }

  private load(): StoreFile {
    try {
      const parsed = JSON.parse(
        fs.readFileSync(this.storePath, "utf8"),
      ) as Partial<StoreFile>;
      if (Array.isArray(parsed.sessions))
        return { ...parsed, sessions: parsed.sessions };
    } catch {
      // First run, or a corrupt file — start empty.
    }
    return { sessions: [] };
  }

  private save(): void {
    const tmp = `${this.storePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.store, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.storePath);
  }
}

let manager: ClaudeSessionManager | null = null;

function requireManager(): ClaudeSessionManager {
  if (!manager) throw new Error("Claude sessions aren't initialized");
  return manager;
}

export function registerClaudeSessionHandlers(deps: ClaudeSessionDeps): void {
  manager = new ClaudeSessionManager(
    path.join(app.getPath("userData"), "claude-sessions.json"),
    deps,
  );
  manager.start();

  ipcHandle("claudePrompt:get", () => readPromptSetting(promptSettingPath()));
  ipcHandle("claudePrompt:set", (_, setting: unknown) =>
    requireManager().setPrompt(setting),
  );
  ipcHandle("claudePrompt:original", () => findOriginalPrompt());
  ipcHandle("claudeSessions:snapshot", () => requireManager().snapshot());
  ipcHandle("claudeSessions:create", (_, input: CreateClaudeSessionInput) =>
    requireManager().create({
      cwd: typeof input?.cwd === "string" ? input.cwd : "",
      name: String(input?.name ?? ""),
      projectId:
        typeof input?.projectId === "string" ? input.projectId : undefined,
      resumeSessionId:
        typeof input?.resumeSessionId === "string"
          ? input.resumeSessionId
          : undefined,
    }),
  );
  ipcHandle("claudeSessions:resume", (_, key: string) =>
    requireManager().resume(key),
  );
  ipcHandle("claudeSessions:end", (_, key: string) =>
    requireManager().end(key),
  );
  ipcHandle("claudeSessions:rename", (_, key: string, name: string) =>
    requireManager().rename(key, String(name ?? "")),
  );
  ipcHandle("claudeSessions:send", (_, key: string, text: string) =>
    requireManager().send(key, String(text ?? "")),
  );
  ipcHandle("claudeSessions:remove", (_, key: string) =>
    requireManager().remove(key),
  );
  ipcHandle("claudeSessions:adopt", (_, bgId: string, projectId?: string) =>
    requireManager().adopt(
      String(bgId),
      typeof projectId === "string" ? projectId : undefined,
    ),
  );
  ipcHandle("claudeSessions:remoteUrl", (_, key: string) =>
    requireManager().remoteUrl(key),
  );
  ipcHandle("claudeSessions:lastRequest", (_, key: string) =>
    requireManager().lastRequest(key),
  );
  ipcHandle("claudeSessions:switchPrompt", (_, key: string) =>
    requireManager().switchPrompt(key),
  );
  ipcHandle("claudeSessions:dismissPromptNotice", (_, key: string) =>
    requireManager().dismissPromptNotice(key),
  );
  ipcHandle("claudeSessions:conversations", (_, cwd: string) =>
    requireManager().conversations(cwd),
  );
  ipcHandle(
    "claudeSessions:conversationPreview",
    (_, cwd: string, sessionId: string) =>
      requireManager().conversationPreview(cwd, sessionId),
  );
}

/** `data` as written to a terminal that runs `claude` with `args`. */
export function noteClaudeInput(args: readonly string[], data: string): void {
  if (args[0] === "attach" && args[1]) manager?.terminalInput(args[1], data);
}

export function stopClaudeSessions(): void {
  manager?.stop();
}

let closeUnconfirmed = false;

/** A restart to update keeps the sessions running, as "Keep running" would; asking would only hold it up. */
export function skipCloseConfirmation(): void {
  closeUnconfirmed = true;
}

/**
 * Closing the window no longer ends Claude sessions, which is easy to miss
 * the first time — say so once, with a way to end them instead.
 */
export function confirmCloseWithClaudeSessions(win: BrowserWindow): void {
  let confirmed = false;
  win.on("close", (event) => {
    const current = manager;
    if (
      confirmed ||
      closeUnconfirmed ||
      !current ||
      current.quitPromptDismissed
    )
      return;
    const running = current.runningCount();
    if (running === 0) return;
    event.preventDefault();
    void dialog
      .showMessageBox(win, {
        type: "info",
        message:
          running === 1
            ? "1 Claude session will keep running"
            : `${running} Claude sessions will keep running`,
        detail:
          "You can keep using them from claude.ai and the Claude app. They'll be here when you open Bessel again.",
        buttons: ["Keep running", "End sessions", "Cancel"],
        defaultId: 0,
        cancelId: 2,
        checkboxLabel: "Don't ask again",
      })
      .then(async ({ response, checkboxChecked }) => {
        if (response === 2) return;
        if (response === 0 && checkboxChecked) current.dismissQuitPrompt();
        if (response === 1) await current.endAll();
        confirmed = true;
        win.close();
      });
  });
}
