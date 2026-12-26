/** The part of an image that shows, in percent of the whole. */
export interface Crop {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * An image in a task's description, which stays plain text that Claude and the phone can read:
 * `![name|width|crop=x,y,width,height](attachment:id)`, where only the name is always there.
 */
export interface ImageMarker {
  id: string;
  name: string;
  /** In pixels. As large as the image is, or as fits, when null. */
  width: number | null;
  crop: Crop | null;
}

export interface FoundMarker extends ImageMarker {
  from: number;
  to: number;
}

const MARKER_RE = /!\[([^\]\n]*)\]\(attachment:([^)\s]+)\)/g;
const PENDING = "pending:";

export const pendingId = () => `${PENDING}${crypto.randomUUID()}`;
/** Not uploaded yet, so it must never be saved. */
export const isPending = (id: string) => id.startsWith(PENDING);

function parseCrop(part: string): Crop | null {
  const [x, y, width, height] = (
    /^crop=([\d.]+),([\d.]+),([\d.]+),([\d.]+)$/.exec(part)?.slice(1) ?? []
  ).map(Number);
  const inside =
    width > 0 && height > 0 && x + width <= 101 && y + height <= 101;
  return inside ? { x, y, width, height } : null;
}

export function findMarkers(text: string): FoundMarker[] {
  return [...text.matchAll(MARKER_RE)].map((match) => {
    const parts = match[1].split("|");
    let width: number | null = null;
    let crop: Crop | null = null;
    while (parts.length > 1) {
      const last = parts[parts.length - 1];
      if (crop === null && width === null && parseCrop(last))
        crop = parseCrop(last);
      else if (width === null && /^[1-9]\d{0,4}$/.test(last))
        width = Number(last);
      else break;
      parts.pop();
    }
    return {
      id: match[2],
      name: parts.join("|"),
      width,
      crop,
      from: match.index,
      to: match.index + match[0].length,
    };
  });
}

const short = (value: number) => String(Math.round(value * 10) / 10);

export function formatMarker({ id, name, width, crop }: ImageMarker): string {
  const parts = [name.replace(/[[\]\n]/g, " ")];
  if (width !== null) parts.push(String(Math.round(width)));
  if (crop)
    parts.push(
      `crop=${[crop.x, crop.y, crop.width, crop.height].map(short).join(",")}`,
    );
  return `![${parts.join("|")}](attachment:${id})`;
}

export const imageIds = (text: string) =>
  new Set(findMarkers(text).map((marker) => marker.id));

/** The text with each image's marker rewritten, or taken out where `change` gives null. */
export function mapMarkers(
  text: string,
  change: (marker: ImageMarker) => ImageMarker | null,
): string {
  let result = "";
  let last = 0;
  for (const { from, to, ...marker } of findMarkers(text)) {
    const next = change(marker);
    result += text.slice(last, from) + (next ? formatMarker(next) : "");
    last = to;
  }
  return result + text.slice(last);
}
