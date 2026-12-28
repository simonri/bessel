import { Extension, type Extensions, InputRule, Node } from "@tiptap/core";
import Link from "@tiptap/extension-link";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import StarterKit from "@tiptap/starter-kit";
import type { ImageMarker } from "./image-marker";

/** Draws the images: the editor only gives each one a place in the text. */
export interface ImageHost {
  show: (dom: HTMLElement, marker: ImageMarker) => void;
  hide: (dom: HTMLElement) => void;
}

const taskImage = (host: ImageHost | null) =>
  Node.create({
    name: "taskImage",
    group: "inline",
    inline: true,
    atom: true,
    selectable: false,
    addAttributes: () => ({
      id: { default: "", rendered: false },
      name: { default: "", rendered: false },
      width: { default: null, rendered: false },
      crop: { default: null, rendered: false },
    }),
    renderHTML: () => ["span", { "data-task-image": "" }],
    addNodeView() {
      return ({ node }) => {
        const dom = document.createElement("span");
        dom.contentEditable = "false";
        host?.show(dom, node.attrs as ImageMarker);
        return {
          dom,
          // The same place shows the changed image, so resizing it or finishing its upload doesn't load it again.
          update: (next) => {
            if (next.type !== node.type) return false;
            host?.show(dom, next.attrs as ImageMarker);
            return true;
          },
          destroy: () => host?.hide(dom),
          ignoreMutation: () => true,
          stopEvent: () => true,
        };
      };
    },
  });

/** Ticking off doesn't put the cursor in the text, which would open the keyboard on a phone. */
const Todo = TaskItem.extend({
  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement("li");
      dom.className = "flex gap-2";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.contentEditable = "false";
      box.className =
        "mt-[0.35em] size-3.5 shrink-0 cursor-pointer accent-primary";
      box.addEventListener("mousedown", (event) => event.preventDefault());
      box.addEventListener("change", () => {
        const pos = getPos();
        const item = pos === undefined ? null : editor.state.doc.nodeAt(pos);
        if (pos === undefined || !item) return;
        editor.view.dispatch(
          editor.state.tr.setNodeMarkup(pos, undefined, {
            ...item.attrs,
            checked: box.checked,
          }),
        );
      });
      const contentDOM = document.createElement("div");
      contentDOM.className = "min-w-0 flex-1";
      dom.append(box, contentDOM);
      const show = (item: typeof node) => {
        box.checked = item.attrs.checked;
        box.ariaLabel = item.firstChild?.textContent.trim() || "To do";
        return true;
      };
      show(node);
      return {
        dom,
        contentDOM,
        update: (next) => next.type === node.type && show(next),
        ignoreMutation: (mutation) =>
          mutation.type !== "selection" &&
          !contentDOM.contains(mutation.target),
      };
    };
  },
  // "[] " or "[ ] " makes a to-do of a line, and of the point it's in.
  addInputRules() {
    return [
      new InputRule({
        find: /^\s*\[([ xX]?)\]\s$/,
        handler: ({ range, match, chain }) => {
          chain()
            .deleteRange(range)
            .toggleTaskList()
            .updateAttributes("taskItem", { checked: /x/i.test(match[1]) })
            .run();
        },
      }),
    ];
  },
});

/** Says where it goes when it's pointed at, since only the short name shows. */
const Address = Link.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      title: {
        default: null,
        renderHTML: (link) => ({ title: link.href }),
      },
    };
  },
});

const BLOCKS = [
  "paragraph",
  "heading",
  "blockquote",
  "codeBlock",
  "horizontalRule",
  "bulletList",
  "orderedList",
  "taskList",
];

const behaviour = (onSubmit: () => void) =>
  Extension.create({
    name: "description",
    priority: 1000,
    // Written right below the block before it, without an empty line, so it's saved that way.
    addGlobalAttributes: () => [
      {
        types: BLOCKS,
        attributes: {
          tight: { default: false, rendered: false, keepOnSplit: false },
        },
      },
    ],
    addKeyboardShortcuts() {
      // Moves a point in or out, and never leaves the text from inside a list.
      const move = (command: "sinkListItem" | "liftListItem") => () => {
        const { editor } = this;
        const item = ["listItem", "taskItem"].find((name) =>
          editor.isActive(name),
        );
        if (!item) return false;
        editor.commands[command](item);
        return true;
      };
      return {
        "Mod-Enter": () => {
          onSubmit();
          return true;
        },
        Tab: move("sinkListItem"),
        "Shift-Tab": move("liftListItem"),
      };
    },
  });

const list = (className: string) => ({
  HTMLAttributes: { class: `my-1 ${className}` },
});

export const descriptionExtensions = (
  host: ImageHost | null,
  onSubmit: () => void = () => {},
): Extensions => [
  behaviour(onSubmit),
  StarterKit.configure({
    gapcursor: false,
    underline: false,
    dropcursor: { color: "var(--primary)" },
    paragraph: { HTMLAttributes: { class: "[&+p]:mt-2" } },
    bold: { HTMLAttributes: { class: "font-semibold text-strong" } },
    code: {
      HTMLAttributes: {
        class: "rounded-sm bg-white/[0.06] px-1 font-mono text-12",
      },
    },
    codeBlock: {
      HTMLAttributes: {
        class:
          "my-2 overflow-x-auto rounded-md bg-white/[0.03] px-3 py-2 font-mono text-12",
      },
    },
    blockquote: {
      HTMLAttributes: {
        class: "my-2 border-l-2 border-white/15 pl-3 text-soft",
      },
    },
    horizontalRule: { HTMLAttributes: { class: "my-3 border-white/10" } },
    bulletList: list("list-disc pl-5 marker:text-muted"),
    orderedList: list("list-decimal pl-5 marker:text-muted"),
    heading: {
      HTMLAttributes: {
        class: "mt-3 mb-1 text-15 font-semibold text-strong first:mt-0",
      },
    },
    link: false,
  }),
  Address.configure({
    HTMLAttributes: {
      target: "_blank",
      rel: "noopener noreferrer",
      class:
        "cursor-pointer text-info underline decoration-info/40 underline-offset-2 hover:decoration-info",
    },
    openOnClick: true,
    defaultProtocol: "https",
    protocols: ["mailto"],
    isAllowedUri: (url) => /^(?:https?:|mailto:)/i.test(url),
  }),
  TaskList.configure(list("")),
  Todo.configure({ nested: true }),
  taskImage(host),
];
