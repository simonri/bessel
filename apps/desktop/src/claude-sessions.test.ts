import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ClaudeSessionsSnapshot,
  ClaudeSessionView,
  StoredClaudeSession,
} from "./claude-sessions-types.js";

const mocks = vi.hoisted(() => ({
  home: "",
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  commands: [] as string[][],
  agents: [] as object[],
}));

vi.mock("electron", () => ({
  app: {
    getPath: (name: string) =>
      name === "home" ? mocks.home : `${mocks.home}/data`,
  },
  BrowserWindow: { getFocusedWindow: () => null },
  dialog: {},
  Notification: { isSupported: () => false },
}));
vi.mock("node-pty", () => ({}));
vi.mock("./ipc.js", () => ({
  broadcast: () => {},
  ipcHandle: (name: string, handler: (...args: unknown[]) => unknown) =>
    mocks.handlers.set(name, handler),
}));
vi.mock("node:child_process", () => ({
  spawn: (_command: string, args: string[]) => {
    mocks.commands.push(args);
    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
    });
    queueMicrotask(() => {
      if (args[0] === "agents")
        child.stdout.emit("data", Buffer.from(JSON.stringify(mocks.agents)));
      if (args[0] === "--bg") {
        mocks.agents.push({
          id: "aaaaaaaa",
          pid: 1,
          cwd: mocks.home,
          kind: "background",
          sessionId: NEW_ID,
          status: "idle",
        });
        child.stdout.emit("data", Buffer.from("backgrounded · aaaaaaaa · x"));
      }
      child.emit("close", 0);
    });
    return child;
  },
}));

const { registerClaudeSessionHandlers, stopClaudeSessions } = await import(
  "./claude-sessions.js"
);

const OLD_ID = "11111111-1111-4111-8111-111111111111";
const NEW_ID = "22222222-2222-4222-8222-222222222222";

const call = <T>(name: string, ...args: unknown[]) =>
  Promise.resolve(mocks.handlers.get(name)?.({}, ...args)) as Promise<T>;
const started = () => mocks.commands.filter((args) => args[0] === "--bg");

function launch(session: Partial<StoredClaudeSession>) {
  fs.writeFileSync(
    path.join(mocks.home, "data", "claude-sessions.json"),
    JSON.stringify({
      sessions: [
        {
          key: "k1",
          bgId: "bbbbbbbb",
          sessionId: OLD_ID,
          name: "Work",
          cwd: mocks.home,
          createdAt: 1,
          ...session,
        },
      ],
    }),
  );
  registerClaudeSessionHandlers({
    log: () => {},
    childEnv: async () => ({}),
    showWindow: () => {},
  });
}

async function settled(status: string): Promise<ClaudeSessionView> {
  return vi.waitFor(async () => {
    const { sessions } = await call<ClaudeSessionsSnapshot>(
      "claudeSessions:snapshot",
    );
    expect(sessions[0]?.status).toBe(status);
    return sessions[0] as ClaudeSessionView;
  });
}

function writeTranscript() {
  const dir = path.join(
    mocks.home,
    ".claude/projects",
    mocks.home.replace(/[^A-Za-z0-9]/g, "-"),
  );
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${OLD_ID}.jsonl`), '{"type":"user"}\n');
}

beforeEach(() => {
  mocks.home = fs.mkdtempSync(path.join(os.tmpdir(), "bessel-sessions-"));
  fs.mkdirSync(path.join(mocks.home, "data"));
  mocks.commands = [];
  mocks.agents = [];
  vi.spyOn(os, "homedir").mockReturnValue(mocks.home);
});
afterEach(() => {
  stopClaudeSessions();
  vi.restoreAllMocks();
  fs.rmSync(mocks.home, { recursive: true, force: true });
});

describe("a session left running when the computer restarted", () => {
  it("continues its conversation", async () => {
    writeTranscript();
    launch({ conversedId: OLD_ID });

    const session = await settled("idle");

    expect(started()).toHaveLength(1);
    expect(started()[0]).toEqual(expect.arrayContaining(["--resume", OLD_ID]));
    expect(session.conversationLost).toBe(false);
  });

  it.each([
    ["stopped", [{ id: "bbbbbbbb" }]],
    ["forgotten", []],
  ])(
    "isn't started over empty once Claude deleted it (%s)",
    async (_, known) => {
      mocks.agents = known.map((agent) => ({
        ...agent,
        cwd: mocks.home,
        kind: "background",
        sessionId: OLD_ID,
      }));
      launch({ conversedId: OLD_ID });

      const session = await settled("ended");

      expect(session.conversationLost).toBe(true);
      await expect(call("claudeSessions:resume", "k1")).rejects.toThrow(
        "CLAUDE_CONVERSATION_LOST",
      );
      expect(started()).toEqual([]);
      expect(mocks.commands.some((args) => args[0] === "respawn")).toBe(false);
    },
  );

  it("starts again if nothing was said in it", async () => {
    launch({});
    await settled("idle");
    expect(started()).toHaveLength(1);
    expect(started()[0]).not.toContain("--resume");
  });
});

describe("continuing a past conversation", () => {
  it("fails rather than starting an empty one when it's gone", async () => {
    launch({ endedAt: Date.now(), sessionId: NEW_ID });
    await settled("ended");

    await expect(
      call("claudeSessions:create", {
        cwd: mocks.home,
        name: "x",
        resumeSessionId: OLD_ID,
      }),
    ).rejects.toThrow("CLAUDE_CONVERSATION_LOST");
    expect(started()).toEqual([]);
  });
});

it("remembers which sessions hold a conversation", async () => {
  writeTranscript();
  mocks.agents = [
    {
      id: "bbbbbbbb",
      pid: 1,
      cwd: mocks.home,
      kind: "background",
      sessionId: OLD_ID,
      status: "idle",
    },
  ];
  launch({});
  await settled("idle");

  const saved = fs.readFileSync(
    path.join(mocks.home, "data", "claude-sessions.json"),
    "utf8",
  );
  expect(JSON.parse(saved).sessions[0].conversedId).toBe(OLD_ID);
});
