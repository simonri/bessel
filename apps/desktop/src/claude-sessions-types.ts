// Shared shapes for the Claude sessions IPC surface. Mirror of
// apps/web/src/components/claude-sessions/claude-sessions-types.ts — keep both in sync.

/** One entry of `claude agents --json --all`. */
export interface ClaudeAgentEntry {
  /** Background sessions only — what `attach`/`stop`/`respawn` take. */
  id: string | null;
  /** Absent once a background session is stopped. */
  pid: number | null;
  cwd: string;
  kind: "background" | "interactive";
  startedAt: number;
  sessionId: string;
  name: string | null;
  status: string | null;
  state: string | null;
}

/** A background session Bessel started or adopted, persisted across restarts. */
export interface StoredClaudeSession {
  /** Bessel's own id — stable even when resuming gives Claude a new one. */
  key: string;
  bgId: string;
  sessionId: string;
  name: string;
  cwd: string;
  projectId?: string;
  createdAt: number;
  /** Set once the session was ended; it can still be resumed. */
  endedAt?: number;
  remoteUrl?: string;
  /** Earlier ids of this conversation: resuming continues it under a new one. */
  previousSessionIds?: string[];
  /** The session id known to hold a conversation, to notice if Claude deletes it. */
  conversedId?: string;
  /** Identifies the system prompt it was started with; empty for Claude's own. */
  promptId?: string;
  /** Claude reverts to the prompt a conversation began with unless told not to at every start. */
  promptSwitched?: boolean;
  /** Set when the prompt was changed under the conversation, until dismissed. */
  promptNotice?: { at: number; used?: boolean };
  /** When it was last started to continue its conversation, until something is said. */
  untouchedSince?: number;
  /** Something was typed in its terminal but not sent. */
  unsentInput?: boolean;
  /** Started outside Bessel, with flags Bessel doesn't know and a restart would drop. */
  adopted?: boolean;
}

/**
 * - working / waiting (for the user) / idle: running
 * - starting: Bessel just (re)started it
 * - stopped: asleep, without a process; continues when opened
 * - missing: Claude has no record of it
 * - ended: the user ended it
 */
export type ClaudeSessionStatus =
  | "working"
  | "waiting"
  | "idle"
  | "starting"
  | "stopped"
  | "missing"
  | "ended";

export interface ClaudeSessionView {
  key: string;
  bgId: string;
  sessionId: string;
  name: string;
  cwd: string;
  projectId: string | null;
  createdAt: number;
  endedAt: number | null;
  status: ClaudeSessionStatus;
  remoteUrl: string | null;
  /** Every id this conversation has had, current one first. */
  conversationIds: string[];
  /** Claude has deleted the conversation, so there is nothing to resume. */
  conversationLost: boolean;
  /** Null when the session simply runs with the current prompt. */
  prompt: ClaudePromptChange | null;
}

/**
 * Where a session is in changing to the system prompt now in settings. Claude
 * only reads it when started, so Bessel restarts the session in between.
 * - busy: changes once Claude isn't working or asking something
 * - unsent: held back, as text typed but not sent would be lost
 * - onResume: not running; changes when resumed
 * - next: changed, nothing sent with it yet
 * - using: changed and in use
 */
export interface ClaudePromptChange {
  state: "busy" | "unsent" | "onResume" | "next" | "using";
  /** Whether it is the user's own prompt, rather than back to Claude's. */
  custom: boolean;
}

/** A session running on this machine that Bessel didn't start. */
export interface ExternalClaudeSession {
  /** Present for background sessions, which Bessel can open and adopt. */
  bgId: string | null;
  sessionId: string;
  name: string | null;
  cwd: string;
  kind: "background" | "interactive";
  status: ClaudeSessionStatus;
  startedAt: number;
}

export interface ClaudeSessionsSnapshot {
  sessions: ClaudeSessionView[];
  external: ExternalClaudeSession[];
  /** False when the `claude` CLI couldn't be run or its output read. */
  available: boolean;
}

export interface ClaudeConversation {
  sessionId: string;
  title: string;
  updatedAt: number;
  /** The worktree the conversation moved into, if it did. */
  worktree?: string;
}

/** One turn of a past conversation: what was asked, and Claude's last word on it. */
export interface ClaudeExchange {
  /** Null when the turn began before the part of the transcript that was read. */
  prompt: string | null;
  reply: string | null;
  at: number;
}

/** Enough of a past conversation to tell it apart from others named alike. */
export interface ClaudeConversationPreview {
  /** The first prompt, unless it is already among `exchanges`. */
  opening: string | null;
  /** The last few exchanges, oldest first. */
  exchanges: ClaudeExchange[];
}

export interface CreateClaudeSessionInput {
  /** Empty for the home directory. */
  cwd: string;
  name: string;
  projectId?: string;
  /** Continue this past conversation instead of starting a new one. */
  resumeSessionId?: string;
}

/** One tool or message as it was sent. */
export interface ClaudeRequestPart {
  title: string;
  text: string;
}

/** Everything Claude Code last sent to Claude in a conversation. */
export interface ClaudeRequest {
  at: number;
  model: string | null;
  system: string;
  tools: ClaudeRequestPart[];
  /** What Claude Code added, such as CLAUDE.md, and the messages recorded with it. */
  messages: ClaudeRequestPart[];
  /** How many more messages went along: the chat's own, recorded elsewhere. */
  otherMessages: number;
}

export const UNTRUSTED_WORKSPACE_ERROR = "CLAUDE_UNTRUSTED_WORKSPACE";
export const CONVERSATION_LOST_ERROR = "CLAUDE_CONVERSATION_LOST";
