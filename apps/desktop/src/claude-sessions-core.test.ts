import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  agentStatus,
  appendTail,
  conversationLost,
  hasUnsentInput,
  isSessionId,
  listConversations,
  parseAgents,
  parseBackgroundedId,
  parseRemoteUrl,
  pruneEnded,
  reconcile,
  sessionContinuing,
  sessionStatus,
  transcriptExists,
  transcriptHasConversation,
  transcriptPreview,
  transcriptTitle,
} from "./claude-sessions-core.js";
import type {
  ClaudeAgentEntry,
  StoredClaudeSession,
} from "./claude-sessions-types.js";

function agent(overrides: Partial<ClaudeAgentEntry> = {}): ClaudeAgentEntry {
  return {
    id: "ba084a19",
    pid: 4242,
    cwd: "/repo",
    kind: "background",
    startedAt: 1,
    sessionId: "ba084a19-eef6-423d-9301-441ec9e0eb9f",
    name: "Fix calendar",
    status: "idle",
    state: "done",
    ...overrides,
  };
}

function stored(
  overrides: Partial<StoredClaudeSession> = {},
): StoredClaudeSession {
  return {
    key: "k1",
    bgId: "ba084a19",
    sessionId: "ba084a19-eef6-423d-9301-441ec9e0eb9f",
    name: "Fix calendar",
    cwd: "/repo",
    createdAt: 1,
    ...overrides,
  };
}

describe("CLI output parsing", () => {
  it("reads the id `claude --bg` prints", () => {
    const out =
      "Starting background service…\nbackgrounded · ba084a19 · Fix calendar\n  claude agents             list sessions\n";
    expect(parseBackgroundedId(out)).toBe("ba084a19");
    expect(parseBackgroundedId("Workspace not trusted.")).toBeNull();
  });

  it("finds the latest Remote Control URL through terminal escapes", () => {
    const logs =
      "\x1b[38;2;78;186;101m/rc\x1b[39m is active · Continue at https://claude.ai/code/session_01OLD\x1b[39m\r\n" +
      "reconnected · https://claude.ai/code/session_01YNQtqrorWo2jWXyLqpbwb8\x1b[50;1H";
    expect(parseRemoteUrl(logs)).toBe(
      "https://claude.ai/code/session_01YNQtqrorWo2jWXyLqpbwb8",
    );
    expect(parseRemoteUrl("/rc connecting…")).toBeNull();
  });

  it("ignores lines a wrapper script prints before the session list", () => {
    const banner =
      "mise ~/.config/mise/config.toml tools: claude@2.1.353\n[WARN] outdated\n";
    const list = JSON.stringify([{ cwd: "/repo", sessionId: "s1" }], null, 2);
    expect(parseAgents(banner + list).map((a) => a.sessionId)).toEqual(["s1"]);
    expect(parseAgents(`${banner}[]\n`)).toEqual([]);
    expect(() => parseAgents(banner)).toThrow("printed no session list");
  });

  it("parses `claude agents --json`, skipping malformed entries", () => {
    const entries = parseAgents(
      JSON.stringify([
        {
          id: "ba084a19",
          cwd: "/repo",
          kind: "background",
          startedAt: 5,
          sessionId: "s1",
          name: "A",
          state: "done",
        },
        {
          pid: 7,
          cwd: "/x",
          kind: "interactive",
          startedAt: 6,
          sessionId: "s2",
          status: "busy",
        },
        { cwd: "/broken" },
      ]),
    );
    expect(entries).toEqual([
      {
        id: "ba084a19",
        pid: null,
        cwd: "/repo",
        kind: "background",
        startedAt: 5,
        sessionId: "s1",
        name: "A",
        status: null,
        state: "done",
      },
      {
        id: null,
        pid: 7,
        cwd: "/x",
        kind: "interactive",
        startedAt: 6,
        sessionId: "s2",
        name: null,
        status: "busy",
        state: null,
      },
    ]);
    expect(() => parseAgents("{}")).toThrow();
  });

  it.each([
    [undefined, "missing"],
    [agent({ pid: null }), "stopped"],
    [agent({ status: "busy", state: "working" }), "working"],
    [agent({ status: "idle", state: "working" }), "idle"],
    [agent({ state: "blocked" }), "waiting"],
    [agent({ state: "done" }), "idle"],
  ] as const)("maps %o to %s", (entry, status) => {
    expect(agentStatus(entry)).toBe(status);
  });
});

describe("conversationLost", () => {
  const gone = () => false;

  it("notices that Claude deleted a conversation", () => {
    const { sessionId } = stored();
    const known = stored({ conversedId: sessionId });
    expect(conversationLost(known, gone)).toBe(true);
    expect(conversationLost(known, () => true)).toBe(false);
    expect(
      conversationLost(stored({ previousSessionIds: [sessionId] }), gone),
    ).toBe(true);
  });

  it("isn't so for a session nothing was said in yet", () => {
    expect(conversationLost(stored(), gone)).toBe(false);
    expect(
      conversationLost(
        stored({ conversedId: "earlier", previousSessionIds: ["earlier"] }),
        gone,
      ),
    ).toBe(false);
  });
});

describe("sessionContinuing", () => {
  const old = "eebe754f-caf1-4f54-adbf-7baba79e48b1";
  const resumed = stored({
    key: "resumed",
    sessionId: "11111111-1111-4111-8111-111111111111",
    previousSessionIds: [old],
  });
  // Restarted without the old transcript in sight, so it began anew.
  const restarted = stored({
    key: "restarted",
    sessionId: "24d167e9-980f-4d05-a31e-742163a2bf72",
    previousSessionIds: [old],
  });

  it("reopens the session that carries the conversation on", () => {
    expect(sessionContinuing([resumed], old, () => true)?.key).toBe("resumed");
    expect(
      sessionContinuing([stored({ sessionId: old })], old, () => false)?.key,
    ).toBe("k1");
  });

  it("passes over a session that started over empty", () => {
    expect(
      sessionContinuing([restarted, resumed], old, (s) => s.key !== "restarted")
        ?.key,
    ).toBe("resumed");
    expect(sessionContinuing([restarted], old, () => false)).toBeUndefined();
  });
});

describe("reconcile", () => {
  const none = new Set<string>();

  it("brings back what was running before Bessel started", () => {
    const sessions = [
      stored({ key: "stopped" }),
      stored({ key: "gone", bgId: "deadbeef" }),
      stored({ key: "running", bgId: "c0ffee00" }),
      stored({ key: "ended", bgId: "0ddba11a", endedAt: 2 }),
    ];
    const agents = new Map([
      ["ba084a19", agent({ pid: null })],
      ["c0ffee00", agent({ id: "c0ffee00" })],
    ]);
    expect(
      reconcile(sessions, agents, {
        startup: true,
        pending: none,
        known: none,
      }),
    ).toEqual([
      { kind: "respawn", key: "stopped" },
      { kind: "resume", key: "gone" },
    ]);
  });

  it("leaves a session Claude put to sleep, and ends one it no longer has", () => {
    const asleep = new Map([["ba084a19", agent({ pid: null })]]);
    const watching = {
      startup: false,
      pending: none,
      known: new Set(["k1"]),
    };
    expect(reconcile([stored()], asleep, watching)).toEqual([]);
    expect(reconcile([stored()], new Map(), watching)).toEqual([
      { kind: "end", key: "k1" },
    ]);
  });

  it("doesn't end a session Claude never had", () => {
    expect(
      reconcile([stored()], new Map(), {
        startup: false,
        pending: none,
        known: none,
      }),
    ).toEqual([]);
  });

  it("leaves sessions Bessel is still starting alone", () => {
    expect(
      reconcile([stored()], new Map(), {
        startup: false,
        pending: new Set(["k1"]),
        known: new Set(["k1"]),
      }),
    ).toEqual([]);
  });
});

it("keeps only recent ended sessions", () => {
  const day = 24 * 60 * 60 * 1000;
  const sessions = [
    stored({ key: "active" }),
    stored({ key: "old", endedAt: 0 }),
    stored({ key: "recent", endedAt: 20 * day }),
    stored({ key: "newest", endedAt: 21 * day }),
  ];
  expect(
    pruneEnded(sessions, 21 * day, { maxAgeMs: 14 * day, maxCount: 1 }).map(
      (s) => s.key,
    ),
  ).toEqual(["active", "newest"]);
});

describe("transcripts", () => {
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "bessel-claude-"));
    vi.spyOn(os, "homedir").mockReturnValue(home);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(home, { recursive: true, force: true });
  });

  function writeTranscript(
    cwd: string,
    sessionId: string,
    lines: object[],
    mtime: number,
  ) {
    const dir = path.join(
      home,
      ".claude",
      "projects",
      cwd.replace(/[^A-Za-z0-9]/g, "-"),
    );
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${sessionId}.jsonl`);
    fs.writeFileSync(
      file,
      `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`,
    );
    fs.utimesSync(file, mtime, mtime);
    return file;
  }

  it("counts a transcript as a conversation only once it holds a message", () => {
    const id = "22222222-2222-4222-8222-222222222222";
    expect(transcriptHasConversation("/repo", id)).toBe(false);

    const meta = [
      { type: "custom-title", customTitle: "repo" },
      { type: "mode", mode: "normal" },
      { type: "system", subtype: "bridge_status" },
    ];
    writeTranscript("/repo", id, meta, 1);
    expect(transcriptHasConversation("/repo", id)).toBe(false);

    writeTranscript("/repo", id, [...meta, { type: "user", message: {} }], 1);
    expect(transcriptHasConversation("/repo", id)).toBe(true);
    writeTranscript(
      "/repo",
      id,
      [...meta, { type: "assistant", message: {} }],
      1,
    );
    expect(transcriptHasConversation("/repo", id)).toBe(true);
  });

  it("takes a transcript too long to scan as a conversation", () => {
    const id = "33333333-3333-4333-8333-333333333333";
    writeTranscript(
      "/repo",
      id,
      [{ type: "file-history-snapshot", snapshot: "x".repeat(300 * 1024) }],
      1,
    );
    expect(transcriptHasConversation("/repo", id)).toBe(true);
  });

  it("titles a conversation like Claude's resume picker", () => {
    const file = writeTranscript(
      "/repo",
      "11111111-1111-4111-8111-111111111111",
      [
        { type: "last-prompt", lastPrompt: "fix   the\nbug" },
        { type: "ai-title", aiTitle: "Calendar bug" },
        { type: "custom-title", customTitle: "My title" },
      ],
      1,
    );
    expect(transcriptTitle(file)).toBe("My title");
  });

  it("lists a project's conversations newest first, skipping empty ones", () => {
    const said = { type: "user", message: { content: "hi" } };
    writeTranscript(
      "/repo",
      "11111111-1111-4111-8111-111111111111",
      [said, { type: "last-prompt", lastPrompt: "older" }],
      100,
    );
    writeTranscript(
      "/repo",
      "22222222-2222-4222-8222-222222222222",
      [said, { type: "ai-title", aiTitle: "Newer" }],
      200,
    );
    writeTranscript(
      "/repo",
      "33333333-3333-4333-8333-333333333333",
      [{ type: "mode" }],
      300,
    );
    // Named when it started, but nothing was ever said in it.
    writeTranscript(
      "/repo",
      "99999999-9999-4999-8999-999999999999",
      [{ type: "custom-title", customTitle: "Newer" }, { type: "mode" }],
      400,
    );

    expect(listConversations("/repo", 10)).toEqual([
      {
        sessionId: "22222222-2222-4222-8222-222222222222",
        title: "Newer",
        updatedAt: 200_000,
      },
      {
        sessionId: "11111111-1111-4111-8111-111111111111",
        title: "older",
        updatedAt: 100_000,
      },
    ]);
    expect(listConversations("/elsewhere", 10)).toEqual([]);
  });

  it("fills the limit with conversations, past newer empty transcripts", () => {
    const said = { type: "user", message: { content: "hi" } };
    writeTranscript(
      "/repo",
      "11111111-1111-4111-8111-111111111111",
      [said, { type: "ai-title", aiTitle: "Older" }],
      100,
    );
    writeTranscript(
      "/repo",
      "22222222-2222-4222-8222-222222222222",
      [said, { type: "ai-title", aiTitle: "Newer" }],
      200,
    );
    writeTranscript(
      "/repo",
      "33333333-3333-4333-8333-333333333333",
      [{ type: "custom-title", customTitle: "Aborted" }],
      300,
    );

    expect(listConversations("/repo", 2).map((c) => c.title)).toEqual([
      "Newer",
      "Older",
    ]);
    expect(listConversations("/repo", 1).map((c) => c.title)).toEqual([
      "Newer",
    ]);
  });

  it("keeps conversations that moved into one of the project's worktrees", () => {
    const moved = "44444444-4444-4444-8444-444444444444";
    writeTranscript(
      "/repo",
      "11111111-1111-4111-8111-111111111111",
      [
        { type: "user", message: {} },
        { type: "ai-title", aiTitle: "Here" },
      ],
      100,
    );
    writeTranscript(
      "/repo/.claude/worktrees/gone",
      moved,
      [
        { type: "user", message: {} },
        { type: "ai-title", aiTitle: "Moved" },
      ],
      200,
    );
    // Another project whose name merely starts with this one's.
    writeTranscript(
      "/repo-other",
      "55555555-5555-4555-8555-555555555555",
      [{ type: "ai-title", aiTitle: "Not ours" }],
      300,
    );

    expect(
      listConversations("/repo", 10).map((c) => [c.sessionId, c.title]),
    ).toEqual([
      [moved, "Moved"],
      ["11111111-1111-4111-8111-111111111111", "Here"],
    ]);
    expect(transcriptExists("/repo", moved)).toBe(true);
    expect(transcriptHasConversation("/repo", moved)).toBe(true);
    expect(transcriptExists("/repo-other", moved)).toBe(false);
    expect(listConversations("/repo", 10)[0]?.worktree).toBe("gone");
  });

  const user = (content: unknown, extra: object = {}) => ({
    type: "user",
    timestamp: "2026-10-31T01:00:00.000Z",
    message: { content },
    ...extra,
  });
  const assistant = (content: unknown) => ({
    type: "assistant",
    timestamp: "2026-10-31T01:00:05.000Z",
    message: { content },
  });
  const text = (t: string) => [{ type: "text", text: t }];

  it("previews what was asked and Claude's last word on it", () => {
    const id = "66666666-6666-4666-8666-666666666666";
    writeTranscript(
      "/repo",
      id,
      [
        user("Fix the **login** bug"),
        assistant([{ type: "tool_use", id: "t1" }]),
        user([{ type: "tool_result", tool_use_id: "t1", content: "ok" }]),
        assistant(text("Looking into it.")),
        assistant(text("## Fixed\n\nThe `token` was stale.")),
        user("<system-reminder>ignore</system-reminder>", { isMeta: true }),
        user("<task-notification>done</task-notification>"),
        user(
          "<command-name>/review</command-name>\n<command-args>high</command-args>",
        ),
        assistant(text("No response requested.")),
        user(text("thanks <system-reminder>x</system-reminder>")),
      ],
      1,
    );

    expect(transcriptPreview("/repo", id)).toEqual({
      opening: null,
      exchanges: [
        {
          prompt: "Fix the login bug",
          reply: "Fixed The token was stale.",
          at: Date.parse("2026-10-31T01:00:00.000Z"),
        },
        {
          prompt: "/review high",
          reply: null,
          at: Date.parse("2026-10-31T01:00:00.000Z"),
        },
        {
          prompt: "thanks",
          reply: null,
          at: Date.parse("2026-10-31T01:00:00.000Z"),
        },
      ],
    });
  });

  it("keeps a prompt that starts with markup", () => {
    const id = "99999999-9999-4999-8999-999999999999";
    writeTranscript(
      "/repo",
      id,
      [
        user("Rename the button"),
        assistant(text("Renamed.")),
        user("<Button> no longer renders"),
        assistant(text("Fixed the import.")),
        user("<local-command-stdout>ok</local-command-stdout>"),
      ],
      1,
    );

    expect(
      transcriptPreview("/repo", id)?.exchanges.map((e) => [e.prompt, e.reply]),
    ).toEqual([
      ["Rename the button", "Renamed."],
      ["<Button> no longer renders", "Fixed the import."],
    ]);
  });

  it("reads back past bulky tool output, and names how it started", () => {
    const id = "77777777-7777-4777-8777-777777777777";
    const bulk = user([
      { type: "tool_result", tool_use_id: "t", content: "x".repeat(700_000) },
    ]);
    writeTranscript(
      "/repo",
      id,
      [
        user("<command-name>/model</command-name>"),
        user("first"),
        assistant(text("one")),
        user("second"),
        bulk,
        user("third"),
        bulk,
        user("fourth"),
        bulk,
        assistant(text("four")),
      ],
      1,
    );

    const preview = transcriptPreview("/repo", id);
    expect(preview?.opening).toBe("first");
    expect(preview?.exchanges.map((e) => [e.prompt, e.reply])).toEqual([
      ["second", null],
      ["third", null],
      ["fourth", "four"],
    ]);
    expect(
      transcriptPreview("/repo", "88888888-8888-4888-8888-888888888888"),
    ).toBeNull();
  });
});

describe("isSessionId", () => {
  it("accepts UUIDs only", () => {
    expect(isSessionId("1b4e28ba-2fa1-11d2-883f-0016d3cca427")).toBe(true);
    expect(isSessionId("../../etc/passwd")).toBe(false);
    expect(isSessionId("--dangerous-flag")).toBe(false);
    expect(isSessionId("1b4e28ba-2fa1-11d2-883f-0016d3cca427/x")).toBe(false);
    expect(isSessionId(undefined)).toBe(false);
  });
});

describe("appendTail", () => {
  it("keeps the most recent output within the cap", () => {
    expect(appendTail("abc", "def", 10)).toBe("abcdef");
    expect(appendTail("abc", "def", 4)).toBe("cdef");
  });
});

describe("sessionStatus", () => {
  const checkedNow = { checked: true, pending: false };

  it("is unknown, shown as starting, until Claude's sessions have been checked", () => {
    expect(
      sessionStatus(stored(), undefined, { checked: false, pending: false }),
    ).toBe("starting");
    expect(
      sessionStatus(stored(), agent(), { checked: false, pending: false }),
    ).toBe("starting");
  });

  it("follows Claude once checked, and waits on a session being woken", () => {
    expect(sessionStatus(stored(), agent(), checkedNow)).toBe("idle");
    expect(sessionStatus(stored(), agent({ pid: null }), checkedNow)).toBe(
      "stopped",
    );
    expect(sessionStatus(stored(), undefined, checkedNow)).toBe("missing");
    expect(
      sessionStatus(stored(), agent({ pid: null }), {
        checked: true,
        pending: true,
      }),
    ).toBe("starting");
  });

  it("doesn't say a fresh session needs you: it's waiting for its first message", () => {
    const blocked = agent({ state: "blocked" });
    expect(sessionStatus(stored(), blocked, checkedNow)).toBe("waiting");
    expect(
      sessionStatus(stored(), blocked, {
        ...checkedNow,
        spokenTo: false,
      }),
    ).toBe("idle");
    expect(
      sessionStatus(stored(), blocked, {
        ...checkedNow,
        spokenTo: true,
      }),
    ).toBe("waiting");
    expect(
      sessionStatus(stored(), agent({ status: "busy" }), {
        ...checkedNow,
        spokenTo: false,
      }),
    ).toBe("working");
  });

  it("keeps an ended session ended", () => {
    expect(
      sessionStatus(stored({ endedAt: 5 }), agent(), {
        checked: false,
        pending: true,
      }),
    ).toBe("ended");
  });
});

describe("hasUnsentInput", () => {
  const after = (...keys: string[]) => keys.reduce(hasUnsentInput, false);

  it("is so from typing, pasting or bringing back a message until it's sent", () => {
    expect(after("h", "i")).toBe(true);
    expect(after("\x1b[200~line\r\x1b[201~")).toBe(true);
    expect(after("\x1b[A")).toBe(true);
    expect(after("h", "\x1b\r")).toBe(true);
    expect(after("h", "\\\r")).toBe(true);
    expect(after("h", "\r")).toBe(false);
    expect(after("hi\r")).toBe(false);
    expect(after("h", "\x03")).toBe(false);
  });

  it("isn't changed by what the terminal reports by itself", () => {
    for (const report of ["\x1b[I", "\x1b[<0;1;1M", "\x1b[?1;2c", "\x1b"]) {
      expect(after(report)).toBe(false);
      expect(after("h", report)).toBe(true);
    }
  });
});
