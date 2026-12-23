import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = import.meta.dirname;
const UI = join(SRC, "../../../packages/ui/src");
const LIST = join(SRC, "../.storybook/without-story.txt");
// Their stories render whatever these registries point at.
const REGISTRIES = [
  "components/pages.ts",
  "components/canvas/module-registry.tsx",
];
// In the registries, but no story shows them: they need the desktop app around them.
const DESKTOP_ONLY =
  /components\/(?:obsidian|claude-sessions)\/|routes\/_app\/-(?:claude-code|codex|grok|terminal|git-status|browser)\./;
// Closed until someone opens it, so a story of the page around it never draws it.
const OVERLAY =
  /@bessel\/ui\/components\/(?:dialog|alert-dialog|sheet|popover)"/;

const isStory = (path: string) => path.endsWith(".stories.tsx");

function tsxFiles(root: string): string[] {
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".tsx"))
    .map((path) => join(root, path));
}

/** The files a file imports by name, straight or lazily. */
function importedBy(path: string): string[] {
  const source = readFileSync(path, "utf8");
  return [...source.matchAll(/(?:from|import)\s*\(?\s*"([^"]+)"/g)].flatMap(
    ([, name]) => {
      const base = name.startsWith("@/")
        ? join(SRC, name.slice(2))
        : name.startsWith("@bessel/ui/")
          ? join(UI, name.slice("@bessel/ui/".length))
          : name.startsWith(".")
            ? join(dirname(path), name)
            : null;
      return base && existsSync(`${base}.tsx`) ? [`${base}.tsx`] : [];
    },
  );
}

/** Everything drawn along with these, down to the smallest part. */
function withParts(roots: string[]): Set<string> {
  const reached = new Set(roots);
  for (const path of reached) {
    if (REGISTRIES.some((registry) => path.endsWith(registry))) continue;
    for (const part of importedBy(path)) reached.add(part);
  }
  return reached;
}

/** Whether the file exports something React draws, rather than hooks or providers alone. */
function exportsComponent(path: string): boolean {
  return (
    /export (?:default )?(?:function|const) [A-Z][a-z]|export \{[^}]*\b[A-Z][a-z]/.test(
      readFileSync(path, "utf8"),
    ) && !/-context\.tsx$/.test(path)
  );
}

const name = (path: string) =>
  path.startsWith(UI) ? `ui/${relative(UI, path)}` : relative(SRC, path);

/** Components no story draws, and overlays no story imports to open. */
function withoutStory(files: string[], stories: string[]): string[] {
  const direct = [
    ...stories.flatMap(importedBy),
    ...REGISTRIES.flatMap((path) => importedBy(join(SRC, path))),
  ].filter((path) => !DESKTOP_ONLY.test(path));
  const drawn = withParts(direct);
  return files
    .filter((path) => !isStory(path) && !path.endsWith(".test.tsx"))
    .filter(exportsComponent)
    .filter((path) =>
      OVERLAY.test(readFileSync(path, "utf8"))
        ? !direct.includes(path)
        : !drawn.has(path),
    )
    .map(name)
    .sort();
}

describe("story coverage", () => {
  const stories = tsxFiles(SRC).filter(isStory);
  const files = [
    ...tsxFiles(join(SRC, "components")),
    ...tsxFiles(join(SRC, "routes/_app")),
    ...tsxFiles(join(UI, "components")),
  ];
  const missing = withoutStory(files, stories);
  const listed = readFileSync(LIST, "utf8").trim().split("\n");

  it("counts what a page draws as shown, but a dialog only by its own story", () => {
    expect(missing).not.toContain("components/settings-modal.tsx");
    expect(missing).not.toContain("components/today/focus-card.tsx");
    expect(withoutStory(files, [])).toContain("components/settings-modal.tsx");
  });

  it("has a story for every new component", () => {
    expect(
      missing.filter((path) => !listed.includes(path)),
      "Add a *.stories.tsx beside each. .storybook/without-story.txt is for components older than this rule",
    ).toEqual([]);
  });

  it("only ever shortens the list of older ones without a story", () => {
    expect(
      listed.filter((path) => !missing.includes(path)),
      "These have a story now, or are gone. Take them off .storybook/without-story.txt",
    ).toEqual([]);
  });
});
