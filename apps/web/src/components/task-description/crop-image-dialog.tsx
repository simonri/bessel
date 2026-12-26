import { Button } from "@bessel/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@bessel/ui/components/dialog";
import { FOCUS_RING } from "@bessel/ui/lib/control-style";
import { cn } from "@bessel/ui/lib/utils";
import { type KeyboardEvent, type PointerEvent, useRef, useState } from "react";
import { dragCrop, type Grip, meaningful, type Size, WHOLE } from "./crop";
import type { Crop } from "./image-marker";

const GRIPS: { grip: Grip; label: string; className: string }[] = [
  {
    grip: "nw",
    label: "Top left corner",
    className: "top-0 left-0 cursor-nwse-resize",
  },
  {
    grip: "n",
    label: "Top edge",
    className: "top-0 left-1/2 cursor-ns-resize",
  },
  {
    grip: "ne",
    label: "Top right corner",
    className: "top-0 left-full cursor-nesw-resize",
  },
  {
    grip: "e",
    label: "Right edge",
    className: "top-1/2 left-full cursor-ew-resize",
  },
  {
    grip: "se",
    label: "Bottom right corner",
    className: "top-full left-full cursor-nwse-resize",
  },
  {
    grip: "s",
    label: "Bottom edge",
    className: "top-full left-1/2 cursor-ns-resize",
  },
  {
    grip: "sw",
    label: "Bottom left corner",
    className: "top-full left-0 cursor-nesw-resize",
  },
  {
    grip: "w",
    label: "Left edge",
    className: "top-1/2 left-0 cursor-ew-resize",
  },
];
const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** Picks the part of an image to show. The file keeps the rest, so it can be brought back. */
export function CropImageDialog({
  open,
  onOpenChange,
  ...image
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  url: string;
  name: string;
  natural: Size;
  crop: Crop | null;
  onCrop: (crop: Crop | null) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Crop image</DialogTitle>
          <DialogDescription>
            Drag the edges. The rest is hidden, not deleted.
          </DialogDescription>
        </DialogHeader>
        <CropArea {...image} close={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function CropArea({
  url,
  name,
  natural,
  crop: saved,
  onCrop,
  close,
}: {
  url: string;
  name: string;
  natural: Size;
  crop: Crop | null;
  onCrop: (crop: Crop | null) => void;
  close: () => void;
}) {
  const [crop, setCrop] = useState(saved ?? WHOLE);
  const area = useRef<HTMLDivElement>(null);
  const drag = useRef<{ grip: Grip; x: number; y: number; from: Crop } | null>(
    null,
  );

  const start = (grip: Grip) => (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { grip, x: e.clientX, y: e.clientY, from: crop };
  };
  const move = (e: PointerEvent) => {
    const box = area.current?.getBoundingClientRect();
    if (!drag.current || !box) return;
    const { grip, x, y, from } = drag.current;
    setCrop(
      dragCrop(
        from,
        grip,
        ((e.clientX - x) / box.width) * 100,
        ((e.clientY - y) / box.height) * 100,
      ),
    );
  };
  const stop = () => {
    drag.current = null;
  };
  const nudge = (grip: Grip) => (e: KeyboardEvent) => {
    const step = ARROWS[e.key];
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    setCrop((now) => dragCrop(now, grip, step[0], step[1]));
  };
  const handlers = (grip: Grip) => ({
    onPointerDown: start(grip),
    onPointerMove: move,
    onPointerUp: stop,
    onPointerCancel: stop,
    onKeyDown: nudge(grip),
  });

  const place = {
    left: `${crop.x}%`,
    top: `${crop.y}%`,
    width: `${crop.width}%`,
    height: `${crop.height}%`,
  };

  return (
    <>
      <div className="px-2 py-2">
        <div
          ref={area}
          className="relative mx-auto touch-none select-none"
          style={{
            aspectRatio: `${natural.width} / ${natural.height}`,
            width: `min(100%, ${(55 * natural.width) / natural.height}dvh)`,
          }}
        >
          <img
            src={url}
            alt={name}
            draggable={false}
            className="size-full rounded-md"
          />
          <div className="absolute inset-0 overflow-hidden rounded-md">
            <div
              className="absolute shadow-[0_0_0_100vmax_rgb(0_0_0/0.6)]"
              style={place}
            />
          </div>
          <div className="absolute" style={place}>
            <button
              type="button"
              aria-label="Move the crop"
              className={cn(
                "absolute inset-0 cursor-move border border-white/80",
                FOCUS_RING,
              )}
              {...handlers("move")}
            />
            {GRIPS.map(({ grip, label, className }) => (
              <button
                key={grip}
                type="button"
                aria-label={label}
                className={cn(
                  "absolute flex size-6 -translate-1/2 items-center justify-center rounded-md",
                  FOCUS_RING,
                  className,
                )}
                {...handlers(grip)}
              >
                <span className="size-3 rounded-full bg-white shadow" />
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          variant="ghost"
          className="mr-auto"
          disabled={meaningful(crop) === null}
          onClick={() => setCrop(WHOLE)}
        >
          Show whole image
        </Button>
        <Button variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button
          onClick={() => {
            onCrop(meaningful(crop));
            close();
          }}
        >
          Crop image
        </Button>
      </div>
    </>
  );
}
