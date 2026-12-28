import type { JSONContent } from "@tiptap/core";
import { Node as Doc, type Mark, type Schema } from "@tiptap/pm/model";
import type { ListItem, Nodes, PhrasingContent, RootContent } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { shortLink } from "@/lib/linkify";
import { findMarkers, formatMarker, type ImageMarker } from "./image-marker";

const processor = unified()
  .use(remarkParse)
  .use(remarkGfm, { singleTilde: false })
  // What people type without meaning Markdown by it: it stays as text.
  .use(function plainText() {
    const data = this.data() as { micromarkExtensions?: unknown[] };
    data.micromarkExtensions = [
      ...(data.micromarkExtensions ?? []),
      {
        disable: {
          null: [
            "codeIndented",
            "definition",
            "htmlFlow",
            "htmlText",
            "setextUnderline",
          ],
        },
      },
    ];
  });

const LIST_LINE = /^\s*(?:[-*+]|\d{1,9}[.)])(?:\s|$)/;
const FENCE = /^\s*(?:```|~~~)/;

/** Markdown draws a line right below a list or quote into it. Here it's a line of its own, as it's written. */
function endListsAtPlainLines(text: string): string {
  let fenced = false;
  let inside = false;
  const lines: string[] = [];
  for (const line of text.split("\n")) {
    if (FENCE.test(line)) fenced = !fenced;
    else if (!fenced) {
      const starts = LIST_LINE.test(line) || line.startsWith(">");
      if (inside && !starts && /^\S/.test(line)) {
        lines.push("");
        inside = false;
      } else if (starts) inside = true;
      else if (line.trim() === "") inside = false;
    }
    lines.push(line);
  }
  return lines.join("\n");
}

const LINKED = /^(?:https?:|mailto:)/i;
const paragraph = (content: JSONContent[]): JSONContent => ({
  type: "paragraph",
  content,
});

/** The document a description's Markdown describes. What it has no place for stays as the text it was. */
export function parseMarkdown(markdown: string): JSONContent {
  const text = endListsAtPlainLines(markdown.replace(/\r\n?/g, "\n"));
  const source = (node: Nodes) =>
    text.slice(node.position?.start.offset, node.position?.end.offset);

  const plain = (value: string, marks: JSONContent["marks"]): JSONContent[] =>
    value
      .split("\n")
      .flatMap((line, i) => [
        ...(i > 0 ? [{ type: "hardBreak" }] : []),
        ...(line ? [{ type: "text", text: line, marks }] : []),
      ]);

  const inline = (
    nodes: readonly PhrasingContent[],
    marks: NonNullable<JSONContent["marks"]> = [],
  ): JSONContent[] =>
    nodes.flatMap((node): JSONContent[] => {
      const within = (type: string, attrs?: Record<string, unknown>) =>
        "children" in node
          ? inline(node.children, [...marks, { type, attrs }])
          : [];
      switch (node.type) {
        case "text":
          return plain(node.value, marks);
        case "break":
          return [{ type: "hardBreak" }];
        case "strong":
          return within("bold");
        case "emphasis":
          return within("italic");
        case "delete":
          return within("strike");
        case "inlineCode":
          return [
            {
              type: "text",
              text: node.value,
              marks: [...marks, { type: "code" }],
            },
          ];
        case "link": {
          if (!LINKED.test(node.url)) return plain(source(node), marks);
          const link = { type: "link", attrs: { href: node.url } };
          return source(node).startsWith("[")
            ? within("link", { href: node.url })
            : plain(shortLink(node.url), [...marks, link]);
        }
        case "image": {
          const marker = findMarkers(source(node))[0];
          if (!marker) return plain(source(node), marks);
          const { from, to, ...attrs } = marker;
          return [{ type: "taskImage", attrs }];
        }
        default:
          return plain(source(node), marks);
      }
    });

  const item = (node: ListItem): JSONContent => {
    // A box without a text isn't one in Markdown.
    const box = /^\S+\s+\[([ xX])\]\s*$/.exec(source(node));
    if (box)
      return {
        type: "taskItem",
        attrs: { checked: box[1] !== " " },
        content: [paragraph([])],
      };
    const content = blocks(node.children);
    if (content[0]?.type !== "paragraph") content.unshift(paragraph([]));
    return node.checked == null
      ? { type: "listItem", content }
      : { type: "taskItem", attrs: { checked: node.checked }, content };
  };

  const block = (node: RootContent): JSONContent[] => {
    switch (node.type) {
      case "paragraph":
        return [paragraph(inline(node.children))];
      case "heading":
        return [
          {
            type: "heading",
            attrs: { level: node.depth },
            content: inline(node.children),
          },
        ];
      case "blockquote":
        return [
          {
            type: "blockquote",
            content: node.children.length
              ? blocks(node.children)
              : [paragraph([])],
          },
        ];
      case "code":
        return [
          {
            type: "codeBlock",
            attrs: { language: node.lang ?? null },
            content: node.value ? [{ type: "text", text: node.value }] : [],
          },
        ];
      case "thematicBreak":
        return [{ type: "horizontalRule" }];
      case "list": {
        // One list may mix what's to be ticked off with what isn't; here they are lists of their own.
        const lists: JSONContent[] = [];
        let number = node.start ?? 1;
        for (const child of node.children) {
          const made = item(child);
          const type =
            made.type === "taskItem"
              ? "taskList"
              : node.ordered
                ? "orderedList"
                : "bulletList";
          const last = lists.at(-1);
          if (last?.type === type) last.content?.push(made);
          else
            lists.push({
              type,
              ...(type === "orderedList" ? { attrs: { start: number } } : {}),
              content: [made],
            });
          number++;
        }
        return lists;
      }
      default:
        return [paragraph(plain(source(node), []))];
    }
  };

  const blocks = (nodes: readonly RootContent[]): JSONContent[] =>
    nodes.flatMap((node, i) => {
      const made = block(node);
      const before = nodes[i - 1]?.position?.end.line;
      const tight = before && node.position?.start.line === before + 1;
      if (tight && made[0]) made[0].attrs = { ...made[0].attrs, tight };
      for (const list of made.slice(1))
        list.attrs = { ...list.attrs, tight: true };
      return made;
    });

  const content = blocks(processor.parse(text).children);
  return { type: "doc", content: content.length ? content : [paragraph([])] };
}

const isLink = (mark: Mark) => mark.type.name === "link";
/** The link's text is only its address, in full or in short. */
const isBare = (label: string, href: string) =>
  label === href || label === shortLink(href);

const needsAngles = (href: string) =>
  /\s/.test(href) || href.split("(").length !== href.split(")").length;

const WRAPS = ["link", "bold", "italic", "strike"] as const;
const ESCAPED = /[\\`*_~[\]<]/g;
const LINE_START = /^(\d{0,9})(?=[-+>#.)])/;

/** One line or paragraph as Markdown; `escaped` when plain characters could be read as formatting. */
function writeInline(parent: Doc, escaped: boolean): string {
  const write = (nodes: readonly Doc[], depth: number): string => {
    if (depth === WRAPS.length)
      return nodes
        .map((node) => {
          if (node.type.name === "hardBreak") return "\n";
          if (node.type.name === "taskImage")
            return formatMarker(node.attrs as ImageMarker);
          const text = node.text ?? "";
          if (node.marks.some((mark) => mark.type.name === "code")) {
            const longest = Math.max(
              0,
              ...(text.match(/`+/g) ?? []).map((run) => run.length),
            );
            const fence = "`".repeat(longest + 1);
            const pad = /^`|`$/.test(text) ? " " : "";
            return `${fence}${pad}${text}${pad}${fence}`;
          }
          return escaped ? text.replace(ESCAPED, "\\$&") : text;
        })
        .join("");

    const type = WRAPS[depth];
    const markOf = (node: Doc) => node.marks.find((m) => m.type.name === type);
    let result = "";
    for (let i = 0; i < nodes.length; ) {
      const mark = markOf(nodes[i]);
      let end = i + 1;
      while (
        end < nodes.length &&
        (mark ? markOf(nodes[end])?.eq(mark) : !markOf(nodes[end]))
      )
        end++;
      const run = nodes.slice(i, end);
      const inner = write(run, depth + 1);
      i = end;
      const [, before, body, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner) ?? [
        "",
        "",
        inner,
        "",
      ];
      if (!mark || !body) result += inner;
      else if (type === "link") {
        const href = String(mark.attrs.href);
        const label = run.map((node) => node.text ?? "").join("");
        const bare = isBare(label.trim(), href);
        result += bare
          ? `${before}${escaped ? `<${href}>` : href.replace(/^mailto:/i, "")}${after}`
          : `${before}[${body}](${needsAngles(href) ? `<${href}>` : href})${after}`;
      } else {
        const wrap = { bold: "**", italic: escaped ? "_" : "*", strike: "~~" }[
          type
        ];
        result += `${before}${wrap}${body}${wrap}${after}`;
      }
    }
    return result;
  };

  const children: Doc[] = [];
  parent.forEach((child) => void children.push(child));
  const lines = write(children, 0)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line);
  return (
    escaped ? lines.map((line) => line.replace(LINE_START, "$1\\")) : lines
  ).join("\n");
}

/** What a paragraph says and how it looks, whatever way it's written. */
function meaning(parent: Doc): string {
  const parts: string[] = [];
  parent.forEach((node) => {
    if (node.type.name === "hardBreak") parts.push("\n");
    else if (node.type.name === "taskImage")
      parts.push(formatMarker(node.attrs as ImageMarker));
    else {
      const href = node.marks.find(isLink)?.attrs.href as string | undefined;
      const text = node.text ?? "";
      const marks = node.marks
        .map((mark) => (isLink(mark) ? `link:${href}` : mark.type.name))
        .sort()
        .join();
      const shown = href && isBare(text.trim(), href) ? href : text;
      for (const char of shown) if (char.trim()) parts.push(`${char}${marks}`);
    }
  });
  return parts.join("\u0000").replace(/^(?:\n\0)+|(?:\0\n)+$|^\n$/g, "");
}

const written = new WeakMap<Doc, string>();

/** Written the way people do when that reads back the same, and with its characters escaped when it doesn't. */
function inlineText(node: Doc, schema: Schema): string {
  const known = written.get(node);
  if (known !== undefined) return known;
  const simple = writeInline(node, false);
  const back = Doc.fromJSON(schema, parseMarkdown(simple));
  const same =
    back.childCount === 1 &&
    back.child(0).type.name === "paragraph" &&
    meaning(back.child(0)) === meaning(node);
  const text = same ? simple : writeInline(node, true);
  written.set(node, text);
  return text;
}

const indent = (text: string, by: string) =>
  text
    .split("\n")
    .map((line, i) => (i > 0 && line ? by + line : line))
    .join("\n");

const LISTS = new Set(["bulletList", "orderedList", "taskList"]);

/** Whether the block may follow the one before without an empty line, and still be a block of its own. */
function fitsBelow(node: Doc, before: Doc): boolean {
  if (before.type.name === "heading") return true;
  if (LISTS.has(before.type.name)) return LISTS.has(node.type.name);
  if (before.type.name !== "paragraph") return false;
  return node.type.name === "orderedList"
    ? node.attrs.start === 1
    : node.type.name !== "paragraph" && node.type.name !== "horizontalRule";
}

function writeBlocks(parent: Doc, inItem: boolean): string {
  let result = "";
  let before: Doc | null = null;
  parent.forEach((node) => {
    const text = writeBlock(node);
    // Markdown has no empty paragraphs.
    if (!text) return;
    if (before) {
      const tight =
        (inItem && LISTS.has(node.type.name)) ||
        (node.attrs.tight && fitsBelow(node, before));
      result += tight ? "\n" : "\n\n";
    }
    result += text;
    before = node;
  });
  return result;
}

function writeBlock(node: Doc): string {
  switch (node.type.name) {
    case "heading": {
      const text = inlineText(node, node.type.schema).replace(/\n/g, " ");
      return text && `${"#".repeat(node.attrs.level)} ${text}`;
    }
    case "blockquote":
      return writeBlocks(node, false)
        .split("\n")
        .map((line) => (line ? `> ${line}` : ">"))
        .join("\n");
    case "codeBlock": {
      const longest = Math.max(
        2,
        ...(node.textContent.match(/`+/g) ?? []).map((run) => run.length),
      );
      const fence = "`".repeat(longest + 1);
      return `${fence}${node.attrs.language ?? ""}\n${node.textContent}\n${fence}`;
    }
    case "horizontalRule":
      return "---";
    case "bulletList":
    case "orderedList":
    case "taskList": {
      const items: string[] = [];
      node.forEach((item, _, i) => {
        const mark =
          node.type.name === "orderedList"
            ? `${(node.attrs.start ?? 1) + i}. `
            : "- ";
        const box =
          node.type.name === "taskList"
            ? `[${item.attrs.checked ? "x" : " "}] `
            : "";
        // An item that starts with a list of its own has nothing written on its first line.
        const empty = item.firstChild?.content.size === 0;
        const text = writeBlocks(item, true);
        const body = indent(
          empty && text ? `\n${text}` : text,
          " ".repeat(mark.length),
        );
        items.push(body ? mark + box + body : (mark + box).trimEnd());
      });
      return items.join("\n");
    }
    default:
      return inlineText(node, node.type.schema);
  }
}

/** The document as the Markdown that's saved, which Claude and the phone read as text. */
export const writeMarkdown = (doc: Doc): string => writeBlocks(doc, false);
