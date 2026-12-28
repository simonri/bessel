# Design system

How Bessel looks, and which piece to reach for. The code is the source of truth:
tokens live in `packages/ui/src/styles/globals.css`, shared looks in
`packages/ui/src/lib/control-style.ts`, and the app's building blocks in
`apps/web/src/components/ui-kit.tsx`. `apps/web/src/design-system.test.ts` fails
when a page goes its own way.

## Principles

1. **Clarity.** Text is legible at every size, and nothing is there that doesn't carry meaning.
2. **Quiet.** Surfaces stay in the background. Colour, weight and motion are rare, so they mean something when they show up.
3. **Say what happens.** The user always knows what the app did, is doing or is about to do. No silent changes or fallbacks.
4. **Say it once.** A number, a name or a status is in one place on a page. If a sentence says it, no box repeats it.
5. **Show it when it's needed.** What you use daily is in view; what you use now and then sits one click away in a menu, a "More filters" or a fold.
6. **One of each.** If a button, field or message looks almost like an existing one, use the existing one. If it can't do the job, extend it for everyone.

## Which piece to use

| For | Use |
|-----|-----|
| The one thing to do here | `PrimaryButton` (tinted, never a solid fill) |
| Any other button | `SoftButton`, with `destructive` for deleting |
| Cancel, always, and "Clear", beside other buttons | `QuietButton` |
| "Show all", "Show more", "Hide", "Undo" beside text | `LinkButton`: words alone, underlined under the pointer, never a background |
| An icon alone | `IconButton`, or `PrimaryButton square` for the main action |
| A filter or a quick pick | `Chip`; `RemovableChip` for something added to a list |
| A word about the thing beside it | `Badge` with a tone |
| The round icon, initial or logo that starts a row | `Disc`; `small` for steps and timelines |
| A form control and its name | `Field` |
| A line among others to press, in a card or menu | `ROW_STYLE`, with `ROW_PICKED`; in a card, inside a `CardList` |
| Folding something out | `FoldArrow` |
| A line of text | `TextInput`; `SearchInput` to find something; `Textarea` for several lines |
| A pick from a short list | `OptionSelect`, or `Select` when the items need more than a label |
| Something to know, in place | `Notice` with a tone, and its buttons in `actions`; `flush` across the top of a widget |
| Something that just happened | `toast` |
| Asking before deleting | `ConfirmDeleteDialog`, never the browser's own `confirm` or `prompt` |
| A dialog | `Dialog`; add `gap-0 p-0` when it has its own header and scrolling body |
| A menu or popover | The `packages/ui` one as it is; pass only width and padding |
| One thing on a page | `Card`, with its `title` and `action` |
| A group of rows | `Panel` with `PanelRow` |
| One of a few views or ranges | `Segmented` |
| How much of a whole | `Meter` |
| The values under the pointer in a chart | `ChartTooltip` |
| A heading over a group | `SectionLabel` |
| Nothing to show | `EmptyState` |
| A whole window saying one thing | `StatusPage` |

Buttons come in three strengths: tinted with an edge, grey, and bare. There is no version with
only an outline and none that is solid. What can't be pressed right now is at 40 %.

`Button` and `Input` from `packages/ui` share these looks and fit in forms and dialogs.

### Fields

Every field is one of these, from `packages/ui/src/lib/control-style.ts`. None has a look of its own.

| For | Use | With the cursor in it |
|-----|-----|-----------------------|
| A field in a box, and a picker | `FIELD_STYLE` | Orange edge |
| A box with the field inside, beside an icon or tags | `FIELD_BOX_STYLE` | Orange edge around the box |
| Text edited where it stands: a title, a table cell | `INLINE_FIELD_STYLE` | Grey background |

Nothing glows and nothing has a shadow. Buttons, switches and checkboxes get `FOCUS_RING`, a thin
white ring, when you tab to them. The story "UI/Fields - Focused" compares them.

## Sizes

Controls side by side line up because they share a size: `xs` 24 px, `sm` 28 px,
`default` 32 px. Set it with the `size` prop, never with a height class.

Corners: `rounded-md` on small controls, `rounded-lg` on fields, rows and notices,
`rounded-xl` on cards, panels, dialogs and anything that floats. `rounded-full` is for
dots, avatars, meters and chips: what you press is round, what you only read (`Badge`)
is square. An inner corner is smaller than the one around it. No
bracketed radii.

## Space

Six steps: 4, 8, 12, 16, 24 and 32 px (`1`, `2`, `3`, `4`, `6`, `8`). Inside a control,
its own component decides.

| Between | Space |
|---------|-------|
| A card's edge and its content | 16, and the component owns it |
| A card's title and its content | 12 |
| Cards that belong together | 12 |
| Sections, and the page's title and its content | 24 |

- Things that belong together sit closer than things that don't, about half as far apart.
- Text has two left edges on a page: the page's own, and the one inside cards.
- Rows that light up go in a `CardList`. Their text starts where the card's title does, and
  the lit row is 8 from the card's sides and 8 from its bottom. Never pull a list out by hand.
- One of these pieces built by hand fails `design-system.test.ts`; the few
  that aren't the shared one are listed there.
- A button beside a title never makes the title's line taller.

## Colour

The app is dark only, on neutral greys. The accent hue is the user's own choice, so
never assume it is orange.

Four surfaces, darkest first. Pages, widgets and terminals share one, so nothing
looks like a window inside a window:

| Surface | For |
|---------|-----|
| The wallpaper | Behind the widgets on the canvas |
| `bg-surface` | What content sits on: pages, widgets, terminals |
| `bg-chrome` | The frame around it: top bar, sidebar, dock |
| `bg-popover` | What floats: menus, popovers, dialogs |

Text has five named colours, set in `globals.css`. Size and colour are chosen apart, and there
is no text component: a class on the right element says the same thing.

| Colour | For |
|--------|-----|
| `text-strong` | What you read first |
| `text-normal` | Body text, and buttons at rest |
| `text-soft` | Supporting text |
| `text-muted` | Hints and timestamps, and the weakest any words get (contrast 5) |
| `text-faint` | Icons at rest and placeholders, never words |

Tints and edges are steps of white:

| Step | For |
|------|-----|
| `bg-white/[0.03]` | A surface |
| `bg-white/[0.06]` | Something to press, or a row under the pointer |
| `bg-white/10` | The one that's picked, or a button under the pointer |
| `border-white/[0.07]` | Dividers and the edge of a card |
| `border-white/10` to `/15` | The edge of a field or of what floats |

Meaning has one colour each:

| Token | Means |
|-------|-------|
| `danger` | Errors and deleting |
| `warning` | Needs attention, or might go wrong |
| `success` | Done, connected, up |
| `info` | Neutral facts worth noticing |
| `income` / `expense` | Money in and out |
| `primary-*` | Interactive, selected or current. Never plain information: a word like "Company" is grey |

Palette names such as `text-red-400` are only for places where the hue itself is the
information: diffs, tags, callouts, calendars, map layers and brand tints. Those files
are listed in the test; add one there only for that reason.

On a solid accent, words and ticks are `text-primary-foreground`, which is dark: white on it has
a contrast under 3.

In a notice, only the icon and surface carry the tone. The words stay readable.

## Type

Geist. Use a role when the text has a job: `type-title`, `type-heading`,
`type-display`, `type-metric`, `type-section`, `type-label`, `type-caption`,
`type-badge`. Otherwise `text-13` for body and rows, `text-12` for supporting text and
controls, and `text-11` for the smallest. Numbers that line up or change get `tabular-nums`.

The iPhone app is in the system's typeface, SF Pro, like the titles, tabs and menus iOS draws
itself, and never in a second one. Its styles are named for their job in
`apps/ios/Bessel/Support/Type.swift`: a row in a list is always `reading` with a `note` under it, a
fact with its label ("Account", "Everyday") is a `FactRow` with space around it and no lines, a card's
`heading` or `lead` has `support` under it, and semibold is for what names something or can be
pressed. A test fails for a style outside that list.

## Words

- Sentence case everywhere, including headings and buttons. No all-caps.
- "-" between parts, never a middle dot or an em dash.
- Say what happened and what to do: "Couldn't create folder", not "Error".
- No emoji in the app's own words.

### Buttons

Someone who reads only the button should know what happens when they press it.

- A verb and a thing: "Save rule", "Delete recipe". A verb alone is fine when the thing is right
  there: "Edit" in the heading of a contact, "Save" in a small form with a title.
- Say the result, not the mood: "Make it a recipe", not "Sort it out".
- What's unexpected is said before the press: that it's for good, that it covers several, or
  that someone gets an email. "Don't ask again", not "Skip".
- The button answers the title: "Delete this recipe?" gets "Delete recipe" and "Cancel".
- What can't be undone asks first. Anything else happens at once and offers "Undo".
- "…" at the end means there's one more step before anything happens.
- An icon without words shows its name under the pointer. `IconButton` takes it from `aria-label`.

One word for one thing:

| Word | Means |
|------|-------|
| Delete | Gone for good |
| Remove | Taken away from here, still there where it came from |
| Discard | Changes or a draft that were never saved |
| Disconnect | Bessel stops reading from a service |
| Forget | Claude no longer knows it |
| Mark as done | A task is finished |
| Cancel | Close without changing anything |

## Dates, times and money

- 24-hour clock: `HH:mm`.
- Day first: `d MMM`, `EEE d MMM`, `d MMM yyyy`. Use date-fns `format`, not `toLocaleDateString`.
- Recent things: `timeAgo` from `lib/time-ago.ts`.
- Money goes through `Amount`, so it reads the same everywhere and blurs when amounts are hidden.

## Lists and layout

- Centre every item in a row vertically, also when the name takes two lines.
- Let space do the grouping before adding a border, and a border before adding a box.
- Cramped means more space, not more chrome.
- A page has no title bar of its own: the sidebar marks where you are. A page about a day or a month is titled with that day or month, and nothing else on it repeats the date.
- `PageHeader`'s line says something the page doesn't show at a glance. Leave it out rather than describe the page.
- Pages you read share one width, `mx-auto w-full max-w-6xl`, so nothing jumps between them. Lists with a detail pane, maps, calendars and boards use the full area.
- Pages that belong together share a sidebar row (`PAGE_GROUPS`) and get a tab each at the top.
- On the computer, Today shows nothing marked private or sensitive unless the setting is on: it's what's open when someone looks over your shoulder. It says where the rest is ("1 more in Life"), never that something is hidden. The phone has no Life page and is held in one hand, so it shows everything.
- Figures go in a line or a small table, not one box each, and without a decorative icon.
- Details at the end of a row are plain text. A pill or a coloured band is for a status that needs you.
- A status that's fine isn't mentioned.
- A widget's title bar holds its name, the "More" menu, full screen and close. Anything else goes in the menu, with words.
- The top bar is for what you check or use daily. The rest belongs in the account menu or settings.
- A view that can fail sits in a `WidgetErrorBoundary`, so the rest keeps running.

## Charts

Use one when the shape over time or the comparison is the point; a single value is
better as a number. Quiet axes, few grid lines, a tooltip with the exact value, and
`primary` or the chart tokens for series. Label directly when there are few series.

## Loading

Keep the previous data on screen while the next loads. On a first load, a `Skeleton`
shaped like the content is fine when the layout is known; otherwise a small spinner.
Anything slower than a moment says what it is waiting for.

## Motion

`transition-colors duration-150` on anything interactive, a short fade for what
appears. No bounces or decorative loops, and respect `motion-safe`.
