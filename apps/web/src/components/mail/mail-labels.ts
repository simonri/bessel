import type { MailAccountSchema, MailFolderSchema } from "@bessel/client";

export interface MailLabel {
  id: string;
  /** The whole name, such as "Travel/Japan". */
  path: string;
  /** What is left to say under the label it lies in. */
  name: string;
  depth: number;
  unread: number;
}

/** An account's own labels or folders by name, each right after the one it lies in. */
export function labelsOf(account: MailAccountSchema): MailLabel[] {
  const own = account.folders.filter((f) => f.role === null);
  const names = new Set(own.map((f) => f.name));
  const place = ({ id, name: path, unread }: MailFolderSchema): MailLabel => {
    const parts = path.split("/");
    const above = parts
      .slice(0, -1)
      .map((_, i) => parts.slice(0, i + 1).join("/"))
      .filter((parent) => names.has(parent));
    const parent = above.at(-1);
    return {
      id,
      path,
      name: parent ? path.slice(parent.length + 1) : path,
      depth: above.length,
      unread,
    };
  };
  const compare = new Intl.Collator("en", { numeric: true }).compare;
  return own.map(place).sort((a, b) => {
    const [x, y] = [a.path.split("/"), b.path.split("/")];
    const at = x.findIndex((part, i) => part !== y[i]);
    if (at === -1) return x.length - y.length;
    return y[at] === undefined ? 1 : compare(x[at], y[at]);
  });
}
