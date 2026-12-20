// Rebuilds what Claude Code last sent to Claude in a conversation.
// Kept free of Electron so it can be unit tested.
//
// The transcript records every request (verified against Claude Code 2.1.353;
// undocumented): `api-request-shape` holds the system prompt and tools,
// `api-request-blob` one message each, and `api-request` ties them together:
// the first `keep` messages of the request `base`, then those in `tail`. A
// message that is an ordinary transcript line as well (most replies and tool
// results) has no blob, and nothing says which line it is.

import fs from "node:fs";
import type {
  ClaudeRequest,
  ClaudeRequestPart,
} from "./claude-sessions-types.js";

const CHUNK_BYTES = 8 * 1024 * 1024;
const NEEDLE = Buffer.from('\n{"type":"api-request');
const NEWLINE = 10;
const HEAD_CHARS = 1_000;
const MAIN_SOURCE = "repl_main_thread";

interface RecordAt {
  offset: number;
  length: number;
}

interface RequestRecord {
  id: string;
  timestamp: string;
  querySource?: string;
  shapeHash: string;
  params?: { model?: string };
  base?: string;
  keep?: number;
  tail?: string[];
}

type Block = Record<string, unknown>;

/** Each `api-request…` line, found without reading the rest as text: transcripts run to gigabytes. */
export async function* requestLines(
  file: string,
  chunkBytes = CHUNK_BYTES,
): AsyncGenerator<RecordAt & { line: Buffer }> {
  const handle = await fs.promises.open(file, "r");
  try {
    // A newline before the file lets its first line match too.
    let buffer: Buffer = Buffer.from("\n");
    let start = -1;
    let position = 0;
    for (;;) {
      const chunk = Buffer.allocUnsafe(chunkBytes);
      const { bytesRead } = await handle.read(chunk, 0, chunkBytes, position);
      if (bytesRead === 0) return;
      position += bytesRead;
      buffer = Buffer.concat([buffer, chunk.subarray(0, bytesRead)]);
      let keepFrom = Math.max(0, buffer.length - NEEDLE.length + 1);
      for (let at = buffer.indexOf(NEEDLE); at !== -1; ) {
        const end = buffer.indexOf(NEWLINE, at + 1);
        if (end === -1) {
          keepFrom = at;
          break;
        }
        yield {
          offset: start + at + 1,
          length: end - at - 1,
          line: buffer.subarray(at + 1, end),
        };
        at = buffer.indexOf(NEEDLE, end);
        keepFrom = Math.max(keepFrom, end);
      }
      start += keepFrom;
      buffer = buffer.subarray(keepFrom);
    }
  } finally {
    await handle.close();
  }
}

function field(line: Buffer, name: string): string | undefined {
  const head = line.toString("utf8", 0, HEAD_CHARS);
  return new RegExp(`"${name}":"([^"]+)"`).exec(head)?.[1];
}

/** The last request of the conversation itself, or null if none is recorded. */
export async function readLastRequest(
  file: string,
): Promise<ClaudeRequest | null> {
  const requests = new Map<string, RequestRecord>();
  const shapes = new Map<string, RecordAt>();
  const blobs = new Map<string, RecordAt>();
  let last: RequestRecord | null = null;
  for await (const { line, offset, length } of requestLines(file)) {
    const type = field(line, "type");
    const hash = field(
      line,
      type === "api-request-shape" ? "shapeHash" : "hash",
    );
    if (type === "api-request-shape" && hash)
      shapes.set(hash, { offset, length });
    else if (type === "api-request-blob" && hash)
      blobs.set(hash, { offset, length });
    else if (type === "api-request") {
      const request = parse<RequestRecord>(line.toString("utf8"));
      if (!request) continue;
      requests.set(request.id, request);
      if (request.querySource === MAIN_SOURCE) last = request;
    }
  }
  if (!last) return null;

  const { hashes, unknown } = messagesOf(last, requests);
  const handle = await fs.promises.open(file, "r");
  try {
    const read = async <T>(at: RecordAt | undefined): Promise<T | null> => {
      if (!at) return null;
      const buffer = Buffer.alloc(at.length);
      await handle.read(buffer, 0, at.length, at.offset);
      return parse<T>(buffer.toString("utf8"));
    };
    const shape = (
      await read<{ shape?: { system?: unknown; tools?: Block[] } }>(
        shapes.get(last.shapeHash),
      )
    )?.shape;
    const messages: ClaudeRequestPart[] = [];
    let otherMessages = unknown;
    for (const hash of hashes) {
      const message = (
        await read<{ message?: { role?: string; content?: unknown } }>(
          blobs.get(hash),
        )
      )?.message;
      if (!message) {
        otherMessages++;
        continue;
      }
      messages.push({
        title: message.role ?? "message",
        text: contentText(message.content),
      });
    }
    return {
      at: Date.parse(last.timestamp),
      model: last.params?.model ?? null,
      system: contentText(shape?.system),
      tools: (shape?.tools ?? []).map((tool) => ({
        title: String(tool.name ?? tool.type ?? "tool"),
        text: [
          tool.description,
          tool.input_schema && JSON.stringify(tool.input_schema, null, 2),
        ]
          .filter(Boolean)
          .join("\n\n"),
      })),
      messages,
      otherMessages,
    };
  } finally {
    await handle.close();
  }
}

function messagesOf(
  last: RequestRecord,
  requests: ReadonlyMap<string, RequestRecord>,
): { hashes: string[]; unknown: number } {
  const hashes: string[] = [];
  // Walked back from the last request: each earlier one only adds the
  // messages before those already known.
  let request: RequestRecord | undefined = last;
  let needed = Number.POSITIVE_INFINITY;
  const seen = new Set<string>();
  while (request && !seen.has(request.id)) {
    seen.add(request.id);
    const keep: number = request.base ? (request.keep ?? 0) : 0;
    if (needed > keep)
      hashes.unshift(...(request.tail ?? []).slice(0, needed - keep));
    needed = Math.min(needed, keep);
    request =
      needed > 0 && request.base ? requests.get(request.base) : undefined;
  }
  return { hashes, unknown: needed };
}

function parse<T>(json: string): T | null {
  try {
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block: Block) => blockText(block))
    .filter((text) => text.trim())
    .join("\n\n");
}

function blockText(block: Block): string {
  switch (block.type) {
    case "text":
      return String(block.text ?? "");
    case "thinking":
      return `[Thinking]\n${String(block.thinking ?? "")}`.trim();
    case "redacted_thinking":
      return "[Thinking]";
    case "tool_use":
      return `[Uses ${String(block.name)}]\n${JSON.stringify(block.input, null, 2)}`;
    case "tool_result":
      return `[Result]\n${contentText(block.content)}`;
    case "image":
    case "document":
      return `[${block.type === "image" ? "Image" : "Document"}]`;
    default:
      return JSON.stringify(block, null, 2);
  }
}
