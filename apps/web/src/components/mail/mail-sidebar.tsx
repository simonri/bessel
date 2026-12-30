import type { FolderRole, MailAccountSchema } from "@bessel/client";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@bessel/ui/components/dropdown-menu";
import {
  NAV_IDLE,
  NAV_ITEM_STYLE,
  NAV_PICKED,
} from "@bessel/ui/lib/control-style";
import {
  Archive,
  File,
  Folder,
  Inbox,
  type LucideIcon,
  PenLine,
  Send,
  Settings2,
  ShieldAlert,
  Tag,
  Trash2,
} from "lucide-react";
import { OptionSelect, PrimaryButton, SectionLabel } from "@/components/ui-kit";
import { cn } from "@/lib/utils";
import { labelsOf } from "./mail-labels";
import { MAIL_BAR } from "./mail-row";
import { MailSettingsItems } from "./mail-settings";
import { type MailView, ROLES } from "./use-mail";

const ICONS: Record<FolderRole, LucideIcon> = {
  inbox: Inbox,
  sent: Send,
  drafts: File,
  archive: Archive,
  junk: ShieldAlert,
  trash: Trash2,
};
const EVERY_ACCOUNT = "all";

function Place({
  icon: Icon,
  name,
  title,
  count = 0,
  countMeans,
  depth = 0,
  picked,
  onOpen,
}: {
  icon: LucideIcon;
  name: string;
  title?: string;
  count?: number;
  countMeans: string;
  depth?: number;
  picked: boolean;
  onOpen: () => void;
}) {
  return (
    <li style={{ paddingLeft: depth * 12 }}>
      <button
        type="button"
        title={title}
        aria-current={picked ? "page" : undefined}
        onClick={onOpen}
        className={cn(NAV_ITEM_STYLE, picked ? NAV_PICKED : NAV_IDLE)}
      >
        <Icon
          aria-hidden
          className={cn(
            "size-3.5 shrink-0",
            picked ? "text-normal" : "text-muted",
          )}
        />
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {count > 0 && (
          <span className="shrink-0 text-11 tabular-nums">
            {count.toLocaleString("en")}
            <span className="sr-only"> {countMeans}</span>
          </span>
        )}
      </button>
    </li>
  );
}

/** Where the mail lies. Beside the list on a wide screen; a phone has the same in a menu. */
export function MailSidebar({
  accounts,
  view,
  drafts,
  onView,
  onWrite,
  onConnect,
}: {
  accounts: MailAccountSchema[];
  /** Null while a search looks through all of it. */
  view: MailView | null;
  /** Begun here and not sent. */
  drafts: number;
  onView: (view: Pick<MailView, "role" | "folderId" | "accountId">) => void;
  onWrite: () => void;
  onConnect: () => void;
}) {
  const accountId = view?.accountId ?? null;
  const shown = accounts.filter((a) => !accountId || a.id === accountId);
  const folders = shown.flatMap((a) => a.folders);
  return (
    <aside
      aria-label="Mail folders"
      className="hidden w-52 shrink-0 flex-col border-r border-white/[0.07] @4xl/mail:flex"
    >
      <div className={cn(MAIL_BAR, "px-2")}>
        <PrimaryButton className="w-full" onClick={onWrite}>
          <PenLine />
          New mail
        </PrimaryButton>
      </div>
      {accounts.length > 1 && (
        <div className="shrink-0 px-2 pt-2">
          <OptionSelect
            aria-label="Account"
            value={accountId ?? EVERY_ACCOUNT}
            onChange={(id) =>
              onView({
                role: "inbox",
                folderId: null,
                accountId: id === EVERY_ACCOUNT ? null : id,
              })
            }
            options={[
              { value: EVERY_ACCOUNT, label: "All accounts" },
              ...accounts.map((a) => ({ value: a.id, label: a.email })),
            ]}
          />
        </div>
      )}
      <nav
        aria-label="Folders"
        className="min-h-0 flex-1 space-y-4 overflow-y-auto px-2 py-2"
      >
        <ul className="flex flex-col gap-0.5">
          {ROLES.filter(
            ({ role }) =>
              role === "inbox" ||
              (role === "drafts" && drafts > 0) ||
              folders.some((f) => f.role === role),
          ).map(({ role, label }) => (
            <Place
              key={role}
              icon={ICONS[role]}
              name={label}
              // Only what waits for the user: unread spam doesn't.
              count={
                role === "inbox"
                  ? folders
                      .filter((f) => f.role === role)
                      .reduce((sum, f) => sum + f.unread, 0)
                  : role === "drafts"
                    ? drafts
                    : 0
              }
              countMeans={role === "drafts" ? "not sent" : "unread"}
              picked={view?.role === role}
              onOpen={() => onView({ role, folderId: null, accountId })}
            />
          ))}
        </ul>
        {shown.map((account) => {
          const labels = labelsOf(account);
          if (labels.length === 0) return null;
          const google = account.provider === "google";
          return (
            <section key={account.id}>
              <SectionLabel className="mb-1 px-2">
                {google ? "Labels" : "Folders"}
                {shown.length > 1 && (
                  <span className="wrap-anywhere"> in {account.email}</span>
                )}
              </SectionLabel>
              <ul className="flex flex-col gap-0.5">
                {labels.map((label) => (
                  <Place
                    key={label.id}
                    icon={google ? Tag : Folder}
                    name={label.name}
                    title={label.path}
                    count={label.unread}
                    countMeans="unread"
                    depth={label.depth}
                    picked={view?.folderId === label.id}
                    onOpen={() =>
                      onView({ role: null, folderId: label.id, accountId })
                    }
                  />
                ))}
              </ul>
            </section>
          );
        })}
      </nav>
      <div className="shrink-0 border-t border-white/[0.07] p-2">
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button type="button" className={cn(NAV_ITEM_STYLE, NAV_IDLE)}>
              <Settings2 aria-hidden className="size-3.5 shrink-0 text-muted" />
              Mail settings
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="top">
            <MailSettingsItems onConnect={onConnect} />
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </aside>
  );
}
