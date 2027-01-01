import { arrayMove } from "@dnd-kit/sortable";
import {
  BookHeart,
  Bot,
  CalendarClock,
  ChartNoAxesGantt,
  CheckSquare,
  LayoutGrid,
  Map as MapIcon,
  Sun,
  Wallet,
} from "lucide-react";
import { MODULE_REGISTRY } from "@/components/canvas/module-registry";
import type { ModuleKey } from "@/components/canvas/window-manager";
import { isDesktop } from "@/lib/environment";
import { type LazyPage, lazyPage } from "@/lib/lazy-page";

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
  | "mail"
  | "tasks"
  | "activity"
  | "sleep"
  | "life"
  | "insights"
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
  component?: LazyPage;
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
    component: lazyPage(() =>
      import("@/components/today/today-page").then((m) => ({
        default: m.TodayPage,
      })),
    ),
  },
  canvas: { title: "Canvas", icon: LayoutGrid },
  travel: fromModule("travel", true),
  timeline: { ...fromModule("timeline"), title: "Overview" },
  googleTimeline: fromModule("googleTimeline"),
  hyperliquid: fromModule("hyperliquid"),
  calendar: fromModule("calendar", true),
  time: fromModule("time", true),
  climate: fromModule("climate"),
  mail: fromModule("mail", true),
  tasks: {
    title: "Tasks",
    icon: CheckSquare,
    component: lazyPage(() =>
      import("@/components/tasks/tasks-page").then((m) => ({
        default: m.TasksPage,
      })),
    ),
  },
  activity: fromModule("activity"),
  sleep: fromModule("sleep"),
  life: {
    title: "Life",
    icon: BookHeart,
    component: lazyPage(() =>
      import("@/components/life/life-page").then((m) => ({
        default: m.LifePage,
      })),
    ),
  },
  insights: {
    title: "Insights",
    icon: ChartNoAxesGantt,
    component: lazyPage(() =>
      import("@/components/insights/insights-page").then((m) => ({
        default: m.InsightsPage,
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
    component: lazyPage(() =>
      import("@/components/claude-sessions/sessions-page").then((m) => ({
        default: m.SessionsPage,
      })),
    ),
  },
};

/** Fetches a page's code ahead of the click that opens it, such as when the
 *  pointer reaches its link. */
export function preloadPage(page: PageKey) {
  // Opening the page tries again, and says so if it still can't be fetched.
  PAGE_REGISTRY[page].component?.preload().catch(() => {});
}

/** Shown as top-level sidebar items. */
export const PRIMARY_PAGES: PageKey[] = [
  "today",
  "canvas",
  "calendar",
  "mail",
  "tasks",
  "contacts",
  "life",
  "insights",
  "accounts",
  "transactions",
  "recurring",
  "investments",
  "hyperliquid",
  "timeline",
  "activity",
  "sleep",
  "googleTimeline",
  "time",
  "travel",
  "climate",
  "recipes",
  ...(isDesktop ? (["obsidian"] as PageKey[]) : []),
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

/** Reached from where they belong rather than from a row of their own. */
export const UNLISTED_PAGES: readonly PageKey[] = isDesktop ? ["sessions"] : [];

const ALL_PAGES = new Set<string>([...PRIMARY_PAGES, ...UNLISTED_PAGES]);

export interface PageGroup {
  key: string;
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  pages: readonly PageKey[];
}

/** Pages that belong together are one sidebar row, with a tab each at the top of the page. */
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
    key: "day",
    title: "Day",
    icon: CalendarClock,
    pages: ["timeline", "activity", "sleep", "googleTimeline"],
  },
  {
    key: "places",
    title: "Places",
    icon: MapIcon,
    pages: ["travel", "climate"],
  },
];

export function groupOf(page: PageKey): PageGroup | undefined {
  return PAGE_GROUPS.find((group) => group.pages.includes(page));
}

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
    const group = groupOf(page);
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
