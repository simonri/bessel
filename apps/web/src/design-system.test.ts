import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// Controls whose height comes from their `size` prop (see
// packages/ui/src/lib/control-size.ts). A height class passed alongside
// either loses to the size (so it silently does nothing) or wins and leaves
// the control out of line with its neighbours.
const SIZED_CONTROLS = [
  "SelectTrigger",
  "SoftButton",
  "IconButton",
  "QuietButton",
  "PrimaryButton",
  "TextInput",
  "SearchInput",
  "OptionSelect",
];
const HEIGHT_CLASS =
  /(?:^|[\s"'`{])!?(?:[\w-]+:)*(?:h|size|min-h|max-h)-(?:\d|\[|auto|full|px)[^\s"'`]*|data-\[size/;
// The kit defines these controls and composes them internally.
const EXEMPT_FILES = new Set(["components/ui-kit.tsx"]);

// Palette names where the hue itself is the information: diffs, tags,
// callouts, calendars, map layers and brand tints. Meaning (error, warning,
// success, info) always goes through the tokens.
const CATEGORICAL_COLOUR = new Set([
  "components/browser-widget.tsx",
  "components/calendar/event-fields.tsx",
  "components/calendar/mini-month.tsx",
  "components/calendar/time-grid.tsx",
  "components/obsidian/lib/callouts.ts",
  "components/obsidian/note-reader.tsx",
  "components/obsidian/vault-header.tsx",
  "components/obsidian/vault-picker.tsx",
  "components/place-map.tsx",
  "components/settings-integrations-page.tsx",
  "components/tag-input.tsx",
  "components/tasks/when-icon.tsx",
  "components/time-tracking/time-page.tsx",
  "components/world-climate/world-map.tsx",
  "lib/task-format.ts",
  "routes/_app/-commit-item.tsx",
  "routes/_app/-diff-viewer.tsx",
  "routes/_app/-file-item.tsx",
  "routes/_app/google-timeline.tsx",
]);

const FORBIDDEN: { pattern: RegExp; use: string; except?: Set<string> }[] = [
  {
    pattern:
      /\b(?:red|rose|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink)-\d{2,3}\b/,
    use: "danger, warning, success or info",
    except: CATEGORICAL_COLOUR,
  },
  {
    pattern:
      /\b(?:(?:text|bg|border)-(?:muted|muted-foreground|accent|accent-foreground|destructive|input|border|card|secondary))\b(?!-)/,
    use: "the white/opacity steps in DESIGN.md, or danger",
  },
  { pattern: /\brounded-\[\d/, use: "a radius from the scale" },
  { pattern: /[\s"'`]uppercase[\s"'`]/, use: "sentence case" },
  { pattern: /·/, use: '"-"' },
  { pattern: /\brichColors\b/, use: "Toaster as it is" },
  {
    pattern: /\bwindow\.(?:confirm|alert|prompt)\(/,
    use: "ConfirmDeleteDialog or a Notice",
  },
  {
    pattern: /["'][^"']*(?:\bh{1,2}:mm|\bh a\b|\bha\b|\bMMMM? d\b)[^"']*["']/,
    use: '"HH:mm" and "d MMM"',
    // Reads the date format the vault itself is set to.
    except: new Set(["components/obsidian/lib/daily-notes.ts"]),
  },
  {
    pattern: /\.toLocale(?:Time|Date)String\(/,
    use: "date-fns format, day first and 24-hour",
  },
  { pattern: /<select\b/, use: "OptionSelect or Select" },
];

export function styleIssues(source: string, file = ""): string[] {
  return source
    .split("\n")
    .flatMap((line, index) =>
      FORBIDDEN.filter(
        ({ pattern, except }) => !except?.has(file) && pattern.test(line),
      ).map(
        ({ pattern, use }) =>
          `line ${index + 1}: "${line.match(pattern)?.[0].trim()}" - use ${use}`,
      ),
    );
}

const SRC = new URL(".", import.meta.url).pathname;

function sourceFiles(dir: string, extension = /\.tsx$/): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path, extension);
    return extension.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
      ? [path]
      : [];
  });
}

export function heightOverrides(source: string): string[] {
  const tag = new RegExp(
    `<(${SIZED_CONTROLS.join("|")})\\b([^>]*?(?:\\{[^}]*\\}[^>]*?)*)/?>`,
    "g",
  );
  const found: string[] = [];
  for (const match of source.matchAll(tag)) {
    const className = match[2].match(/className=(\{[^}]*\}|"[^"]*")/)?.[1];
    const height = className?.match(HEIGHT_CLASS)?.[0].trim();
    if (height) {
      const line = source.slice(0, match.index).split("\n").length;
      found.push(`line ${line}: <${match[1]}> has "${height}"`);
    }
  }
  return found;
}

describe("design system", () => {
  it("detects height classes on sized controls", () => {
    expect(
      heightOverrides('<SoftButton className="h-7 px-2">x</SoftButton>'),
    ).toHaveLength(1);
    expect(
      heightOverrides(
        '<SelectTrigger\n  size="sm"\n  className="h-7! w-24"\n>',
      ),
    ).toHaveLength(1);
    expect(
      heightOverrides(
        '<IconButton className="opacity-0 group-hover:size-5" />',
      ),
    ).toHaveLength(1);
    expect(
      heightOverrides('<SelectTrigger className="w-44 data-[size=sm]:h-auto">'),
    ).toHaveLength(1);
    expect(
      heightOverrides('<PrimaryButton size="sm" className="w-full">'),
    ).toEqual([]);
    expect(heightOverrides('<SoftButton className="shadow-none" />')).toEqual(
      [],
    );
  });

  it("sizes shared controls with their size prop, never a height class", () => {
    const offenders = sourceFiles(SRC)
      .filter((path) => !EXEMPT_FILES.has(relative(SRC, path)))
      .flatMap((path) =>
        heightOverrides(readFileSync(path, "utf8")).map(
          (issue) => `${relative(SRC, path)} ${issue}`,
        ),
      );
    expect(
      offenders,
      "Use the control's size prop (xs/sm/default) instead of a height class",
    ).toEqual([]);
  });

  it.each([
    'className="text-red-400"',
    'className="text-muted-foreground"',
    'className="hover:bg-muted"',
    'className="rounded-[5px]"',
    'className="text-11 uppercase"',
    "<span>3 tasks · 2 done</span>",
    "<Toaster richColors />",
    'window.confirm("Sure?")',
    'format(date, "h:mm a")',
    'format(date, "h a")',
    'format(date, "EEE, MMM d")',
    "date.toLocaleDateString()",
    "<select value={x}>",
  ])("flags %s", (source) => {
    expect(styleIssues(source)).toHaveLength(1);
  });

  it.each([
    'className="text-danger bg-warning/10 rounded-md"',
    'className="text-white/50 border-white/10"',
    'format(date, "EEE d MMM, HH:mm")',
    'variant="destructive"',
    "<SelectTrigger>",
  ])("accepts %s", (source) => {
    expect(styleIssues(source)).toEqual([]);
  });

  it("keeps to one look everywhere", () => {
    const offenders = sourceFiles(SRC, /\.tsx?$/).flatMap((path) => {
      const file = relative(SRC, path);
      return styleIssues(readFileSync(path, "utf8"), file).map(
        (issue) => `${file} ${issue}`,
      );
    });
    expect(offenders, "See DESIGN.md").toEqual([]);
  });
});
