/**
 * The looks a labelled button can have, shared by `Button` here and the kit
 * in `apps/web/src/components/ui-kit.tsx`, so there's one of each.
 */
export const BUTTON_STYLE = {
  /** The one thing to do here. */
  primary:
    "border border-primary-500/45 bg-primary-500/20 text-primary-300 hover:border-primary-500/60 hover:bg-primary-500/[0.28] hover:text-primary-200",
  /** Anything else worth a button. */
  soft: "bg-white/[0.06] text-white/75 hover:bg-white/10 hover:text-white/90",
  /** Cancel and other ways out. */
  quiet: "text-white/55 hover:bg-white/[0.06] hover:text-white/85",
  danger: "bg-danger/10 text-danger hover:bg-danger/20",
} as const;

/** Every text field, whether one line, several, or a picker. */
export const FIELD_STYLE =
  "border border-white/10 bg-white/[0.06] text-white/85 outline-none transition-colors duration-150 placeholder:text-white/40 hover:border-white/15 focus-visible:border-primary-500/50 focus-visible:bg-white/[0.06] aria-invalid:border-danger disabled:cursor-not-allowed disabled:opacity-40";

/** Anything that floats over the page: menus, popovers, previews. Never wider than the screen. */
export const FLOATING_SURFACE =
  "max-w-[calc(100vw-1.5rem)] wrap-anywhere rounded-xl border border-white/10 bg-popover text-white/80 shadow-2xl";

/** A menu is as wide as its longest line, up to this, where the line wraps. */
export const MENU_SURFACE = `${FLOATING_SURFACE} max-w-[min(24rem,calc(100vw-1.5rem))]`;

/** One line among others that you can press or point at, in a card, a menu or a list. */
export const ROW_STYLE =
  "flex w-full min-w-0 items-center gap-3 rounded-lg px-2 py-1.5 text-left text-13 text-white/80 outline-none transition-colors duration-150 hover:bg-white/[0.06] focus-visible:bg-white/10";
export const ROW_PICKED = "bg-white/10 hover:bg-white/15";
