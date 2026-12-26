import { ensureSyntaxTree } from "@codemirror/language";
import {
  type EditorState,
  type Extension,
  Facet,
  type Range,
  StateEffect,
  StateField,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  WidgetType,
} from "@codemirror/view";
import { linkify, shortLink } from "@/lib/linkify";
import { findMarkers, type ImageMarker } from "./image-marker";

/** Draws the images: the editor only gives each one a place in the text. */
export interface ImageHost {
  show: (dom: HTMLElement, marker: ImageMarker) => void;
  hide: (dom: HTMLElement) => void;
}

const imageHost = Facet.define<ImageHost, ImageHost | null>({
  combine: (hosts) => hosts[0] ?? null,
});

const setFocused = StateEffect.define<boolean>();
const focused = StateField.define<boolean>({
  create: () => false,
  update: (value, tr) =>
    tr.effects.reduce((now, e) => (e.is(setFocused) ? e.value : now), value),
});

// A widget is taken away without its view.
const hosts = new WeakMap<HTMLElement, ImageHost>();

class ImageWidget extends WidgetType {
  constructor(readonly marker: ImageMarker) {
    super();
  }

  eq(other: ImageWidget) {
    return JSON.stringify(other.marker) === JSON.stringify(this.marker);
  }

  toDOM(view: EditorView) {
    const dom = document.createElement("span");
    dom.className = "cm-task-image";
    const host = view.state.facet(imageHost);
    if (host) {
      hosts.set(dom, host);
      host.show(dom, this.marker);
    }
    return dom;
  }

  /** The same place shows the changed image, so resizing it or finishing its upload doesn't load it again. */
  updateDOM(dom: HTMLElement, view: EditorView) {
    view.state.facet(imageHost)?.show(dom, this.marker);
    return true;
  }

  destroy(dom: HTMLElement) {
    hosts.get(dom)?.hide(dom);
  }

  ignoreEvent() {
    return true;
  }
}

class LinkWidget extends WidgetType {
  constructor(
    readonly label: string,
    readonly href: string,
  ) {
    super();
  }

  eq(other: LinkWidget) {
    return other.label === this.label && other.href === this.href;
  }

  toDOM() {
    const link = document.createElement("a");
    link.textContent = this.label;
    link.href = this.href;
    link.title = this.href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.className =
      "text-info underline decoration-info/40 underline-offset-2 hover:decoration-info";
    return link;
  }

  ignoreEvent() {
    return true;
  }
}

class BulletWidget extends WidgetType {
  eq() {
    return true;
  }

  toDOM() {
    const dot = document.createElement("span");
    dot.textContent = "•";
    dot.className = "text-muted";
    return dot;
  }
}

class CheckboxWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly label: string,
  ) {
    super();
  }

  eq(other: CheckboxWidget) {
    return other.checked === this.checked && other.label === this.label;
  }

  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = this.checked;
    box.ariaLabel = this.label;
    box.className = "mr-1 size-3.5 cursor-pointer align-[-2px] accent-primary";
    box.addEventListener("click", (event) => {
      event.preventDefault();
      const at = view.posAtDOM(box);
      const mark = /\[[ xX]\]/.exec(view.state.sliceDoc(at, at + 12));
      if (!mark) return;
      const from = at + mark.index;
      view.dispatch({
        changes: {
          from,
          to: from + 3,
          insert: this.checked ? "[ ]" : "[x]",
        },
      });
    });
    return box;
  }

  ignoreEvent() {
    return true;
  }
}

const STYLED: Record<string, string> = {
  StrongEmphasis: "font-semibold text-strong",
  Emphasis: "italic",
  Strikethrough: "line-through",
  InlineCode: "rounded-sm bg-white/[0.06] px-1 font-mono text-12",
};
const HEADINGS: Record<string, string> = {
  ATXHeading1: "text-15 font-semibold text-strong",
  ATXHeading2: "text-15 font-semibold text-strong",
  ATXHeading3: "text-13 font-semibold text-strong",
};
const HIDDEN_MARKS = new Set([
  "EmphasisMark",
  "StrikethroughMark",
  "CodeMark",
  "QuoteMark",
]);

export interface Preview {
  all: DecorationSet;
  /** What the cursor steps over in one go. */
  images: DecorationSet;
}

/**
 * How the text looks: images in place, links by their short name and simple Markdown as it reads. The line
 * with the cursor shows what is really written, except for images, which are never shown as text.
 */
export function buildPreview(state: EditorState): Preview {
  const { doc } = state;
  const text = doc.toString();
  const all: Range<Decoration>[] = [];
  const images: Range<Decoration>[] = [];
  const taken: { from: number; to: number }[] = [];
  const isTaken = (from: number, to: number) =>
    taken.some((range) => from < range.to && to > range.from);

  const isFocused = state.field(focused, false) ?? false;
  const raw = (pos: number) => {
    if (!isFocused) return false;
    const line = doc.lineAt(pos);
    return state.selection.ranges.some(
      (range) => range.from <= line.to && range.to >= line.from,
    );
  };
  const replace = (from: number, to: number, widget?: WidgetType) =>
    all.push(Decoration.replace({ widget }).range(from, to));

  for (const { from, to, ...marker } of findMarkers(text)) {
    const image = Decoration.replace({ widget: new ImageWidget(marker) }).range(
      from,
      to,
    );
    all.push(image);
    images.push(image);
    taken.push({ from, to });
  }

  const tree = ensureSyntaxTree(state, doc.length, 100);
  tree?.iterate({
    enter: ({ name, from, to, node }) => {
      if (name !== "Link" || isTaken(from, to)) return;
      const address = node.getChild("URL");
      const marks = node.getChildren("LinkMark");
      if (!address || marks.length < 2) return;
      const href = text.slice(address.from, address.to);
      if (!/^(?:https?:|mailto:)/i.test(href)) return;
      const label = text.slice(marks[0].to, marks[1].from);
      if (!label.trim() || label.includes("\n")) return;
      taken.push({ from, to });
      if (!raw(from)) replace(from, to, new LinkWidget(label, href));
      return false;
    },
  });

  let offset = 0;
  for (const part of linkify(text)) {
    const from = offset;
    const to = from + part.text.length;
    offset = to;
    if (part.type === "text" || isTaken(from, to)) continue;
    taken.push({ from, to });
    if (raw(from))
      all.push(Decoration.mark({ class: "text-info" }).range(from, to));
    else replace(from, to, new LinkWidget(shortLink(part.href), part.href));
  }

  tree?.iterate({
    enter: ({ name, from, to, node }) => {
      if (HEADINGS[name])
        all.push(
          Decoration.line({ class: HEADINGS[name] }).range(
            doc.lineAt(from).from,
          ),
        );
      if (name === "Blockquote" || name === "FencedCode") {
        const last = doc.lineAt(to).number;
        for (let n = doc.lineAt(from).number; n <= last; n++)
          all.push(
            Decoration.line({
              class:
                name === "Blockquote"
                  ? "border-l-2 border-white/15 pl-3! text-soft"
                  : "bg-white/[0.03] font-mono text-12",
            }).range(doc.line(n).from),
          );
        return name === "Blockquote";
      }
      if (to <= from || isTaken(from, to)) return;
      if (STYLED[name])
        all.push(Decoration.mark({ class: STYLED[name] }).range(from, to));
      if (raw(from)) return;
      if (name === "HeaderMark" && node.parent && HEADINGS[node.parent.name]) {
        const end = text[to] === " " ? to + 1 : to;
        if (from < end) replace(from, end);
      } else if (HIDDEN_MARKS.has(name)) {
        replace(from, name === "QuoteMark" && text[to] === " " ? to + 1 : to);
      } else if (name === "ListMark" && /^[-*+]$/.test(text.slice(from, to))) {
        if (node.nextSibling?.name !== "Task")
          replace(from, to, new BulletWidget());
      } else if (name === "TaskMarker") {
        const start = node.parent?.prevSibling?.from ?? from;
        const label = text.slice(to, doc.lineAt(to).to).trim();
        replace(
          start,
          to,
          new CheckboxWidget(/x/i.test(text.slice(from, to)), label || "To do"),
        );
      }
    },
  });

  return {
    all: Decoration.set(all, true),
    images: Decoration.set(images, true),
  };
}

const preview = StateField.define<Preview>({
  create: buildPreview,
  update: (value, tr) =>
    tr.docChanged || tr.selection || tr.effects.some((e) => e.is(setFocused))
      ? buildPreview(tr.state)
      : value,
  provide: (field) => [
    EditorView.decorations.from(field, (value) => value.all),
    EditorView.atomicRanges.of((view) => view.state.field(field).images),
  ],
});

export function descriptionPreview(host: ImageHost): Extension {
  return [
    imageHost.of(host),
    focused,
    preview,
    EditorView.focusChangeEffect.of((_, focusing) => setFocused.of(focusing)),
  ];
}
