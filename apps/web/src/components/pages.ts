import { arrayMove } from "@dnd-kit/sortable";
import {
  BookHeart,
  Bot,
  CalendarClock,
  CheckSquare,
  LayoutGrid,
  Map as MapIcon,
  Sun,
  Wallet,
} from "lucide-react";
import { lazy } from "react";
import { MODULE_REGISTRY } from "@/components/canvas/module-registry";
import type { ModuleKey } from "@/components/canvas/window-manager";
import { isDesktop } from "@/lib/environment";

// Top-level pages the sidebar navigates between. Pages are shell state rather
// than router routes: the canvas must stay mounted for the app's whole life
// (terminal PTYs, agent sessions), so switching pages hides/shows rather than
// unmounts — the same trick the canvas uses for inactive workspaces.
export type PageKey =
  | "today"
  | "canvas"
  | "travel"
  | "timeline"
  | "googleTimeline"
  | "hyperliquid"
  | "calendar"
  | "time"
  | "climate"
  | "tasks"
  | "activity"
  | "sleep"
  | "goals"
  | "life"
  | "recipes"
  | "contacts"
  | "transactions"
  | "recurring"
  | "accounts"
  | "investments"
  | "obsidian"
  | "sessions";

export interface PageConfig {
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  /** Absent for the canvas, which the shell renders itself (see AppShell). */
  component?: React.LazyExoticComponent<React.ComponentType>;
  /** The page paints its own header/edges — skip the default content padding. */
  noPadding?: boolean;
}

// The same components render as canvas widgets, so the module registry stays
// the single owner of their code-split imports, icons and padding rules.
function fromModule(key: ModuleKey, noPadding?: boolean): PageConfig {
  const { title, icon, component } = MODULE_REGISTRY[key];
  return { title, icon, component, noPadding };
}

export const PAGE_REGISTRY: Record<PageKey, PageConfig> = {
  today: {
    title: "Today",
    icon: Sun,
    component: lazy(() =>
      import("@/components/today/today-page").then((m) => ({
        default: m.TodayPage,
      })),
    ),
  },
  canvas: { title: "Canvas", icon: LayoutGrid },
  travel: fromModule("travel", true),
  timeline: fromModule("timeline"),
  googleTimeline: fromModule("googleTimeline"),
  hyperliquid: fromModule("hyperliquid"),
  calendar: fromModule("calendar", true),
  time: fromModule("time", true),
  climate: fromModule("climate"),
  tasks: {
    title: "Tasks",
    icon: CheckSquare,
    component: lazy(() =>
      import("@/components/tasks/tasks-page").then((m) => ({
        default: m.TasksPage,
      })),
    ),
  },
  activity: fromModule("activity"),
  sleep: fromModule("sleep"),
  goals: fromModule("goals"),
  life: {
    title: "Life",
    icon: BookHeart,
    component: lazy(() =>
      import("@/components/life/life-page").then((m) => ({
        default: m.LifePage,
      })),
    ),
  },
  recipes: fromModule("recipes"),
  contacts: fromModule("contacts"),
  transactions: fromModule("transactions"),
  recurring: fromModule("recurring"),
  accounts: fromModule("accounts"),
  investments: fromModule("investments"),
  obsidian: fromModule("obsidian", true),
  sessions: {
    title: "Agents",
    icon: Bot,
    component: lazy(() =>
      import("@/components/claude-sessions/sessions-page").then((m) => ({
        default: m.SessionsPage,
      })),
    ),
  },
};

/** Dispatched with a page key as `detail` to switch to that page, e.g. from a notification. */
export const OPEN_PAGE_EVENT = "bessel:open-page";

/** Shown as top-level sidebar items. */
export const PRIMARY_PAGES: PageKey[] = [
  "today",
  "canvas",
  "calendar",
  "tasks",
  "contacts",
  "goals",
  "life",
  "accounts",
  "transactions",
  "recurring",
  "investments",
  "hyperliquid",
  "timeline",
  "time",
  "activity",
  "googleTimeline",
  "sleep",
  "travel",
  "climate",
  "recipes",
  ...(isDesktop ? (["obsidian", "sessions"] as PageKey[]) : []),
];

const OPTIONAL_PAGE_KEYS = [
  "hyperliquid",
  "investments",
  "sleep",
  "activity",
  "canvas",
] as const satisfies readonly PageKey[];

export type OptionalPage = (typeof OPTIONAL_PAGE_KEYS)[number];

/**
 * Sidebar pages that need something most people don't have yet (an address,
 * a desktop or iPhone app). Hidden until the account has their data or
 * someone turns them on in Settings > Pages. The canvas is one of them in a
 * browser, where its agents and terminals can't run.
 */
export const OPTIONAL_PAGES: readonly OptionalPage[] =
  OPTIONAL_PAGE_KEYS.filter((page) => page !== "canvas" || !isDesktop);

export function isOptionalPage(page: PageKey): page is OptionalPage {
  return (OPTIONAL_PAGES as readonly PageKey[]).includes(page);
}

const ALL_PAGES = new Set<string>(PRIMARY_PAGES);

export interface PageGroup {
  key: string;
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  pages: readonly PageKey[];
}

/** Pages that belong together share one sidebar row, which unfolds while you're in it. */
export const PAGE_GROUPS: readonly PageGroup[] = [
  {
    key: "money",
    title: "Money",
    icon: Wallet,
    pages: [
      "accounts",
      "transactions",
      "recurring",
      "investments",
      "hyperliquid",
    ],
  },
  {
    key: "activity",
    title: "Activity",
    icon: CalendarClock,
    pages: ["timeline", "time", "activity", "googleTimeline", "sleep"],
  },
  {
    key: "places",
    title: "Places",
    icon: MapIcon,
    pages: ["travel", "climate"],
  },
];

/** One sidebar row: a page, or a group with the pages it holds. */
export interface NavEntry {
  id: string;
  group: PageGroup | null;
  pages: PageKey[];
}

/** Rows in order. A group sits where its first page is; one page alone needs no group. */
export function navEntries(pages: readonly PageKey[]): NavEntry[] {
  const shown = new Set(pages);
  const placed = new Set<string>();
  return pages.flatMap((page) => {
    const group = PAGE_GROUPS.find((g) => g.pages.includes(page));
    if (!group) return [{ id: page, group: null, pages: [page] }];
    if (placed.has(group.key)) return [];
    placed.add(group.key);
    const inGroup = group.pages.filter((p) => shown.has(p));
    return [
      {
        id: group.key,
        group: inGroup.length > 1 ? group : null,
        pages: inGroup,
      },
    ];
  });
}

/**
 * PRIMARY_PAGES in the user's saved order. Pages the order doesn't mention
 * (added since it was saved, or desktop-only) keep their default slot.
 */
export function orderPrimaryPages(order: readonly string[]): PageKey[] {
  const rank = new Map(
    order
      .filter((key) => PRIMARY_PAGES.includes(key as PageKey))
      .map((key, i) => [key, i]),
  );
  const ordered = PRIMARY_PAGES.filter((key) => rank.has(key)).sort(
    (a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0),
  );
  for (const [i, key] of PRIMARY_PAGES.entries()) {
    if (!rank.has(key)) ordered.splice(Math.min(i, ordered.length), 0, key);
  }
  return ordered;
}

/**
 * The saved order after dragging the row `id` onto `over`. Moves within every
 * page, hidden ones included, so a page hidden now keeps its place.
 */
export function moveEntry(
  order: readonly string[],
  id: string,
  over: string,
): PageKey[] {
  const entries = navEntries(orderPrimaryPages(order));
  const at = (key: string) => entries.findIndex((entry) => entry.id === key);
  return arrayMove(entries, at(id), at(over)).flatMap((entry) => entry.pages);
}

export function isPageKey(value: unknown): value is PageKey {
  return typeof value === "string" && ALL_PAGES.has(value);
}
