import {
  deleteWhatsappMessagesMutation,
  disconnectMailAccountMutation,
  getAvanzaOptions,
  getLocationHistorySummaryOptions,
  getMontroseOptions,
  getWhatsappStatusOptions,
  getWhatsappStatusQueryKey,
  listActivitySourcesOptions,
  listBankConnectionsOptions,
} from "@bessel/client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@bessel/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@bessel/ui/components/dropdown-menu";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format, formatDistanceToNow } from "date-fns";
import {
  Activity,
  AlertTriangle,
  Check,
  ChevronDown,
  Gem,
  HeartPulse,
  Landmark,
  Mail,
  MapPin,
  MessageSquare,
  MoreHorizontal,
  Plus,
  TrendingUp,
} from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { toast } from "sonner";
import { requestAddAccount } from "@/components/accounts/account-actions";
import { ICloudConnectDialog } from "@/components/calendar/icloud-connect-dialog";
import {
  useCalendarAccounts,
  useCalendarActions,
} from "@/components/calendar/use-calendar-data";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { useContactSources } from "@/components/contacts/use-contacts";
import { CopyButton } from "@/components/copy-button";
import { IntegrationIcon } from "@/components/integration-icons";
import { MailConnectDialog } from "@/components/mail/mail-connect-dialog";
import { refreshMail, useMailAccounts } from "@/components/mail/use-mail";
import { useOpenPage } from "@/components/open-page-context";
import type { PageKey } from "@/components/pages";
import { useConnectorAddress } from "@/components/settings-claude-page";
import {
  useCloseSettings,
  useOpenSettings,
} from "@/components/settings-dialog";
import { SettingsPageHeader } from "@/components/settings-ui";
import {
  IconButton,
  PrimaryButton,
  SearchInput,
  Segmented,
  SoftButton,
  TextInput,
} from "@/components/ui-kit";
import {
  WhatsAppLinkDialog,
  whatsAppReader,
} from "@/components/whatsapp-link-dialog";
import { useSettings } from "@/hooks/use-settings";
import { client } from "@/lib/client";
import { isDesktop } from "@/lib/environment";
import { parseAddress } from "@/lib/hyperliquid";
import { revokeIngestTokens } from "@/lib/ingest-token";
import { cn } from "@/lib/utils";

export type IntegrationsTab = "connected" | "add";

/** Name, what it brings in, status, and the row's menu. On a phone, the status goes under the name. */
const COLUMNS =
  "grid grid-cols-[minmax(0,1fr)_1.75rem] items-center gap-x-4 gap-y-1.5 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,12rem)_1.75rem]";

interface Item {
  key: string;
  icon: ReactNode;
  name: string;
  detail?: ReactNode;
  brings: string;
  status: ReactNode;
  /** Menu items for a connected row. */
  menu?: ReactNode;
}

function Healthy({ children }: { children: ReactNode }) {
  return (
    <span className="flex min-w-0 items-center gap-2 text-12 text-muted">
      <Check className="size-4 shrink-0 text-normal" aria-hidden />
      <span className="truncate">{children}</span>
    </span>
  );
}

function Problem({ children }: { children: string }) {
  return (
    <span
      title={children}
      className="flex min-w-0 items-center gap-2 text-12 leading-snug text-warning/90"
    >
      <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
      <span className="line-clamp-2">{children}</span>
    </span>
  );
}

function Waiting({ children }: { children: ReactNode }) {
  return <span className="truncate text-12 text-muted">{children}</span>;
}

/** When it last synced, what went wrong, or that the first sync is still running. */
function syncStatus(lastSyncedAt: Date | null, syncError: string | null) {
  if (syncError) return <Problem>{syncError}</Problem>;
  if (!lastSyncedAt) return <Waiting>Getting the first sync done…</Waiting>;
  return (
    <Healthy>
      Synced {formatDistanceToNow(lastSyncedAt, { addSuffix: true })}
    </Healthy>
  );
}

/** The reader runs on the user's computer, so a night of silence is nothing; days of it is. */
const READER_SILENT_MS = 3 * 24 * 60 * 60 * 1000;

function readerStatus(lastHeardAt: Date | null) {
  if (!lastHeardAt) return <Waiting>Not reading</Waiting>;
  const ago = formatDistanceToNow(lastHeardAt, { addSuffix: true });
  return Date.now() - lastHeardAt.getTime() > READER_SILENT_MS ? (
    <Problem>{`The reader on your computer was last heard ${ago}`}</Problem>
  ) : (
    <Healthy>Reading, last heard {ago}</Healthy>
  );
}

function Row({ item }: { item: Item }) {
  return (
    <tr
      data-integration={item.key}
      className={cn(
        COLUMNS,
        // A hovered row becomes one rounded highlight: its own divider and the
        // one above it (the previous row's) step aside.
        "min-h-14 rounded-lg max-md:py-2.5 border-b border-white/[0.07] px-2 transition-colors duration-150 hover:border-transparent hover:bg-white/[0.06] [&:has(+tr:hover)]:border-transparent",
      )}
    >
      <td className="flex min-w-0 items-center gap-3">
        {item.icon}
        <div className="min-w-0">
          <p className="truncate text-13 text-strong">{item.name}</p>
          {item.detail && (
            <p className="truncate text-12 text-muted">{item.detail}</p>
          )}
        </div>
      </td>
      <td className="truncate text-13 text-soft max-md:hidden">
        {item.brings}
      </td>
      <td className="flex min-w-0 items-center max-md:col-span-2 max-md:pl-11">
        {item.status}
      </td>
      <td className="flex justify-end max-md:col-start-2 max-md:row-start-1">
        {item.menu && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton title={`Manage ${item.name}`}>
                <MoreHorizontal />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">{item.menu}</DropdownMenuContent>
          </DropdownMenu>
        )}
      </td>
    </tr>
  );
}

/** A real table, laid out as grid rows so columns line up without table sizing. */
function Table({ items, empty }: { items: Item[]; empty: ReactNode }) {
  return (
    <div className="mt-5">
      <table aria-label="Integrations" className="block w-full">
        <thead className="block">
          <tr
            className={cn(
              COLUMNS,
              "h-9 border-b border-white/10 px-2 text-12 text-muted",
            )}
          >
            <th className="text-left font-normal">Integration</th>
            <th className="text-left font-normal max-md:hidden">Brings in</th>
            <th className="text-left font-normal max-md:hidden">Status</th>
            <th className="sr-only">Actions</th>
          </tr>
        </thead>
        <tbody className="block">
          {items.map((item) => (
            <Row key={item.key} item={item} />
          ))}
        </tbody>
      </table>
      {items.length === 0 && (
        <div className="flex flex-col items-center gap-3 py-14 text-center text-13 text-muted">
          {empty}
        </div>
      )}
    </div>
  );
}

/** Sends the user to a page to finish something there, closing Settings on the way. */
function useGoTo() {
  const openPage = useOpenPage();
  const close = useCloseSettings();
  return (page: PageKey) => {
    close();
    openPage(page);
  };
}

function HyperliquidDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { update } = useSettings();
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseAddress(input);
    if (!parsed) {
      setError("That isn't a wallet address. It's 0x and 40 characters.");
      return;
    }
    update({ hyperliquidAddress: parsed });
    setInput("");
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Add Hyperliquid</DialogTitle>
          <DialogDescription>
            Bessel follows a wallet&rsquo;s positions read-only. It can&rsquo;t
            trade.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-2">
          <TextInput
            aria-label="Hyperliquid wallet address"
            placeholder="0x… or hypurrscan.io/address/0x…"
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setError(null);
            }}
            className="font-mono text-12"
          />
          {error && <p className="text-12 text-danger">{error}</p>}
          <DialogFooter>
            <PrimaryButton type="submit" disabled={!input.trim()}>
              Add wallet
            </PrimaryButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function matches(item: Item, query: string): boolean {
  const text =
    `${item.name} ${typeof item.detail === "string" ? item.detail : ""} ${item.brings}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => text.includes(word));
}

/**
 * Every integration in one place: what's connected and how it's doing, and
 * what can still be added. Pages read from whatever is connected here.
 */
export function IntegrationsPage({
  tab: controlledTab,
  onTabChange,
}: {
  tab?: IntegrationsTab;
  onTabChange?: (tab: IntegrationsTab) => void;
}) {
  const [ownTab, setOwnTab] = useState<IntegrationsTab>("connected");
  const tab = controlledTab ?? ownTab;
  const setTab = onTabChange ?? setOwnTab;
  const [query, setQuery] = useState("");

  const goTo = useGoTo();
  const openSettings = useOpenSettings();
  const { settings, update } = useSettings();
  const { accounts } = useCalendarAccounts();
  const actions = useCalendarActions();
  const { sources, allowEditing } = useContactSources();
  const { data: banks } = useQuery(listBankConnectionsOptions({ client }));
  const { data: avanza } = useQuery(getAvanzaOptions({ client }));
  const { data: montrose } = useQuery(getMontroseOptions({ client }));
  const { data: timeline } = useQuery(
    getLocationHistorySummaryOptions({ client }),
  );
  const reader = whatsAppReader();
  const { data: whatsapp } = useQuery({
    ...getWhatsappStatusOptions({ client }),
    refetchInterval: reader ? 15_000 : false,
  });
  const { data: local } = useQuery({
    queryKey: ["whatsapp-reader"],
    queryFn: () => reader?.status() ?? null,
    enabled: reader !== undefined,
    refetchInterval: 5_000,
  });
  const queryClient = useQueryClient();
  const { data: mail } = useMailAccounts();
  const [connectingMail, setConnectingMail] = useState<{
    email?: string;
  } | null>(null);
  const [disconnectingMail, setDisconnectingMail] = useState<{
    id: string;
    email: string;
  } | null>(null);
  const disconnectMail = useMutation({
    ...disconnectMailAccountMutation({ client }),
    onSuccess: () => {
      setDisconnectingMail(null);
      return refreshMail(queryClient);
    },
    onError: () => toast.error("Couldn't disconnect the mail"),
  });
  const deleteMessages = useMutation({
    ...deleteWhatsappMessagesMutation({ client }),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: getWhatsappStatusQueryKey({ client }),
      }),
    onError: () => toast.error("Couldn't delete the messages"),
  });
  const [deletingMessages, setDeletingMessages] = useState(false);
  const [linkingWhatsApp, setLinkingWhatsApp] = useState(false);
  const localWhatsApp = (action: () => Promise<void>) => async () => {
    try {
      await action();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That didn't work");
    }
    await queryClient.invalidateQueries({ queryKey: ["whatsapp-reader"] });
    await queryClient.invalidateQueries({
      queryKey: getWhatsappStatusQueryKey({ client }),
    });
  };
  const hasWhatsApp =
    local?.linked === true ||
    (whatsapp !== undefined &&
      (whatsapp.last_heard_at !== null || whatsapp.messages > 0));
  const { data: activity } = useQuery({
    ...listActivitySourcesOptions({ client }),
    enabled: isDesktop,
  });

  const [icloudOpen, setICloudOpen] = useState(false);
  const [hyperliquidOpen, setHyperliquidOpen] = useState(false);
  const [disconnecting, setDisconnecting] = useState<{
    id: string;
    email: string;
  } | null>(null);

  const addMoney = () => {
    goTo("accounts");
    requestAddAccount();
  };
  const lastImport = timeline?.last_import;
  const sendingActivity = (activity?.sources.length ?? 0) > 0;
  const vault = settings.obsidianVaultPath;
  const wallet = settings.hyperliquidAddress;
  const mcpUrl = useConnectorAddress();

  const connected: Item[] = [
    ...accounts.map((account): Item => {
      const google = account.provider === "google";
      const contacts = sources.find((s) => s.email === account.email);
      return {
        key: `calendar-${account.id}`,
        icon: <IntegrationIcon kind={google ? "google" : "apple"} />,
        name: account.email,
        detail: google ? "Google" : "iCloud",
        brings:
          google && account.canReadPeople
            ? "Calendar and contacts"
            : "Calendar",
        status: syncStatus(account.lastSyncedAt, account.syncError),
        menu: (
          <>
            <DropdownMenuItem onSelect={() => actions.syncAccount(account.id)}>
              Sync now
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() =>
                google ? actions.connectGoogle() : setICloudOpen(true)
              }
            >
              Reconnect
            </DropdownMenuItem>
            {contacts && !contacts.can_edit && (
              <DropdownMenuItem onSelect={() => allowEditing(contacts.id)}>
                Allow editing contacts
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              onSelect={() =>
                setDisconnecting({ id: account.id, email: account.email })
              }
            >
              Disconnect
            </DropdownMenuItem>
          </>
        ),
      };
    }),
    ...(mail?.accounts ?? []).map(
      (account): Item => ({
        key: `mail-${account.id}`,
        icon: (
          <IntegrationIcon
            kind={account.provider === "google" ? "google" : "apple"}
          />
        ),
        name: account.email,
        detail: `${account.message_count.toLocaleString("en")} mails, encrypted`,
        brings: "Mail",
        status: syncStatus(account.last_synced_at, account.error),
        menu: (
          <>
            <DropdownMenuItem onSelect={() => goTo("mail")}>
              Open the mail
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => setConnectingMail({ email: account.email })}
            >
              Reconnect
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              onSelect={() =>
                setDisconnectingMail({ id: account.id, email: account.email })
              }
            >
              Disconnect
            </DropdownMenuItem>
          </>
        ),
      }),
    ),
    ...(banks?.connections ?? []).map(
      (bank): Item => ({
        key: `bank-${bank.id}`,
        icon: <IntegrationIcon kind="bank" name={bank.bank_name} />,
        name: bank.bank_name,
        detail: `${bank.accounts.length} ${bank.accounts.length === 1 ? "account" : "accounts"}`,
        brings: "Balances and transactions",
        status:
          bank.valid_until < new Date() ? (
            <Problem>Approval has run out - renew it on Accounts</Problem>
          ) : (
            syncStatus(bank.last_synced_at, bank.sync_error)
          ),
        menu: (
          <DropdownMenuItem onSelect={() => goTo("accounts")}>
            Manage on Accounts
          </DropdownMenuItem>
        ),
      }),
    ),
    ...(avanza?.connection
      ? [
          {
            key: "avanza",
            icon: <IntegrationIcon kind="bank" name="Avanza" />,
            name: "Avanza",
            brings: "Stocks and funds",
            status: avanza.connection.credentials_rejected ? (
              <Problem>
                Avanza turned down the login - sign in again on Accounts
              </Problem>
            ) : (
              syncStatus(
                avanza.connection.last_synced_at,
                avanza.connection.sync_error,
              )
            ),
            menu: (
              <DropdownMenuItem onSelect={() => goTo("accounts")}>
                Manage on Accounts
              </DropdownMenuItem>
            ),
          },
        ]
      : []),
    ...(montrose?.connection
      ? [
          {
            key: "montrose",
            icon: <IntegrationIcon kind="bank" name="Montrose" />,
            name: "Montrose",
            brings: "Investments",
            status: montrose.connection.rejected ? (
              <Problem>Montrose needs you to log in again on Accounts</Problem>
            ) : (
              syncStatus(
                montrose.connection.last_synced_at,
                montrose.connection.sync_error,
              )
            ),
            menu: (
              <DropdownMenuItem onSelect={() => goTo("accounts")}>
                Manage on Accounts
              </DropdownMenuItem>
            ),
          },
        ]
      : []),
    ...(lastImport
      ? [
          {
            key: "timeline",
            icon: (
              <IntegrationIcon
                kind="icon"
                icon={<MapPin />}
                tint="bg-sky-500/15 text-sky-300"
              />
            ),
            name: "Google Timeline",
            brings: "Places you've been",
            status: (
              <Healthy>
                Imported {format(lastImport.created_at, "d MMM yyyy")}
              </Healthy>
            ),
            menu: (
              <DropdownMenuItem onSelect={() => goTo("googleTimeline")}>
                Import again
              </DropdownMenuItem>
            ),
          },
        ]
      : []),
    ...(hasWhatsApp
      ? [
          {
            key: "whatsapp",
            icon: (
              <IntegrationIcon
                kind="icon"
                icon={<MessageSquare />}
                tint="bg-emerald-500/15 text-emerald-300"
              />
            ),
            name: "WhatsApp",
            detail: `${(whatsapp?.messages ?? 0).toLocaleString("en")} messages, encrypted`,
            brings: "Messages, for Claude to read",
            status:
              local?.linked && !local.active ? (
                <Problem>Linked, but not reading</Problem>
              ) : (
                readerStatus(whatsapp?.last_heard_at ?? null)
              ),
            menu: (
              <>
                {reader && local?.linked && !local.active && (
                  <DropdownMenuItem onSelect={localWhatsApp(reader.start)}>
                    Start reading messages
                  </DropdownMenuItem>
                )}
                {reader && (
                  <DropdownMenuItem onSelect={() => setLinkingWhatsApp(true)}>
                    {local?.linked
                      ? "Link again for older messages"
                      : "Link this computer"}
                  </DropdownMenuItem>
                )}
                {reader && local?.linked && (
                  <DropdownMenuItem
                    onSelect={localWhatsApp(async () => {
                      await reader.unlink();
                      await revokeIngestTokens("whatsapp");
                    })}
                  >
                    Unlink, keep the messages
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => setDeletingMessages(true)}
                >
                  Delete the messages
                </DropdownMenuItem>
              </>
            ),
          },
        ]
      : []),
    ...(isDesktop && sendingActivity
      ? [
          {
            key: "monitor",
            icon: (
              <IntegrationIcon
                kind="icon"
                icon={<Activity />}
                tint="bg-emerald-500/15 text-emerald-300"
              />
            ),
            name: "Activity monitor",
            detail: "This computer",
            brings: "Screen time",
            status: <Healthy>Sending activity</Healthy>,
            menu: (
              <DropdownMenuItem onSelect={() => openSettings("monitor")}>
                Monitor settings
              </DropdownMenuItem>
            ),
          },
        ]
      : []),
    ...(isDesktop && vault
      ? [
          {
            key: "obsidian",
            icon: (
              <IntegrationIcon
                kind="icon"
                icon={<Gem />}
                tint="bg-violet-500/15 text-violet-300"
              />
            ),
            name: "Obsidian",
            detail: vault,
            brings: "Notes",
            status: <Healthy>Vault chosen</Healthy>,
            menu: (
              <DropdownMenuItem onSelect={() => goTo("obsidian")}>
                Change vault
              </DropdownMenuItem>
            ),
          },
        ]
      : []),
    ...(wallet
      ? [
          {
            key: "hyperliquid",
            icon: (
              <IntegrationIcon
                kind="icon"
                icon={<TrendingUp />}
                tint="bg-teal-500/15 text-teal-300"
              />
            ),
            name: "Hyperliquid",
            detail: `${wallet.slice(0, 6)}…${wallet.slice(-4)}`,
            brings: "Trading positions",
            status: <Healthy>Read-only</Healthy>,
            menu: (
              <DropdownMenuItem
                variant="destructive"
                onSelect={() => update({ hyperliquidAddress: null })}
              >
                Remove wallet
              </DropdownMenuItem>
            ),
          },
        ]
      : []),
  ];

  /** What can still be added, with the step that adds it. */
  const addable: (Item & { add?: { label: string; run: () => void } })[] = [
    {
      key: "add-google",
      icon: <IntegrationIcon kind="google" />,
      name: "Google",
      brings: "Calendar and contacts",
      status: null,
      add: { label: "Connect", run: actions.connectGoogle },
    },
    {
      key: "add-icloud",
      icon: <IntegrationIcon kind="apple" />,
      name: "iCloud",
      brings: "Calendar",
      status: null,
      add: { label: "Connect", run: () => setICloudOpen(true) },
    },
    {
      key: "add-mail",
      icon: (
        <IntegrationIcon
          kind="icon"
          icon={<Mail />}
          tint="bg-sky-500/15 text-sky-300"
        />
      ),
      name: "Mail",
      detail: "Gmail and iCloud",
      brings: "Your mail in one place",
      status: null,
      add: { label: "Connect", run: () => setConnectingMail({}) },
    },
    {
      key: "add-money",
      icon: (
        <IntegrationIcon
          kind="icon"
          icon={<Landmark />}
          tint="bg-primary-500/15 text-primary-300"
        />
      ),
      name: "Bank or broker",
      detail: "Banks, Avanza, Montrose, Klarna",
      brings: "Money and investments",
      status: null,
      add: { label: "Add", run: addMoney },
    },
    {
      key: "add-health",
      icon: (
        <IntegrationIcon
          kind="icon"
          icon={<HeartPulse />}
          tint="bg-rose-500/15 text-rose-300"
        />
      ),
      name: "Apple Health",
      brings: "Sleep, workouts and activity",
      status: <Waiting>Turned on in the iPhone app</Waiting>,
    },
    ...(hasWhatsApp
      ? []
      : [
          {
            key: "add-whatsapp",
            icon: (
              <IntegrationIcon
                kind="icon"
                icon={<MessageSquare />}
                tint="bg-emerald-500/15 text-emerald-300"
              />
            ),
            name: "WhatsApp",
            brings: "Messages, for Claude to read",
            ...(reader
              ? {
                  status: null,
                  add: { label: "Link", run: () => setLinkingWhatsApp(true) },
                }
              : {
                  status: <Waiting>Linked in the desktop app on Linux</Waiting>,
                }),
          },
        ]),
    ...(lastImport
      ? []
      : [
          {
            key: "add-timeline",
            icon: (
              <IntegrationIcon
                kind="icon"
                icon={<MapPin />}
                tint="bg-sky-500/15 text-sky-300"
              />
            ),
            name: "Google Timeline",
            brings: "Places you've been",
            status: null,
            add: { label: "Import", run: () => goTo("googleTimeline") },
          },
        ]),
    ...(isDesktop && !sendingActivity
      ? [
          {
            key: "add-monitor",
            icon: (
              <IntegrationIcon
                kind="icon"
                icon={<Activity />}
                tint="bg-emerald-500/15 text-emerald-300"
              />
            ),
            name: "Activity monitor",
            detail: "This computer",
            brings: "Screen time",
            status: null,
            add: { label: "Set up", run: () => openSettings("monitor") },
          },
        ]
      : []),
    ...(isDesktop && !vault
      ? [
          {
            key: "add-obsidian",
            icon: (
              <IntegrationIcon
                kind="icon"
                icon={<Gem />}
                tint="bg-violet-500/15 text-violet-300"
              />
            ),
            name: "Obsidian",
            brings: "Notes",
            status: null,
            add: { label: "Choose vault", run: () => goTo("obsidian") },
          },
        ]
      : []),
    ...(wallet
      ? []
      : [
          {
            key: "add-hyperliquid",
            icon: (
              <IntegrationIcon
                kind="icon"
                icon={<TrendingUp />}
                tint="bg-teal-500/15 text-teal-300"
              />
            ),
            name: "Hyperliquid",
            brings: "Trading positions",
            status: null,
            add: { label: "Add", run: () => setHyperliquidOpen(true) },
          },
        ]),
    {
      key: "add-claude",
      icon: (
        <IntegrationIcon
          kind="icon"
          icon={<MessageSquare />}
          tint="bg-orange-500/15 text-orange-300"
        />
      ),
      name: "Claude",
      detail: <span className="font-mono">{mcpUrl ?? "…"}</span>,
      brings: "Reads all of this when you ask",
      status: (
        <CopyButton
          text={mcpUrl}
          label="Copy address"
          ariaLabel="Copy the connector address"
        />
      ),
    },
  ];
  const addItems: Item[] = addable.map(({ add, ...item }) =>
    add
      ? {
          ...item,
          status: <SoftButton onClick={add.run}>{add.label}</SoftButton>,
        }
      : item,
  );

  const items = (tab === "connected" ? connected : addItems).filter((item) =>
    matches(item, query),
  );

  return (
    <>
      <SettingsPageHeader
        title="Integrations"
        beside={
          <Segmented
            label="Show"
            size="default"
            value={tab}
            onChange={setTab}
            options={[
              { value: "connected", label: "Connected" },
              { value: "add", label: "Add more" },
            ]}
          />
        }
      >
        <SearchInput
          aria-label="Search integrations"
          className="w-56"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search"
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <PrimaryButton>
              <Plus />
              Add
              <ChevronDown className="opacity-60" />
            </PrimaryButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-48">
            {addable
              .filter((item) => item.add)
              .map((item) => (
                <DropdownMenuItem key={item.key} onSelect={item.add?.run}>
                  {item.name}
                </DropdownMenuItem>
              ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </SettingsPageHeader>

      <Table
        items={items}
        empty={
          query.trim() ? (
            <>No integrations match &ldquo;{query.trim()}&rdquo;.</>
          ) : (
            <>
              <p>Nothing connected yet.</p>
              <SoftButton onClick={() => setTab("add")}>
                See what you can add
              </SoftButton>
            </>
          )
        }
      />

      <ICloudConnectDialog
        open={icloudOpen}
        onOpenChange={setICloudOpen}
        onConnect={actions.connectICloud}
      />
      <HyperliquidDialog
        open={hyperliquidOpen}
        onOpenChange={setHyperliquidOpen}
      />
      <ConfirmDeleteDialog
        open={disconnecting !== null}
        onOpenChange={(open) => !open && setDisconnecting(null)}
        title="Disconnect this account?"
        description={
          <>
            {disconnecting?.email}&rsquo;s calendars and contacts leave Bessel.
            Nothing changes in the account itself.
          </>
        }
        confirmLabel="Disconnect account"
        onConfirm={() => {
          if (disconnecting) actions.disconnectAccount(disconnecting.id);
          setDisconnecting(null);
        }}
      />
      <MailConnectDialog
        open={connectingMail !== null}
        address={connectingMail?.email}
        onOpenChange={(open) => !open && setConnectingMail(null)}
      />
      <ConfirmDeleteDialog
        open={disconnectingMail !== null}
        onOpenChange={(open) => !open && setDisconnectingMail(null)}
        title="Disconnect this mailbox?"
        description={
          <>
            The copy of {disconnectingMail?.email}&rsquo;s mail leaves Bessel.
            Nothing changes in the mailbox itself.
          </>
        }
        confirmLabel="Disconnect mailbox"
        pendingLabel="Disconnecting…"
        isPending={disconnectMail.isPending}
        onConfirm={() =>
          disconnectingMail &&
          disconnectMail.mutate({ path: { account_id: disconnectingMail.id } })
        }
      />
      <WhatsAppLinkDialog
        open={linkingWhatsApp}
        onOpenChange={setLinkingWhatsApp}
      />
      <ConfirmDeleteDialog
        open={deletingMessages}
        onOpenChange={setDeletingMessages}
        title="Delete the WhatsApp messages?"
        confirmLabel="Delete messages"
        description="They leave Bessel for good, and stay in WhatsApp. New ones keep coming in as long as the reader runs on your computer."
        isPending={deleteMessages.isPending}
        onConfirm={() =>
          deleteMessages.mutate(
            {},
            { onSuccess: () => setDeletingMessages(false) },
          )
        }
      />
    </>
  );
}
