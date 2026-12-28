// @vitest-environment jsdom
import { getSchema } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { descriptionExtensions } from "./extensions";
import { parseMarkdown, writeMarkdown } from "./markdown";

const schema = getSchema(descriptionExtensions(null));
const read = (markdown: string) => {
  const doc = schema.nodeFromJSON(parseMarkdown(markdown));
  doc.check();
  return doc;
};
const blocks = (markdown: string) =>
  read(markdown).content.content.map((node) => node.type.name);

describe("a description's Markdown", () => {
  it.each([
    "One line\nand the next\n\nAnother paragraph",
    "Buy:\n- Milk\n- Eggs",
    "Buy:\n\n- Milk\n  - Oat\n- Eggs",
    "- [x] Buy paint\n- [ ] Tape the edges\n- Ask **Johan** about the ladder",
    "- [ ]\n- [x]",
    "3. Three\n4. Four",
    "# Plan\nFirst **bold *and leaning***, then ~~gone~~ and `a_b*c`",
    "> Quoted\n>\n> - with a point",
    "```ts\nconst a = `x`;\n\n- not a point\n```",
    "Above\n\n---\n\nBelow",
    "See https://x.se/spec, or [the shop](https://x.se/a_(b)?c=1) or anna@x.se.",
    "![shot|x.png|180|crop=35,10,30,80](attachment:a1) ![b_c.png](attachment:pending:1)",
    "[2026-12-26] Started",
    "| a | b |\n|---|---|\n| 1 | 2 |",
    "<b>not bold</b> &c, snake_case_name, 2 * 3 * 4, C:\\temp and ~5 or ~6",
    "![elsewhere](https://x.se/a.png)",
    "[link][1]\n\n[1]: https://x.se",
  ])("comes back as it was written: %j", (markdown) => {
    expect(writeMarkdown(read(markdown))).toBe(markdown);
  });

  it("keeps a line right below a list out of the list", () => {
    expect(blocks("- Milk\n[2026-12-26] Bought")).toEqual([
      "bulletList",
      "paragraph",
    ]);
  });

  it("shows an address by its short name and saves it whole", () => {
    const doc = read("https://www.x.se/a/spec");
    expect(doc.textContent).toBe("x.se/a/spec");
    expect(writeMarkdown(doc)).toBe("https://www.x.se/a/spec");
  });

  it("never makes a link that could run something", () => {
    const text = "[press](javascript:alert(1))";
    expect(read(text).firstChild?.firstChild?.marks).toEqual([]);
    expect(writeMarkdown(read(text))).toBe(text);
  });

  it("escapes what someone wrote as plain text only when it would read as something else", () => {
    const text = (value: string) =>
      schema.node("doc", null, [
        schema.node("paragraph", null, [schema.text(value)]),
      ]);
    for (const value of ["- not a point", "**stars**", "# no heading", "1. no"])
      expect(read(writeMarkdown(text(value))).textContent).toBe(value);
    expect(writeMarkdown(text("- not a point"))).toBe("\\- not a point");
    expect(writeMarkdown(text("a_b_c - d"))).toBe("a_b_c - d");
  });

  it("puts spaces at the edge of bold text outside of it, where Markdown needs them", () => {
    const doc = schema.node("doc", null, [
      schema.node("paragraph", null, [
        schema.text("very ", [schema.mark("bold")]),
        schema.text("good"),
      ]),
    ]);
    expect(writeMarkdown(doc)).toBe("**very** good");
  });
});
