import { getTaskAttachmentFile } from "@bessel/client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@bessel/ui/components/dialog";
import { FOCUS_RING } from "@bessel/ui/lib/control-style";
import { cn } from "@bessel/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { Copy, Crop as CropIcon, Maximize2, Trash2 } from "lucide-react";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { IconButton } from "@/components/ui-kit";
import { client } from "@/lib/client";
import { croppedSize, type Size } from "./crop";
import { CropImageDialog } from "./crop-image-dialog";
import type { Crop, ImageMarker } from "./image-marker";

const SMALLEST = 80;
const STEP = 20;

/** The image's file: the one just added here, or fetched with the user's session, which a plain `<img>` can't send. */
function useImageUrl(taskId: string | null, id: string, file?: File) {
  const { data, isError } = useQuery({
    queryKey: ["task-image", id],
    queryFn: async () => {
      const { data } = await getTaskAttachmentFile({
        client,
        path: { task_id: taskId ?? "", attachment_id: id },
        parseAs: "blob",
        throwOnError: true,
      });
      return data as Blob;
    },
    enabled: !file && taskId !== null,
    staleTime: Number.POSITIVE_INFINITY,
    meta: { errorToast: false },
  });
  const blob = file ?? data;
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) return;
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return { url, missing: !file && isError };
}

/** Only the part of the image that shows, filling the width it's given. */
export function CroppedImage({
  url,
  name,
  crop,
  natural,
  onSize,
  className,
  style,
}: {
  url: string;
  name: string;
  crop: Crop | null;
  natural: Size | null;
  onSize?: (size: Size) => void;
  className?: string;
  style?: CSSProperties;
}) {
  const part = natural && croppedSize(natural, crop);
  return (
    <span
      className={cn("relative block overflow-hidden", className)}
      style={{
        ...style,
        aspectRatio: part ? `${part.width} / ${part.height}` : undefined,
      }}
    >
      <img
        src={url}
        alt={name}
        draggable={false}
        onLoad={(e) =>
          onSize?.({
            width: e.currentTarget.naturalWidth,
            height: e.currentTarget.naturalHeight,
          })
        }
        className={crop ? "absolute max-w-none" : "block w-full"}
        style={
          crop
            ? {
                width: `${10_000 / crop.width}%`,
                left: `${(-crop.x / crop.width) * 100}%`,
                top: `${(-crop.y / crop.height) * 100}%`,
              }
            : undefined
        }
      />
    </span>
  );
}

async function asPng(url: string, crop: Crop | null): Promise<Blob> {
  const image = new Image();
  image.src = url;
  await image.decode();
  const natural = { width: image.naturalWidth, height: image.naturalHeight };
  const part = croppedSize(natural, crop);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(part.width));
  canvas.height = Math.max(1, Math.round(part.height));
  const x = ((crop?.x ?? 0) * natural.width) / 100;
  const y = ((crop?.y ?? 0) * natural.height) / 100;
  canvas
    .getContext("2d")
    ?.drawImage(
      image,
      x,
      y,
      part.width,
      part.height,
      0,
      0,
      canvas.width,
      canvas.height,
    );
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (png) => (png ? resolve(png) : reject(new Error("No image"))),
      "image/png",
    ),
  );
}

async function copyImage(url: string, crop: Crop | null) {
  try {
    await navigator.clipboard.write([
      new ClipboardItem({ "image/png": asPng(url, crop) }),
    ]);
    toast.success("Image copied");
  } catch {
    toast.error("Couldn't copy the image");
  }
}

/** An image in a task: as large as it was made, with what you can do to it shown when you point at it. */
export function TaskImage({
  taskId,
  marker,
  file,
  uploading,
  onChange,
  onRemove,
}: {
  taskId: string | null;
  marker: ImageMarker;
  /** The image itself when it was added just now. */
  file?: File;
  uploading?: boolean;
  /** Left out for an image that isn't in the text, which has nowhere to keep its size. */
  onChange?: (change: Partial<Pick<ImageMarker, "width" | "crop">>) => void;
  onRemove: () => void;
}) {
  const { url, missing } = useImageUrl(taskId, marker.id, file);
  const [natural, setNatural] = useState<Size | null>(null);
  const [dragged, setDragged] = useState<number | null>(null);
  const [open, setOpen] = useState<"full" | "crop" | null>(null);
  const frame = useRef<HTMLSpanElement>(null);
  const name = marker.name || "Image";

  const width =
    dragged ??
    marker.width ??
    (natural && croppedSize(natural, marker.crop).width);
  const room = () =>
    frame.current?.parentElement?.closest("[data-image-room]")?.clientWidth ??
    Number.POSITIVE_INFINITY;
  const fit = (value: number) =>
    Math.round(Math.max(SMALLEST, Math.min(value, room())));

  if (missing)
    return (
      <span className="my-1 flex w-fit max-w-full items-center gap-2 rounded-lg bg-white/[0.03] py-1 pr-1 pl-3 text-12 text-muted">
        <span className="min-w-0 truncate">Couldn't load {name}</span>
        <IconButton aria-label="Remove image" destructive onClick={onRemove}>
          <Trash2 />
        </IconButton>
      </span>
    );

  return (
    <span
      ref={frame}
      className="group/image relative my-1 inline-block max-w-full align-top text-12"
      style={{ width: width ?? 320 }}
    >
      {url ? (
        <CroppedImage
          url={url}
          name={name}
          crop={marker.crop}
          natural={natural}
          onSize={setNatural}
          className="rounded-lg"
        />
      ) : (
        <span className="block h-40 animate-pulse rounded-lg bg-white/[0.03]" />
      )}
      {uploading && (
        <span
          role="status"
          className="absolute bottom-2 left-2 rounded-md bg-popover px-2 py-1 text-11 text-soft"
        >
          Uploading…
        </span>
      )}
      {url && (
        <span
          className={cn(
            "absolute top-2 z-10 flex gap-0.5 rounded-lg border border-white/10 bg-popover p-0.5 opacity-0 transition-opacity duration-150 group-focus-within/image:opacity-100 group-hover/image:opacity-100 pointer-coarse:opacity-100",
            (width ?? 0) < 180 ? "left-2" : "right-2",
          )}
        >
          <IconButton aria-label="Full screen" onClick={() => setOpen("full")}>
            <Maximize2 />
          </IconButton>
          <IconButton
            aria-label="Copy image"
            onClick={() => void copyImage(url, marker.crop)}
          >
            <Copy />
          </IconButton>
          {onChange && (
            <IconButton
              aria-label="Crop image…"
              onClick={() => setOpen("crop")}
            >
              <CropIcon />
            </IconButton>
          )}
          <IconButton aria-label="Remove image" destructive onClick={onRemove}>
            <Trash2 />
          </IconButton>
        </span>
      )}
      {url && onChange && width !== null && (
        // biome-ignore lint/a11y/useSemanticElements: a line you can move, which <hr> is not
        <span
          role="separator"
          aria-orientation="vertical"
          aria-label="Image width"
          aria-valuenow={Math.round(width)}
          aria-valuemin={SMALLEST}
          aria-valuetext={`${Math.round(width)} pixels`}
          title="Drag to resize, double-click for the original size"
          tabIndex={0}
          className={cn(
            "absolute inset-y-0 right-0 flex w-3 cursor-ew-resize touch-none items-center justify-center rounded-md opacity-0 transition-opacity duration-150 group-hover/image:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100",
            FOCUS_RING,
          )}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            setDragged(frame.current?.offsetWidth ?? width);
          }}
          onPointerMove={(e) => {
            const left = frame.current?.getBoundingClientRect().left;
            if (dragged !== null && left !== undefined)
              setDragged(fit(e.clientX - left));
          }}
          onPointerUp={() => {
            if (dragged !== null) onChange({ width: dragged });
            setDragged(null);
          }}
          onPointerCancel={() => setDragged(null)}
          onDoubleClick={() => onChange({ width: null })}
          onKeyDown={(e) => {
            const step = { ArrowLeft: -STEP, ArrowRight: STEP }[e.key];
            if (!step) return;
            e.preventDefault();
            onChange({
              width: fit((frame.current?.offsetWidth ?? width) + step),
            });
          }}
        >
          <span className="h-10 max-h-1/2 w-1 rounded-full bg-white shadow" />
        </span>
      )}
      {url && natural && (
        <Dialog
          open={open === "full"}
          onOpenChange={(shown) => setOpen(shown ? "full" : null)}
        >
          <FullScreenImage url={url} marker={marker} natural={natural} />
        </Dialog>
      )}
      {url && natural && onChange && (
        <CropImageDialog
          open={open === "crop"}
          onOpenChange={(shown) => setOpen(shown ? "crop" : null)}
          url={url}
          name={name}
          natural={natural}
          crop={marker.crop}
          onCrop={(crop) => onChange({ crop })}
        />
      )}
    </span>
  );
}

function FullScreenImage({
  url,
  marker,
  natural,
}: {
  url: string;
  marker: ImageMarker;
  natural: Size;
}) {
  const part = croppedSize(natural, marker.crop);
  return (
    <DialogContent className="inset-0 h-dvh max-h-none max-w-none translate-0 items-center justify-center overflow-hidden rounded-none border-0 p-0">
      <DialogTitle className="sr-only">{marker.name || "Image"}</DialogTitle>
      <DialogDescription className="sr-only">
        The image in full screen
      </DialogDescription>
      <CroppedImage
        url={url}
        name={marker.name || "Image"}
        crop={marker.crop}
        natural={natural}
        style={{
          width: `min(100vw, ${(100 * part.width) / part.height}dvh, ${Math.max(part.width, 1)}px)`,
        }}
      />
    </DialogContent>
  );
}
