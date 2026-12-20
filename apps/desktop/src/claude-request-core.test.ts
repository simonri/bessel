import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readLastRequest, requestLines } from "./claude-request-core.js";

let dir: string;
let file: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "bessel-request-"));
  file = path.join(dir, "t.jsonl");
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const write = (...records: object[]) =>
  fs.writeFileSync(file, records.map((r) => `${JSON.stringify(r)}\n`).join(""));

const shape = (hash: string, system: string) => ({
  type: "api-request-shape",
  shapeHash: hash,
  shape: {
    system: [
      { type: "text", text: "You are Claude Code." },
      { type: "text", text: system },
    ],
    tools: [
      { name: "Bash", description: "Runs it.", input_schema: { a: "å" } },
    ],
  },
});
const blob = (hash: string, role: string, content: unknown) => ({
  type: "api-request-blob",
  hash,
  message: { role, content },
});
const request = (id: string, rest: object) => ({
  type: "api-request",
  id,
  timestamp: "2026-12-20T10:00:00.000Z",
  querySource: "repl_main_thread",
  shapeHash: "s1",
  params: { model: "claude-opus-5-5" },
  ...rest,
});

describe("readLastRequest", () => {
  it("puts the last request together from those it builds on", async () => {
    write(
      { type: "user", message: "ö before" },
      shape("s1", "Old"),
      blob("a", "user", "Context"),
      blob("b", "user", [{ type: "text", text: "Hi" }]),
      blob("dropped", "assistant", "Interrupted"),
      request("r1", { keep: 0, tail: ["a", "b", "dropped"] }),
      shape("s2", "New"),
      blob("c", "assistant", [
        { type: "thinking", thinking: "", signature: "xyz" },
        { type: "tool_use", name: "Bash", input: { command: "ls" } },
      ]),
      request("r2", { base: "r1", keep: 2, tail: ["c"], shapeHash: "s2" }),
      blob("d", "user", [
        {
          type: "tool_result",
          content: [
            { type: "text", text: "file.txt" },
            { type: "image", source: { data: "AAAA" } },
          ],
        },
      ]),
      request("r3", { base: "r2", keep: 3, tail: ["d"], shapeHash: "s2" }),
      request("title", { querySource: "generate_title", tail: ["b"] }),
    );

    const last = await readLastRequest(file);

    expect(last).toMatchObject({
      at: Date.UTC(2026, 11, 20, 10),
      model: "claude-opus-5-5",
      system: "You are Claude Code.\n\nNew",
      otherMessages: 0,
    });
    expect(last?.tools).toEqual([
      { title: "Bash", text: 'Runs it.\n\n{\n  "a": "å"\n}' },
    ]);
    expect(last?.messages).toEqual([
      { title: "user", text: "Context" },
      { title: "user", text: "Hi" },
      {
        title: "assistant",
        text: '[Thinking]\n\n[Uses Bash]\n{\n  "command": "ls"\n}',
      },
      { title: "user", text: "[Result]\nfile.txt\n\n[Image]" },
    ]);
  });

  it("keeps only what a request rewound to", async () => {
    write(
      shape("s1", "S"),
      ...["a", "b", "c", "d"].map((h) => blob(h, "user", h)),
      request("r1", { tail: ["a", "b"] }),
      request("r2", { base: "r1", keep: 2, tail: ["c"] }),
      request("r3", { base: "r2", keep: 1, tail: ["d"] }),
    );
    expect((await readLastRequest(file))?.messages.map((m) => m.text)).toEqual([
      "a",
      "d",
    ]);
  });

  it("counts the messages it can't show", async () => {
    write(
      shape("s1", "S"),
      blob("b", "user", "Hi"),
      request("r2", { base: "gone", keep: 2, tail: ["b", "in the chat"] }),
    );
    const last = await readLastRequest(file);
    expect(last?.messages).toEqual([{ title: "user", text: "Hi" }]);
    expect(last?.otherMessages).toBe(3);
  });

  it("is null before anything was sent", async () => {
    write({ type: "mode", mode: "normal" });
    expect(await readLastRequest(file)).toBeNull();
  });
});

describe("requestLines", () => {
  it("finds the same lines however the file is cut up", async () => {
    write(
      blob("a", "user", "åäö ".repeat(20)),
      { type: "user", message: '{"type":"api-request"' },
      blob("b", "user", "x"),
      request("r", { tail: ["a"] }),
    );
    const bytes = fs.readFileSync(file);
    for (const size of [1, 7, 64, 1000, 1 << 20]) {
      const found: string[] = [];
      for await (const { line, offset, length } of requestLines(file, size)) {
        expect(bytes.subarray(offset, offset + length).equals(line)).toBe(true);
        found.push(JSON.parse(line.toString()).type);
      }
      expect(found).toEqual([
        "api-request-blob",
        "api-request-blob",
        "api-request",
      ]);
    }
  });
});
