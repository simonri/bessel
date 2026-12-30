/**
 * The looks a labelled button can have, shared by `Button` here and the kit
 * in `apps/web/src/components/ui-kit.tsx`, so there's one of each.
 */
export const BUTTON_STYLE = {
  /** The one thing to do here. */
  primary:
    "border border-primary-500/45 bg-primary-500/20 text-primary-300 hover:border-primary-500/60 hover:bg-primary-500/[0.28] hover:text-primary-200",
  /** Anything else worth a button. */
  soft: "bg-white/[0.06] text-normal hover:bg-white/10 hover:text-strong",
  /** Cancel and other ways out. */
  quiet: "text-soft hover:bg-white/[0.06] hover:text-strong",
  danger: "bg-danger/10 text-danger hover:bg-danger/20",
} as const;

/** Every text field, whether one line, several, or a picker. */
export const FIELD_STYLE =
  "border border-white/10 bg-white/[0.06] text-strong outline-none transition-colors duration-150 placeholder:text-faint hover:border-white/15 focus-visible:border-primary-500/50 focus-visible:bg-white/[0.06] aria-invalid:border-danger disabled:cursor-not-allowed disabled:opacity-40";

/** A box with the field inside it, beside an icon or tags: it lights up the way a field does. */
export const FIELD_BOX_STYLE = `${FIELD_STYLE} focus-within:border-primary-500/50 has-aria-invalid:border-danger`;

/** Text edited where it stands: no box, grey under the pointer and while you type. */
export const INLINE_FIELD_STYLE =
  "rounded-md bg-transparent text-strong outline-none transition-colors duration-150 placeholder:text-faint hover:bg-white/[0.06] focus-visible:bg-white/[0.06] aria-invalid:text-danger";

/** Anything else you can tab to that doesn't change its background. */
export const FOCUS_RING =
  "outline-none focus-visible:ring-1 focus-visible:ring-white/25";

/** Anything that floats over the page: menus, popovers, previews. Never wider than the screen. */
export const FLOATING_SURFACE =
  "max-w-[calc(100vw-1.5rem)] wrap-anywhere rounded-xl border border-white/10 bg-popover text-normal shadow-2xl";

/** A menu is as wide as its longest line, up to this, where the line wraps. */
export const MENU_SURFACE = `${FLOATING_SURFACE} max-w-[min(24rem,calc(100vw-1.5rem))]`;

/** One line among others that you can press or point at, in a card, a menu or a list. */
export const ROW_STYLE =
  "flex w-full min-w-0 items-center gap-3 rounded-lg px-2 py-1.5 text-left text-13 text-normal outline-none transition-colors duration-150 hover:bg-white/[0.06] focus-visible:bg-white/10";
export const ROW_PICKED = "bg-white/10 hover:bg-white/15";

/** A place to go to in a sidebar, with NAV_PICKED for where you are and NAV_IDLE for the rest. */
export const NAV_ITEM_STYLE =
  "flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-12 font-medium outline-none transition-[background-color,color] duration-150 focus-visible:ring-1 focus-visible:ring-white/25";
export const NAV_PICKED = "bg-white/10 text-strong";
export const NAV_IDLE = "text-soft hover:bg-white/[0.06] hover:text-normal";
