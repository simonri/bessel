import type { Crop } from "./image-marker";

export const WHOLE: Crop = { x: 0, y: 0, width: 100, height: 100 };
const SMALLEST = 5;

/** Which edges move: "n", "se" and so on, or all of them at once. */
export type Grip = "n" | "s" | "e" | "w" | "nw" | "ne" | "sw" | "se" | "move";

const clamp = (value: number, low: number, high: number) =>
  Math.min(Math.max(value, low), high);

/** The crop after its grip moved this far, in percent of the image, never outside it. */
export function dragCrop(crop: Crop, grip: Grip, dx: number, dy: number): Crop {
  if (grip === "move")
    return {
      ...crop,
      x: clamp(crop.x + dx, 0, 100 - crop.width),
      y: clamp(crop.y + dy, 0, 100 - crop.height),
    };
  let left = crop.x;
  let top = crop.y;
  let right = crop.x + crop.width;
  let bottom = crop.y + crop.height;
  if (grip.includes("w")) left = clamp(left + dx, 0, right - SMALLEST);
  if (grip.includes("e")) right = clamp(right + dx, left + SMALLEST, 100);
  if (grip.includes("n")) top = clamp(top + dy, 0, bottom - SMALLEST);
  if (grip.includes("s")) bottom = clamp(bottom + dy, top + SMALLEST, 100);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Null when it's the whole image, which needs no crop. */
export function meaningful(crop: Crop): Crop | null {
  return crop.width > 99.5 && crop.height > 99.5 ? null : crop;
}

export interface Size {
  width: number;
  height: number;
}

/** How large the part that shows is, in the image's own pixels. */
export function croppedSize(natural: Size, crop: Crop | null): Size {
  const { width, height } = crop ?? WHOLE;
  return {
    width: (natural.width * width) / 100,
    height: (natural.height * height) / 100,
  };
}
