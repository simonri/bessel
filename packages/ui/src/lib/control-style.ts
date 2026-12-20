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
