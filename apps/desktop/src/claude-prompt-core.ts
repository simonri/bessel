// The user's own system prompt for the Claude sessions Bessel starts.
// Kept free of Electron so it can be unit tested.
//
// Claude Code has no command that prints its system prompt, but records the one
// it sends in each conversation's transcript, as an `api-request-shape` entry
// (verified against Claude Code 2.1.353; undocumented).

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { requestLines } from "./claude-request-core.js";
import { claudeProjectDir } from "./claude-sessions-core.js";

export interface ClaudePromptSetting {
  enabled: boolean;
  /** Kept while disabled, so switching back doesn't lose it. */
  text: string;
}

const MAX_PROMPT_LENGTH = 200_000;
const MAX_TRANSCRIPTS = 40;
const SHAPE_PREFIX = '{"type":"api-request-shape"';
const SHAPE_START = Buffer.from(SHAPE_PREFIX);
/** Only prompts of background sessions, which is how Bessel runs Claude. */
const BACKGROUND_HEADING = "# Background Session";
/** Opens every prompt Bessel passes, to tell it from Claude's own in a transcript. */
const MARKER = "<!-- Custom system prompt from Bessel -->";
const MEMORY_DIR = "{{memory_dir}}";

const MEMORY_PATH_RE = /`[^`\n]*[\\/]projects[\\/][^`\n]*[\\/]memory[\\/]?`/g;
const JOB_DIR_RE = / \(`[^`\n]*[\\/]jobs[\\/][^`\n]*`\)/g;

export function parsePromptSetting(value: unknown): ClaudePromptSetting {
  const v = (typeof value === "object" && value !== null ? value : {}) as {
    enabled?: unknown;
    text?: unknown;
  };
  const text = typeof v.text === "string" ? v.text : "";
  if (text.length > MAX_PROMPT_LENGTH)
    throw new Error("That prompt is too long");
  // Claude's API refuses a blank system prompt.
  return { enabled: v.enabled === true && text.trim() !== "", text };
}

export function readPromptSetting(file: string): ClaudePromptSetting {
  let content: string;
  try {
    content = fs.readFileSync(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT")
      return { enabled: false, text: "" };
    throw err;
  }
  return parsePromptSetting(JSON.parse(content));
}

export function writePromptSetting(
  file: string,
  value: unknown,
): ClaudePromptSetting {
  const setting = parsePromptSetting(value);
  writeAtomic(file, JSON.stringify(setting, null, 2));
  return setting;
}

function writeAtomic(file: string, content: string): void {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, content, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/** Claude keeps one memory per repository, shared by its worktrees and folders. */
function memoryDir(cwd: string): string {
  return `${path.join(claudeProjectDir(repositoryRoot(cwd) ?? cwd), "memory")}${path.sep}`;
}

function repositoryRoot(cwd: string): string | null {
  for (let dir = cwd; ; dir = path.dirname(dir)) {
    const git = path.join(dir, ".git");
    const stat = fs.statSync(git, { throwIfNoEntry: false });
    if (stat?.isDirectory()) return dir;
    if (stat) {
      const main = /^gitdir: (.+)[\\/]\.git[\\/]worktrees[\\/]/m.exec(
        fs.readFileSync(git, "utf8"),
      )?.[1];
      return main ?? dir;
    }
    if (path.dirname(dir) === dir) return null;
  }
}

function promptContent(setting: ClaudePromptSetting, cwd: string): string {
  const body = setting.text.replaceAll(MEMORY_DIR, () => memoryDir(cwd));
  return `${MARKER}\n${body}`;
}

/** Identifies the prompt sessions in `cwd` are started with; empty for Claude's own. */
export function promptId(setting: ClaudePromptSetting, cwd: string): string {
  if (!setting.enabled) return "";
  const hash = crypto.createHash("sha256").update(promptContent(setting, cwd));
  return hash.digest("hex").slice(0, 16);
}

/** The `promptId` of a system prompt that was sent; "other" for an earlier one of the user's. */
export function sentPromptId(
  system: string,
  setting: ClaudePromptSetting,
  cwd: string,
): string {
  if (!system.includes(MARKER)) return "";
  return setting.enabled && system.includes(promptContent(setting, cwd).trim())
    ? promptId(setting, cwd)
    : "other";
}

/**
 * The flags that make a session in `cwd` use the user's prompt; none for
 * Claude's own. The file is named by its content: a session reads it again
 * when it wakes, so a later edit must not change it.
 */
export function promptArgs(
  setting: ClaudePromptSetting,
  cwd: string,
  filesDir: string,
): string[] {
  if (!setting.enabled) return [];
  if (setting.text.includes(MEMORY_DIR))
    fs.mkdirSync(memoryDir(cwd), { recursive: true });
  const file = path.join(filesDir, `${promptId(setting, cwd)}.md`);
  fs.mkdirSync(filesDir, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(file)) writeAtomic(file, promptContent(setting, cwd));
  return ["--system-prompt-file", file];
}

/** Claude's own prompt in a transcript line, without what's specific to its session. */
export function originalPromptIn(line: string): string | null {
  if (!line.startsWith(SHAPE_PREFIX)) return null;
  let system: unknown;
  try {
    system = JSON.parse(line)?.shape?.system;
  } catch {
    return null;
  }
  if (!Array.isArray(system)) return null;
  // The first block says it's Claude Code; a custom prompt doesn't replace it.
  const text = system
    .slice(1)
    .map((block) => (typeof block?.text === "string" ? block.text.trim() : ""))
    .filter(Boolean)
    .join("\n\n");
  if (!text.includes(BACKGROUND_HEADING) || text.includes(MARKER)) return null;
  return text
    .replace(MEMORY_PATH_RE, () => `\`${MEMORY_DIR}\``)
    .replace(JOB_DIR_RE, "");
}

/** The prompt Claude most recently used on this computer, or null if none is recorded. */
export async function findOriginalPrompt(
  projects = path.join(os.homedir(), ".claude", "projects"),
): Promise<string | null> {
  for (const file of recentTranscripts(projects)) {
    let latest: string | null = null;
    for await (const { line } of requestLines(file))
      if (line.subarray(0, SHAPE_PREFIX.length).equals(SHAPE_START))
        latest = originalPromptIn(line.toString("utf8")) ?? latest;
    if (latest) return latest;
  }
  return null;
}

function recentTranscripts(projects: string): string[] {
  let dirs: string[];
  try {
    dirs = fs.readdirSync(projects);
  } catch {
    return [];
  }
  return dirs
    .flatMap((name) => {
      const dir = path.join(projects, name);
      if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory())
        return [];
      return fs
        .readdirSync(dir)
        .filter((f) => f.endsWith(".jsonl"))
        .map((f) => path.join(dir, f));
    })
    .map((file) => ({
      file,
      mtime: fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0,
    }))
    .sort((a, b) => b.mtime - a.mtime)
    .slice(0, MAX_TRANSCRIPTS)
    .map(({ file }) => file);
}
