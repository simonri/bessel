import { downloadMailAttachment, type MailMessageSchema } from "@bessel/client";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { client } from "@/lib/client";
import { isPlainLetter } from "./mail-quote";

const MAX_INLINE_BYTES = 5_000_000;
const PADDING = 16;
const SMALLEST_ZOOM = 0.4;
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

/** On the elements themselves, as a mail's own rules may insist on being as tall as the window. */
const AS_TALL_AS_THE_MAIL =
  "height:auto!important;min-height:0!important;max-height:none!important;margin-block:0!important;position:static!important;";

/** The colour a mail has behind all of it, which then goes to the edges of its paper. */
function pageColour(body: HTMLElement): string | null {
  const { width, height } = body.getBoundingClientRect();
  const view = body.ownerDocument.defaultView;
  let element: Element | null = body;
  while (element && view) {
    const { backgroundColor } = view.getComputedStyle(element);
    if (!/^(transparent|rgba\(.*, 0\))$/.test(backgroundColor))
      return backgroundColor;
    element =
      [...element.children].find((child) => {
        const box = child.getBoundingClientRect();
        return (
          box.width >= width - 2 * PADDING - 1 &&
          box.height >= height - 2 * PADDING - 1
        );
      }) ?? null;
  }
  return null;
}

/** A box that scrolls inside a mail shows all of it instead: only the page scrolls. */
function unfold(body: HTMLElement) {
  const view = body.ownerDocument.defaultView;
  for (const box of body.querySelectorAll<HTMLElement>("*")) {
    const look = view?.getComputedStyle(box);
    if (!look || !/auto|scroll/.test(look.overflowX + look.overflowY)) continue;
    box.style.setProperty("overflow", "visible", "important");
    box.style.setProperty("max-height", "none", "important");
    if (box.scrollHeight > box.clientHeight + 1)
      box.style.setProperty("height", "auto", "important");
  }
}

function hasTextBeyond(body: HTMLElement, width: number): boolean {
  const page = body.ownerDocument;
  const texts = page.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const range = page.createRange();
  while (texts.nextNode()) {
    if (!texts.currentNode.nodeValue?.trim()) continue;
    range.selectNodeContents(texts.currentNode);
    if (range.getBoundingClientRect().right > width + 1) return true;
  }
  return false;
}

/** The whole page inside the frame. Its own rules let nothing run, nothing be sent, and no picture be fetched from the web until asked for. */
export function frameDocument(
  html: string,
  remotePictures: boolean,
  inline: Record<string, string> = {},
  plain = false,
): string {
  const filled = inLight(html).replace(
    /cid:([^"'\s)>]+)/gi,
    (whole, id: string) => inline[id] ?? inline[decodeId(id)] ?? whole,
  );
  const pictures = remotePictures ? "data: https: http:" : "data:";
  const look = plain
    ? "html{color:#ccc}body{font:13px/1.6 system-ui,sans-serif}*{color:inherit!important;background:none!important}a{text-decoration:underline}"
    : `html{background:#fff}body{padding:${PADDING}px;color:#1c1c1e;font:14px/1.5 system-ui,sans-serif}`;
  return `<!doctype html><html style="${AS_TALL_AS_THE_MAIL}overflow:auto hidden!important"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src ${pictures}; form-action 'none'">
<meta name="referrer" content="no-referrer"><base target="_blank">
<style>html,body{margin:0}body{overflow-wrap:anywhere}img{max-width:100%}pre{white-space:pre-wrap}${look}</style>
</head><body style="${AS_TALL_AS_THE_MAIL}display:flow-root!important;box-sizing:border-box!important;width:auto!important">${filled}</body></html>`;
}

/** The paper is white, so a mail's own colours for a dark screen would put white words on it. */
function inLight(html: string): string {
  return html.replace(/<style[\s\S]*?<\/style>/gi, (rules) =>
    rules.replace(
      /\(\s*prefers-color-scheme\s*:\s*dark\s*\)/gi,
      "(max-width:0)",
    ),
  );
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
    else {
      const colour = pageColour(body);
      if (colour) body.ownerDocument.documentElement.style.background = colour;
    }
    let resizes = 0;
    let width = 0;
    /** How far below its own text a mail has placed something. */
    let outside = 0;
    const page = body.ownerDocument.documentElement;
    unfold(body);
    const fit = () => {
      if (element.clientWidth !== width) {
        outside = 0;
        width = element.clientWidth;
        resizes = 0;
        body.style.zoom = "1";
        // Letters made for a wide window are shrunk to fit a phone, as other mail apps do.
        let zoom = 1;
        const spill = () => page.scrollWidth - width;
        // Shrinking moves the lines about, so once isn't always enough.
        for (let tries = 0; tries < 4 && zoom > SMALLEST_ZOOM; tries += 1) {
          const before = spill();
          if (before <= 1) break;
          const last = zoom;
          zoom = Math.max(
            SMALLEST_ZOOM,
            (zoom * width) / (page.scrollWidth + PADDING),
          );
          body.style.zoom = String(zoom);
          // Something that is always wider than the window, however small.
          if (spill() > before * 0.7) {
            zoom = last;
            body.style.zoom = String(zoom);
            break;
          }
        }
        page.style.setProperty(
          "overflow-x",
          spill() > 1 && hasTextBeyond(body, width) ? "auto" : "hidden",
          "important",
        );
      }
      const flow = Math.ceil(body.getBoundingClientRect().height);
      if (page.scrollHeight > Math.max(flow, element.clientHeight) + 1)
        outside = page.scrollHeight - flow;
      const height = flow + outside;
      const change = height - element.clientHeight;
      // One laid out by how tall the window is could go back and forth: the taller one wins.
      if (
        resizes < MAX_RESIZES &&
        (change > 1 || (change < -1 && resizes < 6))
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
      // Straight corners: in round ones the white paper shines through a coloured mail.
      className="block h-40 w-full text-normal"
    />
  );
}
