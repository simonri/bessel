const HIDDEN = "svg, script, style, .sr-only, [aria-hidden=true]";

const frame = () => new Promise((done) => requestAnimationFrame(done));

/** Waits for fonts, popover placement and opening animations, which all move things. */
async function settle() {
  await document.fonts.ready;
  for (let i = 0; i < 3; i++) await frame();
  for (const animation of document.getAnimations()) {
    try {
      animation.finish();
    } catch {
      // An endless one, such as a spinner, can't be finished.
    }
  }
  for (let i = 0; i < 2; i++) await frame();
}

/** Whether something around it scrolls or cuts it off, so it can't stick out of the page. */
function isContained(element: Element | null): boolean {
  for (let el = element; el && el !== document.body; el = el.parentElement) {
    if (getComputedStyle(el).overflowX !== "visible") return true;
  }
  return false;
}

/** Text its box cuts off mid-letter, with no "…" to say there's more. */
function isCutOff(text: DOMRect, parent: Element): boolean {
  if (text.width === 0 || text.height === 0) return false;
  for (
    let el: Element | null = parent;
    el && el !== document.body;
    el = el.parentElement
  ) {
    const { overflowX, textOverflow, webkitLineClamp } = getComputedStyle(el);
    if (overflowX === "visible") continue;
    if (overflowX === "auto" || overflowX === "scroll") return false;
    if (textOverflow === "ellipsis" || webkitLineClamp !== "none") return false;
    const box = el.getBoundingClientRect();
    return box.width > 0 && text.right > box.right + 1 && text.left < box.right;
  }
  return false;
}

/** The narrowest a shortened text can be and still say something. */
const READABLE = 40;

/** A box so narrow that "…" replaces nearly all of its text. */
function isSquashed(element: Element): boolean {
  // A calendar event is as wide as its day; the whole name is a tap away.
  if (element.closest("[data-event-chip]")) return false;
  return (
    getComputedStyle(element).textOverflow === "ellipsis" &&
    element.clientHeight > 0 &&
    element.clientWidth < READABLE &&
    element.scrollWidth > element.clientWidth + 1
  );
}

/** What is meant to scroll down shouldn't scroll sideways too; that hides text past its edge. */
function scrollsSideways(element: Element): boolean {
  return (
    element.matches(
      "[role=dialog], [role=alertdialog], [class*=overflow-y-auto]:not([class*=overflow-x-])",
    ) &&
    getComputedStyle(element).overflowX !== "hidden" &&
    element.scrollWidth > element.clientWidth + 1
  );
}

function sticksOut({ width, height, left, right }: DOMRect): boolean {
  const screen = document.documentElement.clientWidth;
  return width > 0 && height > 0 && (right > screen + 1 || left < -1);
}

/** What reaches outside the screen or is cut off at the side, described for whoever reads the failure. */
export async function findOverflow(): Promise<string[]> {
  await settle();
  const found: string[] = [];
  const nodes = document.createTreeWalker(
    document.body,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
  );
  const range = document.createRange();
  for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
    const element = node instanceof Element ? node : node.parentElement;
    if (!element || element.closest(HIDDEN)) continue;
    const isText = node.nodeType === Node.TEXT_NODE;
    if (!isText && scrollsSideways(element)) {
      found.push(
        `something that scrolls sideways, ${element.scrollWidth} px in ${element.clientWidth}`,
      );
    }
    if (!isText && isSquashed(element)) {
      found.push(
        `"${element.textContent?.trim().slice(0, 40)}" has only ${element.clientWidth} px`,
      );
    }
    if (isText) range.selectNodeContents(node);
    const rect = (isText ? range : element).getBoundingClientRect();
    if (isText && node.textContent?.trim() && isCutOff(rect, element)) {
      found.push(`"${node.textContent.trim().slice(0, 40)}" is cut off`);
    }
    if (!sticksOut(rect)) continue;
    if (isContained(isText ? element : element.parentElement)) continue;
    const text = node.textContent?.trim().slice(0, 40);
    found.push(
      `${isText ? "text" : `<${element.localName}>`} "${text}" at ${Math.round(rect.left)}-${Math.round(rect.right)} px`,
    );
  }
  return found;
}

/** Pictures that came back as something the browser can't show. */
export function findBrokenPictures(): string[] {
  return [...document.images]
    .filter((image) => image.src && image.complete && !image.naturalWidth)
    .map((image) => image.src.slice(0, 80));
}
