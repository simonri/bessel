import { linkify, shortLink } from "@/lib/linkify";

/** Text with its web and email addresses as links, which open in a new tab (the desktop app hands them to the browser). */
export function LinkifiedText({ text }: { text: string }) {
  return (
    <span>
      {linkify(text).map((part, i) =>
        part.type === "text" ? (
          part.text
        ) : (
          <a
            // biome-ignore lint/suspicious/noArrayIndexKey: parts are a fixed split of `text`
            key={i}
            href={part.href}
            target="_blank"
            rel="noopener noreferrer"
            title={part.href}
            onClick={(e) => e.stopPropagation()}
            className="text-info underline decoration-info/40 underline-offset-2 transition-colors hover:text-info hover:decoration-info"
          >
            {shortLink(part.href)}
          </a>
        ),
      )}
    </span>
  );
}
