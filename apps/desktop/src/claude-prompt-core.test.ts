import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  findOriginalPrompt,
  originalPromptIn,
  parsePromptSetting,
  promptArgs,
  promptId,
  readPromptSetting,
  sentPromptId,
  writePromptSetting,
} from "./claude-prompt-core.js";

let home: string;
let files: string;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "bessel-prompt-"));
  files = path.join(home, "prompts");
  vi.spyOn(os, "homedir").mockReturnValue(home);
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(home, { recursive: true, force: true });
});

function shape(...blocks: string[]): string {
  return JSON.stringify({
    type: "api-request-shape",
    shape: {
      system: ["You are Claude Code.", ...blocks].map((text) => ({
        type: "text",
        text,
      })),
    },
  });
}

function passed(args: string[]): string {
  expect(args[0]).toBe("--system-prompt-file");
  return fs.readFileSync(args[1] as string, "utf8");
}

const memoryOf = (dir: string) =>
  path.join(
    home,
    ".claude/projects",
    dir.replace(/[^A-Za-z0-9]/g, "-"),
    "memory/",
  );

describe("prompt setting", () => {
  it("uses Claude's own prompt until one is saved", () => {
    const file = path.join(home, "prompt.json");
    const setting = readPromptSetting(file);
    expect(setting).toEqual({ enabled: false, text: "" });
    expect(promptArgs(setting, home, files)).toEqual([]);

    writePromptSetting(file, { enabled: true, text: "Be brief." });
    expect(readPromptSetting(file)).toEqual({
      enabled: true,
      text: "Be brief.",
    });
  });

  it("keeps the text while off, and is never on without any", () => {
    expect(parsePromptSetting({ enabled: false, text: "Mine" })).toEqual({
      enabled: false,
      text: "Mine",
    });
    expect(promptArgs({ enabled: false, text: "Mine" }, home, files)).toEqual(
      [],
    );
    expect(parsePromptSetting({ enabled: true, text: " \n" }).enabled).toBe(
      false,
    );
  });

  it("doesn't change the file a running session was started with", () => {
    const first = promptArgs({ enabled: true, text: "One" }, home, files);
    const second = promptArgs({ enabled: true, text: "Two" }, home, files);
    expect(passed(first)).toContain("One");
    expect(passed(second)).toContain("Two");
  });

  it("tells which prompt was sent", () => {
    const setting = { enabled: true, text: "One {{memory_dir}} \n" };
    const sent = `You are Claude Code.\n\n${passed(promptArgs(setting, home, files)).trim()}`;
    const id = promptId(setting, home);
    expect(id).toBeTruthy();
    expect(sentPromptId(sent, setting, home)).toBe(id);
    expect(sentPromptId(sent, { ...setting, text: "Two" }, home)).toBe("other");
    expect(sentPromptId(sent, { ...setting, enabled: false }, home)).toBe(
      "other",
    );
    expect(sentPromptId("Claude's own", setting, home)).toBe("");
    expect(promptId({ ...setting, enabled: false }, home)).toBe("");
  });

  it("points at the repository's memory, from a folder or worktree of it too", () => {
    const repo = path.join(home, "code", "app");
    const worktree = path.join(home, "elsewhere");
    fs.mkdirSync(path.join(repo, ".git"), { recursive: true });
    fs.mkdirSync(path.join(repo, "src"));
    fs.mkdirSync(worktree);
    fs.writeFileSync(
      path.join(worktree, ".git"),
      `gitdir: ${repo}/.git/worktrees/elsewhere\n`,
    );
    const setting = { enabled: true, text: "Memory: {{memory_dir}}" };
    for (const cwd of [repo, path.join(repo, "src"), worktree])
      expect(passed(promptArgs(setting, cwd, files))).toContain(
        `Memory: ${memoryOf(repo)}`,
      );
    expect(fs.existsSync(memoryOf(repo))).toBe(true);
    expect(passed(promptArgs(setting, home, files))).toContain(
      `Memory: ${memoryOf(home)}`,
    );
  });
});

describe("Claude's own prompt", () => {
  it("leaves out the opening line and the session's own paths", () => {
    expect(
      originalPromptIn(
        shape(
          "\nBe useful.",
          "Memory at `/home/me/.claude/projects/-home-me-app/memory/`.\n\n# Background Session\n\nUse `$CLAUDE_JOB_DIR/tmp` (`/home/me/.claude/jobs/ab12/tmp`) for files.",
        ),
      ),
    ).toBe(
      "Be useful.\n\nMemory at `{{memory_dir}}`.\n\n# Background Session\n\nUse `$CLAUDE_JOB_DIR/tmp` for files.",
    );
  });

  it("finds the newest one, skipping other prompts and the user's own", async () => {
    const projects = path.join(home, ".claude", "projects");
    const write = (name: string, age: number, ...lines: string[]) => {
      const dir = path.join(projects, name);
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, "s.jsonl");
      fs.writeFileSync(file, `${lines.join("\n")}\n`);
      const at = new Date(Date.UTC(2026, 0, 10 - age));
      fs.utimesSync(file, at, at);
    };
    expect(await findOriginalPrompt(projects)).toBeNull();

    const own = promptArgs(
      { enabled: true, text: "Mine\n# Background Session" },
      home,
      files,
    );
    write("own", 0, shape(passed(own)));
    write("subagent", 1, '{"type":"user"}', shape("Search the code."));
    write(
      "newer",
      2,
      shape("First\n# Background Session"),
      shape("Latest\n# Background Session"),
    );
    write("older", 3, shape("Old\n# Background Session"));

    expect(await findOriginalPrompt(projects)).toBe(
      "Latest\n# Background Session",
    );
  });
});
