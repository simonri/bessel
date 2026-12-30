import { downloadMailAttachment, type MailMessageSchema } from "@bessel/client";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { client } from "@/lib/client";
import { cn } from "@/lib/utils";
import { isPlainLetter } from "./mail-quote";

const MAX_INLINE_BYTES = 5_000_000;
const PADDING = 16;
const SMALLEST_ZOOM = 0.45;
/** A layout that follows the frame's own height would grow with it for ever. */
const MAX_RESIZES = 40;

function readAsDataUrl(data: Blob, type: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(new Blob([data], { type }));
  });
}

/** The pictures that came with the mail, by the id its text shows them with. */
function useInlinePictures(message: MailMessageSchema) {
  const pictures = message.attachments.filter(
    (a) =>
      a.content_id &&
      /^image\/(png|jpe?g|gif|webp)$/i.test(a.content_type) &&
      a.size <= MAX_INLINE_BYTES,
  );
  const { data } = useQuery({
    queryKey: ["mail-pictures", message.id],
    queryFn: async () => {
      const loaded = await Promise.allSettled(
        pictures.map(async (a): Promise<[string, string]> => {
          const { data } = await downloadMailAttachment({
            client,
            path: { message_id: message.id, number: a.number },
            parseAs: "blob",
            throwOnError: true,
          });
          return [
            a.content_id as string,
            await readAsDataUrl(data as Blob, a.content_type),
          ];
        }),
      );
      return Object.fromEntries(
        loaded.flatMap((p) => (p.status === "fulfilled" ? [p.value] : [])),
      );
    },
    enabled: pictures.length > 0,
    staleTime: Number.POSITIVE_INFINITY,
  });
  return data;
}

/** The whole page inside the frame. Its own rules let nothing run, nothing be sent, and no picture be fetched from the web until asked for. */
export function frameDocument(
  html: string,
  remotePictures: boolean,
  inline: Record<string, string> = {},
  plain = false,
): string {
  const filled = html.replace(
    /cid:([^"'\s)>]+)/gi,
    (whole, id: string) => inline[id] ?? inline[decodeId(id)] ?? whole,
  );
  const pictures = remotePictures ? "data: https: http:" : "data:";
  const look = plain
    ? "html{color:#ccc}body{font:13px/1.6 system-ui,sans-serif}*{color:inherit!important;background:none!important}a{text-decoration:underline}"
    : `body{padding:${PADDING}px;background:#fff;color:#1c1c1e;font:14px/1.5 system-ui,sans-serif}`;
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src ${pictures}; form-action 'none'">
<meta name="referrer" content="no-referrer"><base target="_blank">
<style>html,body{height:auto!important;min-height:0!important;margin:0}body{overflow-wrap:anywhere}img{max-width:100%}pre{white-space:pre-wrap}${look}</style>
</head><body>${filled}</body></html>`;
}

function decodeId(id: string): string {
  try {
    return decodeURIComponent(id);
  } catch {
    return id;
  }
}

/**
 * A mail as its sender made it: a designed one on paper of its own, a letter of
 * only words as the app's own text. The frame can't run
 * scripts; it shares the app's origin only so its height can be measured.
 */
export function MailFrame({
  message,
  html,
  remotePictures,
}: {
  message: MailMessageSchema;
  /** What of it is shown. */
  html: string;
  remotePictures: boolean;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [loaded, setLoaded] = useState(0);
  const inline = useInlinePictures(message);
  const plain = isPlainLetter(html);
  const page = useMemo(
    () => frameDocument(html, remotePictures, inline, plain),
    [html, remotePictures, inline, plain],
  );

  useEffect(() => {
    const element = frame.current;
    const body = element?.contentDocument?.body;
    if (!loaded || !element || !body) return;
    // Where it really leads, whatever its words say.
    for (const link of body.querySelectorAll("a")) link.title = link.href;
    if (plain)
      body.parentElement?.style.setProperty(
        "color",
        getComputedStyle(element).color,
        "important",
      );
    let resizes = 0;
    let width = 0;
    const fit = () => {
      if (element.clientWidth !== width) {
        width = element.clientWidth;
        resizes = 0;
        body.style.zoom = "1";
        // Letters made for a wide window are shrunk to fit a phone, as other mail apps do.
        if (body.scrollWidth > width + 1) {
          const wanted = body.scrollWidth + PADDING;
          body.style.zoom = String(Math.max(SMALLEST_ZOOM, width / wanted));
        }
      }
      const height = Math.ceil(body.getBoundingClientRect().height);
      if (
        resizes < MAX_RESIZES &&
        Math.abs(height - element.clientHeight) > 1
      ) {
        resizes += 1;
        element.style.height = `${height}px`;
      }
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(body);
    observer.observe(element);
    return () => observer.disconnect();
  }, [loaded, plain]);

  return (
    <iframe
      ref={frame}
      title="The mail's text"
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      srcDoc={page}
      onLoad={() => setLoaded((n) => n + 1)}
      className={cn(
        "block h-40 w-full text-normal",
        !plain && "rounded-lg bg-white",
      )}
    />
  );
}
