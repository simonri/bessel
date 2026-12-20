"use client";

import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import { Toaster as Sonner, type ToasterProps } from "sonner";

// The same surface, text and buttons as the app's popovers. Only the icon is
// coloured by kind, so a message never reads as an alarm by itself.
const CLASS_NAMES: NonNullable<ToasterProps["toastOptions"]>["classNames"] = {
  toast:
    "flex w-(--width) items-start gap-2.5 rounded-xl border border-white/10 bg-popover px-3.5 py-3 text-13 text-white/85 shadow-2xl",
  icon: "flex h-5 shrink-0 items-center text-white/50 [&_svg]:size-4",
  content: "min-w-0 flex-1",
  title: "leading-5 break-words",
  description: "mt-0.5 text-12 leading-snug text-white/50!",
  actionButton:
    "-my-1 h-7 shrink-0 self-center rounded-md bg-white/[0.06] px-2.5 text-12 font-medium text-white/75 transition-colors duration-150 hover:bg-white/[0.1] hover:text-white/90",
  cancelButton:
    "-my-1 h-7 shrink-0 self-center rounded-md px-2.5 text-12 font-medium text-white/55 transition-colors duration-150 hover:bg-white/[0.06] hover:text-white/85",
  // First in the DOM, last on the line. Sonner colours this and the
  // description even when unstyled, hence the "!".
  closeButton:
    "order-last -my-0.5 -mr-1.5 flex size-6 shrink-0 items-center justify-center rounded-md bg-transparent! text-white/40! outline-none transition-colors duration-150 hover:bg-white/[0.06]! hover:text-white/85! focus-visible:ring-1 focus-visible:ring-white/25 [&_svg]:size-3.5",
};

function Toaster(props: ToasterProps) {
  return (
    <Sonner
      theme="dark"
      closeButton
      icons={{
        success: <CircleCheckIcon className="text-emerald-400" />,
        info: <InfoIcon className="text-sky-400" />,
        warning: <TriangleAlertIcon className="text-amber-400" />,
        error: <OctagonXIcon className="text-red-400" />,
        loading: <Loader2Icon className="animate-spin" />,
        close: <XIcon />,
      }}
      toastOptions={{ unstyled: true, classNames: CLASS_NAMES }}
      {...props}
    />
  );
}

export { Toaster };
