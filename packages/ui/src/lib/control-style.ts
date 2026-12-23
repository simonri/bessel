/**
 * The looks a labelled button can have, shared by `Button` here and the kit
 * in `apps/web/src/components/ui-kit.tsx`, so there's one of each.
 */
export const BUTTON_STYLE = {
  /** The one thing to do here. */
  primary:
    "border border-primary-500/25 bg-primary-500/10 text-primary-300 hover:border-primary-500/40 hover:bg-primary-500/[0.16] hover:text-primary-200",
  /** Anything else worth a button. */
  soft: "bg-white/[0.06] text-white/75 hover:bg-white/[0.1] hover:text-white/90",
  /** Cancel and other ways out. */
  quiet: "text-white/55 hover:bg-white/[0.06] hover:text-white/85",
  danger: "bg-danger/10 text-danger hover:bg-danger/20",
} as const;

/** Every text field, whether one line, several, or a picker. */
export const FIELD_STYLE =
  "border border-white/10 bg-white/[0.04] text-white/85 outline-none transition-colors duration-150 placeholder:text-white/25 hover:border-white/15 focus-visible:border-primary-500/50 focus-visible:bg-white/[0.06] aria-invalid:border-danger disabled:cursor-not-allowed disabled:opacity-50";

/** Anything that floats over the page: menus, popovers, previews. Never wider than the screen. */
export const FLOATING_SURFACE =
  "max-w-[calc(100vw-1.5rem)] wrap-anywhere rounded-xl border border-white/10 bg-popover text-white/80 shadow-2xl";

/** A menu is as wide as its longest line, up to this, where the line wraps. */
export const MENU_SURFACE = `${FLOATING_SURFACE} max-w-[min(24rem,calc(100vw-1.5rem))]`;
