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
vi.mock("node-pty", () => ({
  spawn: () => ({
    onData: (draw: (data: string) => void) => {
      const timer = setTimeout(() => draw("ready"), 0);
      return { dispose: () => clearTimeout(timer) };
    },
    onExit: () => ({ dispose: () => {} }),
    write: () => {},
    kill: () => {},
  }),
}));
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
      if (args[0] === "rm")
        mocks.agents = mocks.agents.filter(
          (agent) => (agent as { id?: string }).id !== args[1],
        );
      if (args[0] === "--bg") {
        mocks.agents.push({
          id: "aaaaaaaa",
          pid: 1,
          cwd: mocks.home,
          kind: "background",
          sessionId: NEW_ID,
          status: "idle",
          // As Claude does until something is said, also when it continues.
          state: "blocked",
        });
        child.stdout.emit("data", Buffer.from("backgrounded · aaaaaaaa · x"));
      }
      child.emit("close", 0);
    });
    return child;
  },
}));

const { noteClaudeInput, registerClaudeSessionHandlers, stopClaudeSessions } =
  await import("./claude-sessions.js");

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
  // Long enough to be seen at the next look at Claude's sessions.
  return vi.waitFor(
    async () => {
      const { sessions } = await call<ClaudeSessionsSnapshot>(
        "claudeSessions:snapshot",
      );
      expect(sessions[0]?.status).toBe(status);
      return sessions[0] as ClaudeSessionView;
    },
    { timeout: 5_000 },
  );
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

describe("a session Claude puts to sleep while Bessel runs", () => {
  const entry = (pid?: number) => ({
    id: "bbbbbbbb",
    ...(pid ? { pid, status: "idle" } : {}),
    cwd: mocks.home,
    kind: "background",
    sessionId: OLD_ID,
    state: "done",
  });

  it("stays, continues under the same id, and ends once Claude drops it", async () => {
    writeTranscript();
    mocks.agents = [entry(7)];
    launch({ conversedId: OLD_ID, promptId: "" });
    await settled("idle");

    mocks.agents = [entry()];
    const asleep = await settled("stopped");
    expect(asleep.endedAt).toBeNull();
    expect(mocks.commands.some((args) => args[0] === "rm")).toBe(false);

    await call("claudeSessions:resume", "k1");
    expect(mocks.commands).toContainEqual(["respawn", "bbbbbbbb"]);
    expect(started()).toEqual([]);

    mocks.agents = [entry(8)];
    await settled("idle");
    mocks.agents = [entry()];
    await settled("stopped");
    mocks.agents = [];
    await settled("ended");
  }, 20_000);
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

describe("a changed system prompt", () => {
  const agent = (status?: string) => ({
    id: "bbbbbbbb",
    cwd: mocks.home,
    kind: "background",
    sessionId: OLD_ID,
    ...(status ? { pid: 1, status } : {}),
  });
  const set = (enabled: boolean, text = "Be brief.") =>
    call("claudePrompt:set", { enabled, text });
  const current = async () =>
    (await call<ClaudeSessionsSnapshot>("claudeSessions:snapshot"))
      .sessions[0] as ClaudeSessionView;
  const reaches = (state: string | undefined) =>
    vi.waitFor(
      async () => expect((await current()).prompt?.state).toBe(state),
      4_000,
    );
  const ran = (command: string) =>
    mocks.commands.filter((args) => args[0] === command);
  const type = (data: string) => noteClaudeInput(["attach", "bbbbbbbb"], data);
  const say = (at: number) =>
    fs.appendFileSync(
      path.join(
        mocks.home,
        ".claude/projects",
        mocks.home.replace(/[^A-Za-z0-9]/g, "-"),
        `${NEW_ID}.jsonl`,
      ),
      `${JSON.stringify({
        type: "user",
        timestamp: new Date(at).toISOString(),
        message: { role: "user", content: "Hi" },
      })}\n`,
    );

  it("restarts a free session in the same conversation, and says so until seen", async () => {
    writeTranscript();
    mocks.agents = [agent("idle")];
    launch({ conversedId: OLD_ID, promptId: "" });
    await settled("idle");
    expect((await current()).prompt).toBeNull();
    expect(started()).toEqual([]);

    await set(true);
    await reaches("next");

    const order = mocks.commands
      .map((args) => args[0])
      .filter((c) => c === "stop" || c === "rm" || c === "--bg");
    expect(order).toEqual(["stop", "rm", "--bg"]);
    const args = started()[0] as string[];
    expect(args.slice(args.indexOf("--resume"))).toEqual(["--resume", OLD_ID]);
    expect(args).toEqual(
      expect.arrayContaining(["--system-prompt-snapshot", "off"]),
    );
    const file = args[args.indexOf("--system-prompt-file") + 1] as string;
    expect(fs.readFileSync(file, "utf8")).toContain("Be brief.");
    expect((await current()).prompt?.custom).toBe(true);

    say(Date.now() - 60_000);
    await new Promise((resolve) => setTimeout(resolve, 2_300));
    expect((await current()).prompt?.state).toBe("next");
    expect((await current()).status).toBe("idle");
    say(Date.now() + 1_000);
    await reaches("using");
    // Now it is a question.
    expect((await current()).status).toBe("waiting");

    await call("claudeSessions:dismissPromptNotice", "k1");
    expect((await current()).prompt).toBeNull();
    expect(started()).toHaveLength(1);
  }, 10_000);

  it("waits for Claude to finish", async () => {
    writeTranscript();
    mocks.agents = [agent("busy")];
    launch({ promptId: "" });
    await settled("working");

    await set(true);
    expect((await current()).prompt?.state).toBe("busy");
    await new Promise((resolve) => setTimeout(resolve, 2_300));
    expect(started()).toEqual([]);
    await expect(call("claudeSessions:switchPrompt", "k1")).rejects.toThrow(
      "isn't free",
    );

    mocks.agents = [agent("idle")];
    await reaches("next");
    expect(started()).toHaveLength(1);
  }, 10_000);

  it("leaves text that isn't sent alone until asked", async () => {
    writeTranscript();
    mocks.agents = [agent("idle")];
    launch({ promptId: "" });
    await settled("idle");
    type("h");

    await set(true);
    expect((await current()).prompt?.state).toBe("unsent");
    await new Promise((resolve) => setTimeout(resolve, 2_300));
    expect(started()).toEqual([]);

    await call("claudeSessions:switchPrompt", "k1");
    expect((await current()).prompt?.state).toBe("next");
    expect(started()).toHaveLength(1);
  }, 10_000);

  it("gives a message just sent time to show as work", async () => {
    writeTranscript();
    mocks.agents = [agent("idle")];
    launch({ promptId: "" });
    await settled("idle");
    type("hi\r");

    await set(true);
    await new Promise((resolve) => setTimeout(resolve, 2_300));
    expect(started()).toEqual([]);
  }, 10_000);

  it("doesn't restart under a message Bessel is sending", async () => {
    writeTranscript();
    mocks.agents = [agent("idle")];
    launch({ promptId: "" });
    await settled("idle");

    const sending = call("claudeSessions:send", "k1", "Hi");
    await set(true);
    await sending;
    await new Promise((resolve) => setTimeout(resolve, 2_300));
    expect(started()).toEqual([]);
    // Held back for a while, not for good.
    await reaches("next");
    expect(started()).toHaveLength(1);
  }, 10_000);

  it("applies to a stopped session when it starts again, which respawn wouldn't", async () => {
    writeTranscript();
    mocks.agents = [agent()];
    launch({ conversedId: OLD_ID, promptId: "earlier" });

    await settled("idle");

    expect(ran("respawn")).toEqual([]);
    expect(ran("rm")).toEqual([["rm", "bbbbbbbb"]]);
    expect(started()[0]).toEqual(
      expect.arrayContaining(["--resume", OLD_ID, "off"]),
    );
    expect(started()[0]).not.toContain("--system-prompt-file");
    expect((await current()).prompt).toEqual({ state: "next", custom: false });
  });

  it("is said to come on resume, for an ended session", async () => {
    writeTranscript();
    launch({ endedAt: Date.now(), promptId: "" });
    await settled("ended");
    await set(true);
    expect((await current()).prompt?.state).toBe("onResume");
  });

  it("keeps telling Claude not to go back to the first prompt", async () => {
    writeTranscript();
    launch({ conversedId: OLD_ID, promptId: "", promptSwitched: true });
    await settled("idle");
    expect(started()[0]).toEqual(
      expect.arrayContaining(["--system-prompt-snapshot", "off"]),
    );
    expect((await current()).prompt).toBeNull();
  });

  it("leaves an unchanged session's start as it was", async () => {
    writeTranscript();
    launch({ conversedId: OLD_ID, promptId: "" });
    await settled("idle");
    expect(started()[0]).not.toContain("--system-prompt-snapshot");
  });

  it("finds out what a session from before ran with, and asks before restarting it", async () => {
    writeTranscript();
    mocks.agents = [agent("idle")];
    fs.writeFileSync(
      path.join(mocks.home, "data", "claude-prompt.json"),
      JSON.stringify({ enabled: true, text: "Be brief." }),
    );
    launch({});
    await reaches("unsent");
    expect(started()).toEqual([]);
  });

  it("never restarts a session started outside Bessel", async () => {
    writeTranscript();
    mocks.agents = [agent("idle")];
    launch({ promptId: "", adopted: true });
    await settled("idle");
    await set(true);
    await new Promise((resolve) => setTimeout(resolve, 2_300));
    expect(started()).toEqual([]);
    expect((await current()).prompt).toBeNull();
  }, 10_000);

  it("never restarts a session whose conversation is only in its memory", async () => {
    mocks.agents = [agent("idle")];
    launch({ promptId: "", conversedId: OLD_ID });
    await settled("idle");
    await set(true);
    await new Promise((resolve) => setTimeout(resolve, 2_300));
    expect(started()).toEqual([]);
  }, 10_000);
});
