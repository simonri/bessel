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
  "Badge",
  "Chip",
  "Disc",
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

// Tiles you press or drag, and a map: they look like a card but aren't one.
const OWN_BOX = new Set([
  "components/accounts/add-account-dialog.tsx",
  "components/obsidian/vault-picker.tsx",
  "components/projects/new-project-dialog.tsx",
  "components/ui-kit.tsx",
  "components/world-climate/world-map.tsx",
  "routes/_app/-task-card.tsx",
]);
// Twelve months in a grid, and replies that open a menu.
const OWN_PICKER = new Set([
  "components/calendar/participants.tsx",
  "components/ui-kit.tsx",
  "components/world-climate/world-climate-page.tsx",
]);
const KIT = new Set(["components/ui-kit.tsx"]);
// Stars left empty in a rating, and the flag of a task without a priority.
const OWN_FAINT = new Set([
  "components/place-fields.tsx",
  "lib/task-format.ts",
  "routes/_app/-rating-stars.tsx",
]);
const OWN_LABEL = new Set([...KIT, "ui-stories/fields.stories.tsx"]);
// The "now" flag on a time axis, a page count on a thumbnail, and a map colour's key.
const OWN_BADGE = new Set([
  "components/timeline/day-ribbon.tsx",
  "components/transactions/transaction-documents.tsx",
  "components/ui-kit.tsx",
  "components/world-climate/city-table.tsx",
]);
// Fields to type a tag in, and the ticker in the top bar.
const OWN_CHIP = new Set([
  "components/canvas/crypto-pair-ticker.tsx",
  "components/contacts/contact-tags.tsx",
  "components/obsidian/note-reader.tsx",
  "components/tasks/task-properties.tsx",
  "components/ui-kit.tsx",
]);
// People's faces, and a page's shortcuts in the browser.
const OWN_DISC = new Set([
  "components/browser-widget.tsx",
  "components/calendar/participants.tsx",
  "components/canvas/avatar-menu.tsx",
  "components/ui-kit.tsx",
]);
// A session list with rows of 28 px, and the days of a month.
const OWN_ICON_BUTTON = new Set([
  "components/calendar/event-fields.tsx",
  "components/canvas/project-sessions.tsx",
  "components/ui-kit.tsx",
]);
// Text that turns into a field where it stands, and a link to a file in a note.
const OWN_ROW = new Set([
  "components/obsidian/note-reader.tsx",
  "components/task-detail-dialog.tsx",
]);

// Fields in a card, and pages that reach the window's edge.
const OWN_PULL = new Set([
  "components/contacts/contacts-page.tsx",
  "components/recipes/recipe-editor.tsx",
  "components/ui-kit.tsx",
  "routes/_app/recipes.tsx",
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
      /\b(?:(?:bg|border)-muted|(?:text|bg|border)-(?:muted-foreground|accent|accent-foreground|destructive|input|border|card|secondary))\b(?!-)/,
    use: "the text colours in DESIGN.md, or danger",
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
  {
    pattern:
      /^(?=.*\brounded-(?:xl|2xl|3xl)\b)(?=.*\bbg-white\/\[0\.0\d+\])(?=.*(?:\bborder\b|\bring-1\b)).*$/,
    use: "Card, or Panel for rows",
    except: OWN_BOX,
  },
  {
    pattern:
      /^(?=.*[\s"'`]p-0\.5\b)(?=.*\bbg-white\/\[0\.0\d+\])(?=.*\brounded).*$/,
    use: "Segmented",
    except: OWN_PICKER,
  },
  {
    pattern: /\bh-(?:1|1\.5) (?:[\w-]+ )*overflow-hidden rounded-full\b/,
    use: "Meter",
    except: KIT,
  },
  {
    pattern:
      /^(?=.*\brounded(?:-md|-full|-sm)?\s)(?=.*\bpx-(?:1|1\.5|2)\s)(?=.*\btype-badge\b).*$/,
    use: "Badge",
    except: OWN_BADGE,
  },
  {
    pattern: /^(?=.*[\s"'`]h-[56]\s)(?=.*\brounded-full\b)(?=.*\bpx-[23]).*$/,
    use: "Chip, or Badge when it can't be pressed",
    except: OWN_CHIP,
  },
  {
    pattern:
      /^(?=.*[\s"'`]size-[5-9]\s)(?=.*\bjustify-center\b)(?=.*\brounded-full\b).*$/,
    use: "Disc",
    except: OWN_DISC,
  },
  {
    pattern:
      /^(?=.*[\s"'`]size-[5-8]\s)(?=.*\bjustify-center\b)(?=.*\brounded(?:-md)?\s)(?=.*\bhover:).*$/,
    use: "IconButton",
    except: OWN_ICON_BUTTON,
  },
  {
    pattern:
      /^(?=.*\brounded-(?:md|lg)\s)(?=.*[\s"'`]px-(?:2|2\.5|3)\s)(?=.*[\s"'`]py-(?:1|1\.5|2)\s)(?=.*\btext-left\b)(?=.*\bhover:bg-).*$/,
    use: "ROW_STYLE",
    except: OWN_ROW,
  },
  {
    pattern: /\btext-white\/\S+/,
    use: "text-strong, -normal, -soft, -muted, or -faint for icons",
    except: OWN_FAINT,
  },
  {
    // An icon has its size on the same line.
    pattern: /^(?!.*(?:\bsize-|\bh-\d+ w-\d)).*(?<![\w\])]:)\btext-faint\b.*$/,
    use: "text-muted or stronger for words",
  },
  {
    pattern:
      /\bbg-white\/(?!\[0\.03\]|\[0\.06\]|10\b|15\b|20\b|25\b|50\b|90\b)\S+/,
    use: "bg-white/[0.03] for a surface, /[0.06] for hover, /10 for picked",
  },
  {
    pattern: /\bbg-primary-[45]00 (?:[^"'`]* )?text-white\b(?!\/)/,
    use: "text-primary-foreground",
  },
  {
    pattern: /\bdisabled:opacity-(?!40\b)\d+/,
    use: "disabled:opacity-40",
  },
  {
    pattern: /<(?:SoftButton|PrimaryButton)\b[^>]*>\s*(?:Cancel|Not now)\s*</,
    use: "QuietButton",
  },
  { pattern: /(?<!\w)-?rotate-90\b/, use: "FoldArrow", except: KIT },
  {
    pattern:
      /\bfocus(?:-visible|-within)?:(?:ring-(?!0\b|1\b|inset\b|offset-|white\/)|border-(?!primary-500\/50\b))\S+|\bshadow-xs\b|\b(?:ring|border)-ring\b/,
    use: "FIELD_STYLE for a field, FOCUS_RING for the rest",
  },
  {
    pattern:
      /<(?:ul|ol|div)\b[^>]*[\s"'`]-m(?:[xyb]-\S+ (?:[^"'`]* )?-m[xyb]|-)\S*/,
    use: "CardList",
    except: OWN_PULL,
  },
  { pattern: /<Label\b/, use: "Field", except: OWN_LABEL },
  {
    pattern: /\bbg-neutral-900\/|\bbg-\[#/,
    use: "ChartTooltip, or bg-popover",
  },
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
const UI = new URL("../../../packages/ui/src/", import.meta.url).pathname;

function sourceFiles(dir: string, extension = /\.tsx$/): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path, extension);
    return extension.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
      ? [path]
      : [];
  });
}

const VAGUE =
  "OK|Okay|Yes|No|Submit|Here|Click here|Proceed|Skip|Something else|Sort it out|Sort them|Tidy up";
const VAGUE_LABEL = new RegExp(
  `<(\\w*Button|button|AlertDialogAction|\\w+MenuItem)\\b(?:[^<>]|=>|<[^<>]*/>)*?>\\s*(?:<[^<>]*/>\\s*)*(?:\\{[^{}]*"(${VAGUE})"[^{}]*\\}|(${VAGUE}))\\s*</\\1>`,
  "g",
);
const BARE_CONFIRM =
  /confirmLabel[=:]\s*"(Delete|Remove|Discard|Disconnect|Forget|Forget it)"/g;

/** Buttons that don't say what happens when pressed. */
export function vagueLabels(source: string): string[] {
  return [
    ...source.matchAll(VAGUE_LABEL),
    ...source.matchAll(BARE_CONFIRM),
  ].map((match) => {
    const line = source.slice(0, match.index).split("\n").length;
    const label = match[3] ?? match[2] ?? match[1];
    return `line ${line}: "${label}" - say what happens, see Words in DESIGN.md`;
  });
}

const OWN_FIELD_LOOK =
  /(?:^|[\s"'`])(?:(?:hover|focus|focus-visible|focus-within):)*(?:bg-(?!transparent)|border(?!-none|-0)|ring-)/;

/** Fields with a look of their own. One without any sits in a box that has it. */
export function ownFields(source: string): string[] {
  return [
    ...source.matchAll(
      /<(?:input|textarea)\b(?:[^>]|=>)*?className=(\{[^}]*\}|"[^"]*")/g,
    ),
  ]
    .filter(
      ([tag, className]) =>
        !tag.includes('type="color"') && OWN_FIELD_LOOK.test(className),
    )
    .map(
      (match) =>
        `line ${source.slice(0, match.index).split("\n").length}: a field's look is FIELD_STYLE, or INLINE_FIELD_STYLE where the text stands`,
    );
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
  it.each([
    "<SoftButton onClick={skip}>\n  <X />\n  Something else\n</SoftButton>",
    '<QuietButton onClick={() => go()}>{idea ? "Not for me" : "Skip"}</QuietButton>',
    "<AlertDialogAction>OK</AlertDialogAction>",
    "<DropdownMenuItem onSelect={tidy}>Tidy up</DropdownMenuItem>",
    '<ConfirmDeleteDialog confirmLabel="Delete" />',
    '{ confirmLabel: "Discard" }',
  ])("asks what %s does", (source) => {
    expect(vagueLabels(source)).toHaveLength(1);
  });

  it.each([
    "<SoftButton>Show another task</SoftButton>",
    "<QuietButton>Skip this month</QuietButton>",
    '<NativeSelectOption value="skip">Skip</NativeSelectOption>',
    '<ConfirmDeleteDialog confirmLabel="Delete recipe" />',
  ])("knows what %s does", (source) => {
    expect(vagueLabels(source)).toEqual([]);
  });

  it("has buttons that say what they do", () => {
    const offenders = sourceFiles(SRC).flatMap((path) =>
      vagueLabels(readFileSync(path, "utf8")).map(
        (issue) => `${relative(SRC, path)} ${issue}`,
      ),
    );
    expect(offenders, "See Words in DESIGN.md").toEqual([]);
  });

  it("knows a field with a look of its own", () => {
    for (const className of [
      '"rounded border border-white/15 px-1"',
      '{cn("px-1 focus:bg-white/10", wide && "w-full")}',
    ])
      expect(
        ownFields(`<input onChange={(e) => set(e)} className=${className} />`),
      ).toHaveLength(1);
    for (const className of [
      '"bg-transparent outline-none"',
      '{cn(FIELD_STYLE, "h-5 rounded")}',
    ])
      expect(ownFields(`<textarea className=${className} />`)).toEqual([]);
  });

  it("has one look for every field", () => {
    const offenders = sourceFiles(SRC).flatMap((path) =>
      ownFields(readFileSync(path, "utf8")).map(
        (issue) => `${relative(SRC, path)} ${issue}`,
      ),
    );
    expect(offenders, "See Fields in DESIGN.md").toEqual([]);
  });

  it("lights up the same way in packages/ui", () => {
    const focus = FORBIDDEN.filter(({ use }) => use.startsWith("FIELD_STYLE"));
    const offenders = sourceFiles(UI).flatMap((path) =>
      readFileSync(path, "utf8")
        .split("\n")
        .filter((line) => focus.some(({ pattern }) => pattern.test(line)))
        .map((line) => `${relative(UI, path)} ${line.trim()}`),
    );
    expect(offenders, "See Fields in DESIGN.md").toEqual([]);
  });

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
    'className="rounded-2xl bg-white/[0.03] p-4 ring-1 ring-white/[0.06]"',
    'className="border border-white/10 bg-white/[0.03] rounded-xl"',
    'className="flex rounded-lg bg-white/[0.06] p-0.5"',
    'className="mt-1 h-1 w-full overflow-hidden rounded-full bg-white/10"',
    'className="bg-neutral-900/95 px-3"',
    'className="rounded-full bg-success/15 px-2 type-badge"',
    'className="inline-flex h-6 items-center rounded-full px-2.5 text-11"',
    'className="flex size-8 items-center justify-center rounded-full"',
    'className="flex size-6 items-center justify-center rounded-md hover:bg-white/10"',
    'className="flex rounded-lg px-2 py-1.5 text-left hover:bg-white/[0.06]"',
    'className={cn("size-3", open && "rotate-90")}',
    '<Label htmlFor="name">Name</Label>',
    'className="text-12 text-white/60"',
    'className="hover:text-white/80"',
    'className="text-12 text-faint"',
    'className="p-2 hover:bg-white/[0.05]"',
    'className="bg-primary-500 px-1 text-white"',
    'className="disabled:opacity-50"',
    'className="focus-visible:ring-2"',
    'className="focus:ring-primary-400/40"',
    'className="shadow-xs"',
    '<ul className="-mx-2 -my-1.5">',
    '<div className="-m-2 flex flex-col gap-1">',
    "<SoftButton onClick={close}>Cancel</SoftButton>",
  ])("flags %s", (source) => {
    expect(styleIssues(source)).toHaveLength(1);
  });

  it.each([
    'className="text-danger bg-warning/10 rounded-md"',
    'className="text-muted border-white/10"',
    'format(date, "EEE d MMM, HH:mm")',
    'variant="destructive"',
    "<SelectTrigger>",
    'className="rounded-lg bg-white/[0.03] p-3"',
    'className="size-2 rounded-full"',
    'className="focus-visible:ring-1 focus-visible:ring-white/25"',
    'className="size-3.5 text-faint"',
    'className="placeholder:text-faint disabled:text-faint"',
    'className="bg-white/[0.06] hover:bg-white/10"',
    "<QuietButton onClick={close}>Cancel</QuietButton>",
    'className="truncate type-badge"',
    '<Field label="Name">',
    'className="rounded-xl hover:bg-white/[0.06] px-2"',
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
