const QUOTES =
  ".gmail_quote, .gmail_quote_container, blockquote[type=cite], .yahoo_quoted, .moz-cite-prefix, #appendonsend, #divRplyFwdMsg, #mail-editor-reference-message-container";
/** Outlook marks where the quote starts, and puts it after that. */
const STARTS = "#appendonsend, #divRplyFwdMsg";
const PASSED_ON = /forwarded message|begin forwarded|vidarebefordrat/i;

const words = (text: string | null) => (text ?? "").replace(/[\s\u200b]+/g, "");

const hasPicture = (node: Node) =>
  node instanceof Element &&
  (node.matches("img") || !!node.querySelector("img"));

/**
 * An answer without the mail it answers, which is in the conversation already.
 * Null when there is nothing to leave out, or when it would take away something
 * that is only here: a mail passed on, or answers written between the lines.
 */
export function htmlWithoutQuote(html: string): string | null {
  const page = new DOMParser().parseFromString(html, "text/html");
  const first = page.body.querySelector(QUOTES);
  if (!first || PASSED_ON.test(page.body.textContent ?? "")) return null;
  const start = page.createComment("");
  first.before(start);
  for (const mark of page.body.querySelectorAll(STARTS))
    while (mark.nextSibling) mark.nextSibling.remove();
  for (const quote of page.body.querySelectorAll(QUOTES)) quote.remove();

  const before = page.createRange();
  before.setStart(page.body, 0);
  before.setEndBefore(start);
  const after = page.createRange();
  after.setStartAfter(start);
  after.setEnd(page.body, page.body.childNodes.length);
  if (!words(before.toString()) || words(after.toString())) return null;
  // The empty lines that stood between the answer and the quote.
  let end = page.body.lastChild;
  while (end && !words(end.textContent) && !hasPicture(end)) {
    end.remove();
    end = page.body.lastChild;
  }
  return page.head.innerHTML + page.body.innerHTML;
}

/** The same for a mail of plain text, where a quote is lines that start with ">". */
export function textWithoutQuote(text: string): string | null {
  if (PASSED_ON.test(text)) return null;
  const lines = text.trimEnd().split("\n");
  let end = lines.length;
  while (end > 0 && /^\s*(>|$)/.test(lines[end - 1])) end -= 1;
  if (!lines.slice(end).some((line) => line.trim().startsWith(">")))
    return null;
  // "On Monday, Robin wrote:", which may take two lines.
  if (/:\s*$/.test(lines[end - 1] ?? "")) {
    end -= 1;
    if (end > 0 && /^(on|den) /i.test(lines[end - 1].trim())) end -= 1;
  }
  const own = lines.slice(0, end).join("\n").trim();
  return own && !own.split("\n").some((line) => line.startsWith(">"))
    ? own
    : null;
}

/** Whether a mail is only words, and can be shown as the app's own text instead of on white paper. */
export function isPlainLetter(html: string): boolean {
  return (
    !/<table|<img(?![^>]+src=["']cid:)|bgcolor=|\bbackground=/i.test(html) &&
    !/background(-color|-image)?\s*:(?!\s*(white|#fff(fff)?|none|transparent|inherit|initial|rgba?\(255,\s*255,\s*255))/i.test(
      html,
    )
  );
}
