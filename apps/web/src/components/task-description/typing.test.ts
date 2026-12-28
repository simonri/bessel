// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";
import { descriptionExtensions } from "./extensions";
import { parseMarkdown, writeMarkdown } from "./markdown";

let editor: Editor;
afterEach(() => editor.destroy());

function open(markdown = "") {
  editor = new Editor({
    element: document.createElement("div"),
    extensions: descriptionExtensions(null),
    content: parseMarkdown(markdown),
  });
  editor.commands.setTextSelection(editor.state.doc.content.size);
}

function press(key: string, shiftKey = false) {
  const event = new KeyboardEvent("keydown", { key, shiftKey });
  return editor.view.someProp("handleKeyDown", (handle) =>
    handle(editor.view, event),
  );
}

/** Types as a keyboard does: a new line is Enter, a tab is Tab. */
function type(text: string) {
  for (const char of text) {
    if (char === "\n") press("Enter");
    else if (char === "\t") press("Tab");
    else {
      const { from, to } = editor.state.selection;
      const insert = () => editor.state.tr.insertText(char, from, to);
      const handled = editor.view.someProp("handleTextInput", (handle) =>
        handle(editor.view, from, to, char, insert),
      );
      if (!handled) editor.view.dispatch(insert());
    }
  }
}

const saved = () => writeMarkdown(editor.state.doc);
const shown = () => editor.view.dom.textContent;

describe("writing a description", () => {
  it("makes a point of a dash and a space at once, and never shows the dash again", () => {
    open();
    type("- ");
    expect(editor.isActive("bulletList")).toBe(true);
    expect(shown()).toBe("");

    type("Milk\nEggs");
    // The cursor is still on the last line.
    expect(shown()).toBe("MilkEggs");
    expect(saved()).toBe("- Milk\n- Eggs");
  });

  it("shows points that were saved as points, also with the cursor on their line", () => {
    open("- Milk\n- Eggs");
    editor.commands.focus("end");
    expect(shown()).toBe("MilkEggs");
    expect(editor.view.dom.querySelectorAll("li")).toHaveLength(2);
  });

  it("ends a list on Enter in an empty point", () => {
    open();
    type("- Milk\n\nThen home");
    expect(saved()).toBe("- Milk\n\nThen home");
  });

  it("moves a point in and out with Tab, and Tab never leaves a list", () => {
    open();
    type("- Food\n\tMilk");
    expect(saved()).toBe("- Food\n  - Milk");
    press("Tab", true);
    expect(saved()).toBe("- Food\n- Milk");

    open("- Food");
    expect(press("Tab")).toBe(true);
    open("Food");
    expect(press("Tab")).toBeFalsy();
  });

  it.each([
    ["[] Tape", "- [ ] Tape"],
    ["[ ] Tape\nPaint", "- [ ] Tape\n- [ ] Paint"],
    ["[x] Tape", "- [x] Tape"],
    ["- [ ] Tape", "- [ ] Tape"],
    ["1. One\nTwo", "1. One\n2. Two"],
    ["# Plan", "# Plan"],
    ["> Quote", "> Quote"],
    ["**bold** and *leaning* and `code`", "**bold** and *leaning* and `code`"],
  ])("formats %j as it's typed", (typed, markdown) => {
    open();
    type(typed);
    expect(saved()).toBe(markdown);
    expect(shown()).not.toMatch(/[[\]#>*`]/);
  });

  it("goes on in bold after Ctrl+B, spaces and all", () => {
    open();
    editor.commands.toggleBold();
    type("two words ");
    editor.commands.toggleBold();
    type("then not");
    expect(saved()).toBe("**two words** then not");
  });
});
